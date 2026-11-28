import { buildParallelPaths, type ParallelPathId } from '../core/analysis';
import { formatCents, formatRatio, safeCents, safeRatio } from '../core/money';
import { summarizeScenario, type ScenarioSummary } from '../core/scenario';

export interface ExplanationItemInput {
  id: string;
  name: string;
  priceCents: number;
}

/** 客户端提交给服务端的字段：只给原始事实，金额由服务端重算。 */
export interface ExplanationRequestPayload {
  requestId: string;
  budgetCents: number;
  reserveCents?: number;
  keptItems: ExplanationItemInput[];
  /** 用户填写的优先级 / 备注，仅作解释上下文 */
  note?: string;
}

export type ExplanationMode = 'ai' | 'basic';

export type ExplanationFallbackReason =
  | 'AI_NOT_CONFIGURED'
  | 'TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'INVALID_RESPONSE'
  | 'NETWORK_ERROR'
  | 'INVALID_REQUEST';

/** 单条平行人生解释：结构字段来自 core，文字来自基础规则或模型。 */
export interface ParallelPathExplanation {
  id: ParallelPathId;
  label: string;
  keptIds: string[];
  keptItemNames: string[];
  value: string;
  tradeoff: string;
  budgetImpact: string;
  goalLink: string;
  question: string;
  spendCents: number;
  balanceCents: number;
}

export interface Explanation {
  mode: ExplanationMode;
  requestId: string;
  headline: string;
  benefit: string;
  opportunityCost: string;
  considerations: string[];
  /** 服务端按同一套 core 规则重算的结果，客户端可直接展示 */
  summary: ScenarioSummary;
  /** 三条平行人生路径；旧服务端不返回时省略，客户端降级不受影响 */
  paths?: ParallelPathExplanation[];
  /** 基础模式的明确说明；AI 成功时为 null */
  notice: string | null;
}

const NOTICE_TEXT: Record<ExplanationFallbackReason, string> = {
  AI_NOT_CONFIGURED: '服务端未配置 AI 密钥，当前为基础模式解释（金额由本地规则计算）。',
  TIMEOUT: 'AI 解释请求超时，已返回基础模式解释，金额未受影响。',
  UPSTREAM_ERROR: 'AI 服务暂时不可用，已返回基础模式解释。',
  INVALID_RESPONSE: 'AI 返回内容无法解析，已返回基础模式解释。',
  NETWORK_ERROR: '网络异常，无法获取 AI 解释，已返回基础模式解释。',
  INVALID_REQUEST: '请求参数不合法，已返回基础模式解释。',
};

/**
 * 基础模式解释：完全由本地规则生成，不伪装成 AI 结果。
 * 金额全部来自 ScenarioSummary，措辞中不重新计算或改写金额。
 */
export function buildBasicExplanation(
  payload: ExplanationRequestPayload,
  reason: ExplanationFallbackReason = 'UPSTREAM_ERROR',
  summaryOverride?: ScenarioSummary,
): Explanation {
  const summary =
    summaryOverride ??
    summarizeScenario({
      items: payload.keptItems,
      budgetCents: payload.budgetCents,
      reserveCents: payload.reserveCents ?? 0,
    });

  const names = payload.keptItems.map((item) => item.name).filter(Boolean);
  const share = formatRatio(safeRatio(summary.spendCents, summary.disposableCents));

  const headline = summary.isEmpty
    ? '基础模式：还没有选中商品'
    : summary.isOverBudget
      ? `基础模式：超出预算 ${formatCents(summary.overspendCents)}`
      : `基础模式：预计剩余 ${formatCents(summary.balanceCents)}`;

  const benefit = summary.isEmpty
    ? '先选择想要保留的商品，这里会解释你能得到什么。'
    : `这套情景包含 ${names.length} 件商品：${names.join('、')}。`;

  const opportunityCost = summary.isOverBudget
    ? `支出占到可动用预算的 ${share}，超出部分需要从保留金或其他支出中补足。`
    : summary.isEmpty
      ? `可动用预算为 ${formatCents(summary.disposableCents)}，尚未产生支出。`
      : `支出占到可动用预算的 ${share}，购买后余额为 ${formatCents(summary.balanceCents)}，这笔钱将不能再用于其他情景。`;

  const considerations = [
    '金额均由本地整数分规则计算，AI 只负责文字解释，不参与改价。',
    summary.isOverBudget
      ? '超支时优先淘汰使用频率最低的商品，再考虑动用保留金。'
      : '下单前再确认一次使用频率，避免为低频商品支付高价。',
    `保留金 ${formatCents(Math.max(0, safeCents(payload.reserveCents ?? 0)))} 不计入可动用预算。`,
  ];

  return {
    mode: 'basic',
    requestId: payload.requestId,
    headline,
    benefit,
    opportunityCost,
    considerations,
    summary,
    paths: buildCorePathExplanations(payload),
    notice: NOTICE_TEXT[reason],
  };
}

/** 用 core 规则生成三条路径的结构（基础模式文字），金额不由模型决定。 */
export function buildCorePathExplanations(payload: ExplanationRequestPayload): ParallelPathExplanation[] {
  return buildParallelPaths({
    items: payload.keptItems,
    budgetCents: payload.budgetCents,
    reserveCents: payload.reserveCents ?? 0,
  }).map((path) => ({
    id: path.id,
    label: path.label,
    keptIds: path.keptIds,
    keptItemNames: path.keptItems.map((item) => item.name),
    value: path.value,
    tradeoff: path.tradeoff,
    budgetImpact: path.budgetImpact,
    goalLink: path.goalLink,
    question: path.question,
    spendCents: path.summary.spendCents,
    balanceCents: path.summary.balanceCents,
  }));
}

