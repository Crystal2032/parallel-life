import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildLocalArenaResult,
  buildLocalLensResult,
  parseArenaAnalysis,
  parseLensAnalysis,
  requestArenaAnalysis,
  requestLensAnalysis,
  type ArenaAnalysisInput,
  type LensAnalysisInput,
} from '../valueEngine';
import { buildStrategyPlans, type ArenaItem } from '../../core/strategy';

const lensInput: LensAnalysisInput = {
  item: { id: 'h', name: '降噪耳机', priceCents: 129_900, expectedUses: 320, importance: 5 },
  availableCents: 350_000,
  goalLabel: '提升工作效率',
  persona: 'value_hunter',
  acceptablePerUseCents: 500,
  insight: {
    purpose: '替代通勤路上坏掉的旧耳机',
    model: 'WH-1000XM5',
    existingAlternatives: '旧有线耳机',
    annualUpkeepCents: 10_000,
  },
  otherItemNames: ['机械键盘'],
};

const items: ArenaItem[] = [
  { id: 'h', name: '降噪耳机', priceCents: 129_900, importance: 5, expectedUses: 320 },
  { id: 'k', name: '机械键盘', priceCents: 69_900, importance: 3, expectedUses: 500 },
  { id: 's', name: '越野跑鞋', priceCents: 59_900, importance: 4, expectedUses: 120 },
];
const plans = buildStrategyPlans(items, { availableCents: 150_000, persona: 'value_hunter' });
const arenaInput: ArenaAnalysisInput = {
  availableCents: 150_000,
  goalLabel: '提升工作效率',
  persona: 'value_hunter',
  items,
  plans,
};

function aiLensBody() {
  return {
    mode: 'ai',
    requestId: 'r1',
    dimensions: [
      { id: 'practicality', score: 4, basis: ['重要性高'], knownFacts: ['价格 ¥1,299.00'], uncertainties: [], advice: '记录实际使用' },
      { id: 'costPerformance', score: 4, basis: ['单次 4.06 元'], knownFacts: [], uncertainties: [], advice: '保持记录' },
      { id: 'useValue', score: 5, basis: ['每天使用'], knownFacts: [], uncertainties: [], advice: '继续使用' },
      { id: 'irreplaceability', score: 2, basis: ['已有旧耳机'], knownFacts: [], uncertainties: [], advice: '先对比' },
      { id: 'goalFit', score: 3, basis: ['弱相关'], knownFacts: [], uncertainties: [], advice: '确认目标' },
      { id: 'holdingCost', score: 4, basis: ['年维护低'], knownFacts: [], uncertainties: [], advice: '计入年预算' },
    ],
    realProblem: '解决通勤降噪与旧耳机损坏的问题。',
    overestimatedValue: '降噪效果可能被高估。',
    repeatPurchaseRisk: '已有旧耳机，存在重复消费风险。',
    betterConditions: ['先用旧耳机一周'],
    alternatives: ['旧有线耳机'],
    reflectionQuestion: '旧耳机为什么不能继续用？',
  };
}

