import { formatCents, formatRatio, safeCents, safeRatio } from '../core/money';
import { summarizeScenario, type ScenarioSummary } from '../core/scenario';
import {
  buildBasicExplanation,
  createRequestId,
  parseExplanation,
  type Explanation,
  type ExplanationFallbackReason,
  type ExplanationRequestPayload,
} from './explanation';

/** 服务端环境变量：密钥只存在服务端，绝不下发前端。 */
export interface ExplainEnv {
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
  AI_TIMEOUT_MS?: string;
}

export interface CreateExplainHandlerOptions {
  env: ExplainEnv;
  fetchImpl?: typeof fetch;
}

export type ExplainHandler = (request: Request) => Promise<Response>;

const MAX_ITEMS = 20;
const MAX_NAME_LENGTH = 40;
const MAX_NOTE_LENGTH = 200;
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_TIMEOUT_MS = 7000;

const SYSTEM_PROMPT = [
  '你是「平行人生」的消费决策解释助手。',
  '系统已经算好了所有金额，你只能引用它们，禁止重新计算、四舍五入、换算单位或改写任何数字。',
  '只输出简体中文，语气简短、具体，不评判用户，不做财务健康评分，不给投资建议。',
  '严格输出 JSON：{"headline": string(不超过18字), "benefit": string(不超过60字), "opportunityCost": string(不超过60字), "considerations": string[](2到3条，每条不超过50字)}。',
  'benefit 说明这套情景能得到什么；opportunityCost 说明因此放弃或占用了什么；considerations 给可执行的核对事项。',
].join('\n');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 服务端严格校验：金额必须是整数分、非负；条数有上限。 */
export function normalizePayload(value: unknown): ExplanationRequestPayload | null {
  if (!isRecord(value)) return null;

  const budgetCents = value.budgetCents;
  const reserveCents = value.reserveCents ?? 0;
  const keptItems = value.keptItems;

  if (typeof budgetCents !== 'number' || !Number.isSafeInteger(budgetCents) || budgetCents < 0) return null;
  if (typeof reserveCents !== 'number' || !Number.isSafeInteger(reserveCents) || reserveCents < 0) return null;
  if (!Array.isArray(keptItems) || keptItems.length > MAX_ITEMS) return null;

  const items: ExplanationRequestPayload['keptItems'] = [];
  for (const raw of keptItems) {
    if (!isRecord(raw)) return null;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const priceCents = raw.priceCents;
    if (!id || !name || name.length > MAX_NAME_LENGTH) return null;
    if (typeof priceCents !== 'number' || !Number.isSafeInteger(priceCents) || priceCents < 0) return null;
    items.push({ id, name, priceCents });
  }

  const note = typeof value.note === 'string' ? value.note.trim().slice(0, MAX_NOTE_LENGTH) : undefined;
  const requestId =
    typeof value.requestId === 'string' && value.requestId.trim() ? value.requestId.trim() : createRequestId();

  return { requestId, budgetCents, reserveCents, keptItems: items, note };
}

/** 把服务端计算的金额转成"只能原样引用"的文本，交给模型。 */
function buildFacts(payload: ExplanationRequestPayload, summary: ScenarioSummary) {
  return {
    items: payload.keptItems.map((item) => ({ 名称: item.name, 价格: formatCents(item.priceCents) })),
    可动用预算: formatCents(summary.disposableCents),
    情景支出: formatCents(summary.spendCents),
    情景余额: formatCents(summary.balanceCents),
    超支缺口: formatCents(summary.overspendCents),
    预算占比: formatRatio(safeRatio(summary.spendCents, summary.disposableCents)),
    用户优先级: payload.note ?? '未填写',
  };
}

async function requestModelExplanation(
  payload: ExplanationRequestPayload,
  summary: ScenarioSummary,
  env: ExplainEnv,
  fetchImpl: typeof fetch,
): Promise<Explanation | ExplanationFallbackReason> {
  const controller = new AbortController();
  const timeoutMs = Math.min(15000, Math.max(500, Number(env.AI_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS));
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const baseUrl = (env.AI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.AI_MODEL?.trim() || DEFAULT_MODEL,
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(buildFacts(payload, summary)) },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) return 'UPSTREAM_ERROR';

    const data: unknown = await response.json();
    if (!isRecord(data) || !Array.isArray(data.choices) || data.choices.length === 0) return 'INVALID_RESPONSE';

    const first = data.choices[0];
    if (!isRecord(first) || !isRecord(first.message) || typeof first.message.content !== 'string') {
      return 'INVALID_RESPONSE';
    }

    const content = first.message.content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      return 'INVALID_RESPONSE';
    }
    if (!isRecord(parsed)) return 'INVALID_RESPONSE';

    return parseExplanation({
      mode: 'ai',
      requestId: payload.requestId,
      headline: parsed.headline,
      benefit: parsed.benefit,
      opportunityCost: parsed.opportunityCost,
      considerations: parsed.considerations,
      summary,
      notice: null,
    }) ?? 'INVALID_RESPONSE';
  } catch (error) {
    const name = error && typeof error === 'object' && 'name' in error ? (error as { name?: string }).name : '';
    return name === 'AbortError' ? 'TIMEOUT' : 'UPSTREAM_ERROR';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 创建 `POST /api/explain` 处理函数（Web 标准 Request/Response，可直接用于
 * Vite middleware、Node 18+ http 适配层或 Serverless Function）。
 *
 * 金额永远在服务端用 core 规则重算；模型只产出解释文字。
 */
export function createExplainHandler({ env, fetchImpl = fetch }: CreateExplainHandlerOptions): ExplainHandler {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: '仅支持 POST' }, 405);
    }

    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return jsonResponse({ error: 'INVALID_JSON', message: '请求体不是合法 JSON' }, 400);
    }

    const payload = normalizePayload(raw);
    if (!payload) {
      return jsonResponse({ error: 'INVALID_PAYLOAD', message: '预算/商品/金额字段不合法' }, 400);
    }

    const summary = summarizeScenario({
      items: payload.keptItems,
      budgetCents: payload.budgetCents,
      reserveCents: payload.reserveCents ?? 0,
    });

    if (!env.AI_API_KEY?.trim()) {
      return jsonResponse(buildBasicExplanation(payload, 'AI_NOT_CONFIGURED', summary));
    }

    const result = await requestModelExplanation(payload, summary, env, fetchImpl);
    if (typeof result === 'string') {
      return jsonResponse(buildBasicExplanation(payload, result as ExplanationFallbackReason, summary));
    }

    return jsonResponse({ ...result, summary: normalizeSummary(result.summary) });
  };
}

function normalizeSummary(summary: ScenarioSummary): ScenarioSummary {
  return {
    ...summary,
    disposableCents: safeCents(summary.disposableCents),
    spendCents: safeCents(summary.spendCents),
    balanceCents: safeCents(summary.balanceCents),
    overspendCents: safeCents(summary.overspendCents),
  };
}
