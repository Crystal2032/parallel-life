import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildBasicExplanation, LatestRequestGuard, parseExplanation, requestExplanation } from '../explanation';
import { createExplainHandler, normalizePayload } from '../explainHandler';

const basePayload = {
  requestId: 'req_test',
  budgetCents: 300_000,
  reserveCents: 0,
  keptItems: [
    { id: 'tablet', name: '平板', priceCents: 150_000 },
    { id: 'headphones', name: '耳机', priceCents: 99_900 },
    { id: 'course', name: '课程', priceCents: 60_000 },
  ],
};

const aiContent = JSON.stringify({
  headline: '一次配齐三件',
  benefit: '平板、耳机和课程一起到手。',
  opportunityCost: '超支部分需要从别处补足。',
  considerations: ['确认课程真的会学', '耳机可延后购买'],
  paths: [
    {
      id: 'keep-all',
      value: '一次拿到三件商品。',
      tradeoff: '放弃暂不购买的选择。',
      budgetImpact: '超支 ¥99.00。',
      goalLink: '请确认目标仍留有余量。',
      question: '哪一件最容易被替代？',
    },
    {
      id: 'recommended',
      value: '在预算内保住两件。',
      tradeoff: '放弃第三件。',
      budgetImpact: '仍在预算内。',
      goalLink: '请确认目标仍留有余量。',
      question: '能否延后购买？',
    },
    {
      id: 'defer',
      value: '保留可动用预算。',
      tradeoff: '放弃三件商品。',
      budgetImpact: '支出 ¥0.00。',
      goalLink: '请确认目标仍留有余量。',
      question: '一周后还会选同样的商品吗？',
    },
  ],
});

function modelResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/api/explain', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('基础模式解释', () => {
  it('金额来自本地规则，且明确标注基础模式', () => {
    const explanation = buildBasicExplanation(basePayload, 'TIMEOUT');
    assert.equal(explanation.mode, 'basic');
    assert.equal(explanation.summary.spendCents, 309_900);
    assert.equal(explanation.summary.overspendCents, 9_900);
    assert.match(explanation.notice ?? '', /超时/);
    assert.match(explanation.headline, /基础模式/);
    assert.equal(explanation.considerations.length, 3);
  });

  it('空输入给出明确文案，不出现 NaN', () => {
    const explanation = buildBasicExplanation({ ...basePayload, keptItems: [] }, 'UPSTREAM_ERROR');
    assert.equal(explanation.summary.isEmpty, true);
    assert.match(explanation.benefit, /先选择/);
    assert.doesNotMatch(JSON.stringify(explanation), /NaN|Infinity/);
  });

  it('解析失败的结构会被拒绝', () => {
    assert.equal(parseExplanation({ mode: 'ai' }), null);
    assert.equal(parseExplanation({ ...JSON.parse(JSON.stringify(buildBasicExplanation(basePayload))), summary: { ...buildBasicExplanation(basePayload).summary, spendCents: Number.NaN } }), null);
  });
});

describe('客户端解释请求', () => {
  it('AI 正常返回 → mode=ai', async () => {
    const handler = createExplainHandler({
      env: { AI_API_KEY: 'test-key' },
      fetchImpl: (async () => modelResponse(aiContent)) as unknown as typeof fetch,
    });
    const explanation = await requestExplanation(basePayload, {
      fetchImpl: (async (_url: string, init: RequestInit) =>
        handler(new Request('http://localhost/api/explain', init))) as unknown as typeof fetch,
    });
    assert.equal(explanation.mode, 'ai');
    assert.equal(explanation.notice, null);
    assert.equal(explanation.requestId, 'req_test');
  });

  it('响应不是 JSON → 基础模式（解析失败）', async () => {
    const explanation = await requestExplanation(basePayload, {
      fetchImpl: (async () => new Response('not-json', { status: 200 })) as unknown as typeof fetch,
    });
    assert.equal(explanation.mode, 'basic');
    assert.match(explanation.notice ?? '', /无法解析/);
  });

  it('HTTP 500 → 基础模式（服务不可用）', async () => {
    const explanation = await requestExplanation(basePayload, {
      fetchImpl: (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch,
    });
    assert.equal(explanation.mode, 'basic');
    assert.match(explanation.notice ?? '', /暂时不可用/);
  });

  it('网络异常 → 基础模式', async () => {
    const explanation = await requestExplanation(basePayload, {
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    assert.equal(explanation.mode, 'basic');
    assert.match(explanation.notice ?? '', /网络异常/);
  });

  it('超时 → 基础模式，且不伪装成 AI 成功', async () => {
    const explanation = await requestExplanation(basePayload, {
      timeoutMs: 20,
      fetchImpl: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError')),
          );
        })) as unknown as typeof fetch,
    });
    assert.equal(explanation.mode, 'basic');
    assert.match(explanation.notice ?? '', /超时/);
  });

  it('用户主动取消 → 抛出 AbortError 供调用方丢弃', async () => {
    const controller = new AbortController();
    const pending = requestExplanation(basePayload, {
      signal: controller.signal,
      fetchImpl: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError')),
          );
        })) as unknown as typeof fetch,
    });
    controller.abort();
    await assert.rejects(pending, (error: unknown) => (error as Error)?.name === 'AbortError');
  });
});