describe('价格透镜客户端服务', () => {
  it('本地结果为六维、基础模式并明确标注未进行 AI 分析', () => {
    const local = buildLocalLensResult(lensInput, 'AI_NOT_CONFIGURED');
    assert.equal(local.mode, 'basic');
    assert.equal(local.dimensions.length, 6);
    assert.match(local.notice ?? '', /未进行 AI 分析/);
    assert.equal(local.amounts.targetUses, 260);
    assert.equal(local.amounts.perUseCents, 406);
  });

  it('合法 AI 结果通过严格解析，金额仍用本地计算', () => {
    const local = buildLocalLensResult(lensInput);
    const parsed = parseLensAnalysis(aiLensBody(), local);
    assert.ok(parsed);
    assert.equal(parsed?.mode, 'ai');
    assert.equal(parsed?.notice, null);
    assert.equal(parsed?.amounts.perUseCents, 406);
    assert.equal(parsed?.dimensions.length, 6);
  });

  it('重复维度、越界分数、缺字段都会被拒绝', () => {
    const local = buildLocalLensResult(lensInput);
    const duplicate = aiLensBody();
    duplicate.dimensions[1].id = 'practicality';
    assert.equal(parseLensAnalysis(duplicate, local), null);

    const outOfRange = aiLensBody();
    outOfRange.dimensions[0].score = 9;
    assert.equal(parseLensAnalysis(outOfRange, local), null);

    const missing = aiLensBody() as Record<string, unknown>;
    delete missing.reflectionQuestion;
    assert.equal(parseLensAnalysis(missing, local), null);
  });

  it('网络失败降级为 basic，并给出失败原因', async () => {
    const result = await requestLensAnalysis(lensInput, {
      fetchImpl: (async () => {
        throw new Error('offline');
      }) as typeof fetch,
    });
    assert.equal(result.mode, 'basic');
    assert.match(result.notice ?? '', /网络异常|未进行 AI 分析/);
    assert.equal(result.dimensions.length, 6);
  });

  it('非 200 响应与非法 JSON 都降级，不伪造 AI 结果', async () => {
    const failed = await requestLensAnalysis(lensInput, {
      fetchImpl: (async () => new Response('nope', { status: 502 })) as typeof fetch,
    });
    assert.equal(failed.mode, 'basic');
    assert.match(failed.notice ?? '', /AI 服务暂时不可用/);

    const invalid = await requestLensAnalysis(lensInput, {
      fetchImpl: (async () => new Response('{not json', { status: 200 })) as typeof fetch,
    });
    assert.equal(invalid.mode, 'basic');
    assert.match(invalid.notice ?? '', /不符合约定结构/);
  });

  it('成功响应进入 ai 模式', async () => {
    const result = await requestLensAnalysis(lensInput, {
      fetchImpl: (async () =>
        new Response(JSON.stringify(aiLensBody()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
    });
    assert.equal(result.mode, 'ai');
    assert.equal(result.dimensions[0].score, 4);
  });
});

describe('预算大逃杀客户端服务', () => {
  it('本地裁判结果为四回合 + 五组合，且标注基础模式', () => {
    const local = buildLocalArenaResult(arenaInput, 'AI_NOT_CONFIGURED');
    assert.equal(local.mode, 'basic');
    assert.equal(local.rounds.length, 4);
    assert.equal(local.plans.length, 5);
    assert.match(local.notice ?? '', /未进行 AI 分析/);
  });

  it('AI 裁判结果按固定 goal 顺序合并，非法结构被拒绝', () => {
    const local = buildLocalArenaResult(arenaInput);
    const valid = {
      mode: 'ai',
      requestId: 'r2',
      headline: '五条路线',
      rounds: [
        { id: 'round1', verdict: '四件刚需', commentary: '真实需求解释' },
        { id: 'round2', verdict: '三次高频', commentary: '使用价值解释' },
        { id: 'round3', verdict: '一件重复', commentary: '替代性解释' },
        { id: 'round4', verdict: '预算见底', commentary: '机会成本解释' },
      ],
      plans: ['practical', 'growth', 'experience', 'reserve', 'balanced'].map((goal) => ({
        goal,
        verdict: '预算内',
        rationale: '理由',
        opportunityCost: '放弃其他',
      })),
      finalReflection: '一周后还会买吗？',
    };
    const parsed = parseArenaAnalysis(valid, local);
    assert.ok(parsed);
    assert.equal(parsed?.plans.length, 5);
    assert.equal(parsed?.plans[0].goal, 'practical');

    const bad = { ...valid, plans: valid.plans.slice(0, 4) };
    assert.equal(parseArenaAnalysis(bad, local), null);

    const wrongRound = { ...valid, rounds: [valid.rounds[1], ...valid.rounds.slice(1)] };
    assert.equal(parseArenaAnalysis(wrongRound, local), null);
  });

  it('请求失败时组合金额仍来自本地，不受服务端影响', async () => {
    const result = await requestArenaAnalysis(arenaInput, {
      fetchImpl: (async () => new Response('nope', { status: 500 })) as typeof fetch,
    });
    assert.equal(result.mode, 'basic');
    for (const note of result.plans) {
      const plan = plans.find((entry) => entry.goal === note.goal);
      assert.ok(plan);
      assert.ok(note.rationale.includes('总支出') || note.rationale.includes('暂不'));
    }
  });
});