/** 基础模式里给用户看的建议条目上限，防止服务端/模型输出过长。 */
const MAX_CONSIDERATIONS = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}

function normalizePaths(value: unknown): ParallelPathExplanation[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > 3) return null;

  const result: ParallelPathExplanation[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) return null;
    const id = raw.id;
    if (id !== 'keep-all' && id !== 'recommended' && id !== 'defer') return null;
    const label = readText(raw.label, 20);
    const valueText = readText(raw.value, 300);
    const tradeoff = readText(raw.tradeoff, 300);
    const budgetImpact = readText(raw.budgetImpact, 300);
    const goalLink = readText(raw.goalLink, 300);
    const question = readText(raw.question, 200);
    if (!label || !valueText || !tradeoff || !budgetImpact || !goalLink || !question) return null;
    if (!Array.isArray(raw.keptIds) || !raw.keptIds.every((entry) => typeof entry === 'string')) return null;
    if (!Array.isArray(raw.keptItemNames) || !raw.keptItemNames.every((entry) => typeof entry === 'string')) {
      return null;
    }
    if (typeof raw.spendCents !== 'number' || !Number.isFinite(raw.spendCents)) return null;
    if (typeof raw.balanceCents !== 'number' || !Number.isFinite(raw.balanceCents)) return null;

    result.push({
      id,
      label,
      keptIds: raw.keptIds as string[],
      keptItemNames: raw.keptItemNames as string[],
      value: valueText,
      tradeoff,
      budgetImpact,
      goalLink,
      question,
      spendCents: raw.spendCents,
      balanceCents: raw.balanceCents,
    });
  }
  return result;
}

/** 严格校验服务端/模型返回的解释结构；失败返回 null 由调用方降级。 */
export function parseExplanation(value: unknown): Explanation | null {
  if (!isRecord(value)) return null;

  const mode = value.mode;
  if (mode !== 'ai' && mode !== 'basic') return null;

  const requestId = typeof value.requestId === 'string' ? value.requestId : '';
  const headline = readText(value.headline, 80);
  const benefit = readText(value.benefit, 300);
  const opportunityCost = readText(value.opportunityCost, 300);
  if (!headline || !benefit || !opportunityCost) return null;

  if (!Array.isArray(value.considerations)) return null;
  const considerations = value.considerations
    .map((item) => readText(item, 200))
    .filter((item): item is string => Boolean(item))
    .slice(0, MAX_CONSIDERATIONS);
  if (considerations.length === 0) return null;

  if (!isRecord(value.summary)) return null;
  const summary = value.summary;
  const numericKeys: (keyof ScenarioSummary)[] = [
    'disposableCents',
    'spendCents',
    'balanceCents',
    'overspendCents',
    'itemCount',
  ];
  for (const key of numericKeys) {
    if (typeof summary[key] !== 'number' || !Number.isFinite(summary[key] as number)) return null;
  }
  if (typeof summary.isEmpty !== 'boolean' || typeof summary.isOverBudget !== 'boolean') return null;
  if (summary.budgetShare !== null && (typeof summary.budgetShare !== 'number' || !Number.isFinite(summary.budgetShare))) {
    return null;
  }

  const paths = normalizePaths(value.paths);
  if (paths === null) return null;

  return {
    mode,
    requestId,
    headline,
    benefit,
    opportunityCost,
    considerations,
    summary: {
      disposableCents: summary.disposableCents as number,
      spendCents: summary.spendCents as number,
      balanceCents: summary.balanceCents as number,
      overspendCents: summary.overspendCents as number,
      budgetShare: summary.budgetShare as number | null,
      itemCount: summary.itemCount as number,
      isEmpty: summary.isEmpty as boolean,
      isOverBudget: summary.isOverBudget as boolean,
    },
    paths,
    notice: typeof value.notice === 'string' && value.notice.trim() ? value.notice : null,
  };
}

export interface RequestExplanationOptions {
  endpoint?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

/**
 * 请求 AI 解释。约定：
 * - 超时 / 网络失败 / 解析失败 → 返回 mode=basic 的明确降级结果，不抛错、不伪装成功
 * - 外部 signal 主动取消（用户改了输入）→ 抛出 AbortError，由调用方忽略
 */
export async function requestExplanation(
  payload: ExplanationRequestPayload,
  options: RequestExplanationOptions = {},
): Promise<Explanation> {
  const { endpoint = '/api/explain', timeoutMs = 6000, signal, fetchImpl = fetch } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener('abort', abortFromCaller);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      return buildBasicExplanation(payload, 'UPSTREAM_ERROR');
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return buildBasicExplanation(payload, 'INVALID_RESPONSE');
    }

    const parsed = parseExplanation(data);
    if (!parsed) return buildBasicExplanation(payload, 'INVALID_RESPONSE');
    return { ...parsed, requestId: parsed.requestId || payload.requestId };
  } catch (error) {
    if (signal?.aborted) throw error;
    return buildBasicExplanation(payload, controller.signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}

/**
 * 请求序号守卫：用户修改输入后，旧请求即使晚到也不能覆盖新情景。
 * 与 React 解耦，便于单测。
 */
export class LatestRequestGuard {
  private current = 0;

  begin(): number {
    this.current += 1;
    return this.current;
  }

  isLatest(token: number): boolean {
    return token === this.current;
  }

  /** 用户修改输入时调用：让所有在途请求失效。 */
  invalidate(): void {
    this.current += 1;
  }
}

/** 生成 requestId，兼容无 crypto.randomUUID 的环境。 */
export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