describe('陈旧请求守卫', () => {
  it('新请求开始后，旧 token 立即失效', () => {
    const guard = new LatestRequestGuard();
    const first = guard.begin();
    const second = guard.begin();
    assert.equal(guard.isLatest(first), false);
    assert.equal(guard.isLatest(second), true);
    guard.invalidate();
    assert.equal(guard.isLatest(second), false);
  });
});

describe('服务端解释接口', () => {
  it('非法金额（小数分）被拒绝', async () => {
    const handler = createExplainHandler({ env: { AI_API_KEY: 'test' } });
    const response = await handler(
      makeRequest({ ...basePayload, keptItems: [{ id: 'x', name: 'x', priceCents: 1500.5 }] }),
    );
    assert.equal(response.status, 400);
  });

  it('负预算 / 超量商品被拒绝', async () => {
    const handler = createExplainHandler({ env: {} });
    assert.equal((await handler(makeRequest({ ...basePayload, budgetCents: -1 }))).status, 400);
    const tooMany = Array.from({ length: 21 }, (_, index) => ({
      id: `i${index}`,
      name: `商品${index}`,
      priceCents: 100,
    }));
    assert.equal((await handler(makeRequest({ ...basePayload, keptItems: tooMany }))).status, 400);
  });

  it('缺少密钥 → 200 + 基础模式（AI_NOT_CONFIGURED）', async () => {
    const handler = createExplainHandler({ env: {} });
    const response = await handler(makeRequest(basePayload));
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.mode, 'basic');
    assert.match(body.notice, /未配置 AI 密钥/);
  });

  it('模型正常 → mode=ai，金额仍由服务端计算', async () => {
    const handler = createExplainHandler({
      env: { AI_API_KEY: 'test-key', AI_MODEL: 'fake' },
      fetchImpl: (async () => modelResponse(aiContent)) as unknown as typeof fetch,
    });
    const body = await (await handler(makeRequest(basePayload))).json();
    assert.equal(body.mode, 'ai');
    assert.equal(body.summary.spendCents, 309_900);
    assert.equal(body.summary.overspendCents, 9_900);
  });

  it('模型输出缺字段 → 基础模式（INVALID_RESPONSE）', async () => {
    const handler = createExplainHandler({
      env: { AI_API_KEY: 'test-key' },
      fetchImpl: (async () => modelResponse(JSON.stringify({ headline: '只有标题' }))) as unknown as typeof fetch,
    });
    const body = await (await handler(makeRequest(basePayload))).json();
    assert.equal(body.mode, 'basic');
    assert.match(body.notice, /无法解析/);
  });

  it('模型超时 → 基础模式（TIMEOUT）', async () => {
    const handler = createExplainHandler({
      env: { AI_API_KEY: 'test-key', AI_TIMEOUT_MS: '500' },
      fetchImpl: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError')),
          );
        })) as unknown as typeof fetch,
    });
    const body = await (await handler(makeRequest(basePayload))).json();
    assert.equal(body.mode, 'basic');
    assert.match(body.notice, /超时/);
  });

  it('GET 请求被拒绝', async () => {
    const handler = createExplainHandler({ env: {} });
    const response = await handler(new Request('http://localhost/api/explain', { method: 'GET' }));
    assert.equal(response.status, 405);
  });

  it('normalizePayload 拒绝字符串金额（防止前端传入格式化金额）', () => {
    assert.equal(normalizePayload({ budgetCents: '3000', keptItems: [] }), null);
    assert.equal(normalizePayload({ budgetCents: 300_000, keptItems: [{ id: 'a', name: 'a', priceCents: '1500' }] }), null);
  });
});
