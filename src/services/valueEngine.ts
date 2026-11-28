/**
 * 3.0 客户端 AI 分析服务：价格透镜六维 / 预算大逃杀裁判。
 *
 * 约定与 explanation.ts 一致：
 * - 金额与规则参考分始终由本地 core 计算，服务端 AI 只补充分析文字。
 * - 超时、网络失败、结构错误 → 返回 mode=basic 的明确降级结果，并标注未进行 AI 分析。
 * - 外部 signal 主动取消（用户改了输入）→ 抛出 AbortError，由调用方忽略。
 */
import type { PersonaTag } from '../shared/types';
import {
  ARENA_ROUNDS,
  type ArenaItem,
  type StrategyGoal,
  type StrategyPlan,
} from '../core/strategy';
import {
  VALUE_DIMENSIONS,
  analyzeValue,
  buildValueNarrative,
  type ItemValueInput,
  type ValueDimensionResult,
  type ValueDimensionId,
  type ValueNarrative,
} from '../core/value';
import { formatCents, safeRatio } from '../core/money';
import { createRequestId, type ExplanationFallbackReason } from './explanation';
import { getItemInsight, type ItemInsight, type InsightsState } from './insights';

export interface LensAnalysisInput {
  item: {
    id: string;
    name: string;
    priceCents: number;
    expectedUses: number;
    importance: number;
  };
  availableCents: number;
  goalLabel?: string | null;
  persona?: PersonaTag | null;
  /** 用户可接受的单次使用成本（分），来自 B 的 insights */
  acceptablePerUseCents: number | null;
  insight: ItemInsight;
  otherItemNames?: readonly string[];
}

export interface LensAmounts {
  perUseCents: number | null;
  acceptablePerUseCents: number | null;
  targetUses: number | null;
  extraUsesNeeded: number | null;
  budgetShare: number | null;
  balanceAfterCents: number;
  overBudget: boolean;
}

export interface LensAnalysisResult extends ValueNarrative {
  mode: 'ai' | 'basic';
  requestId: string;
  dimensions: ValueDimensionResult[];
  amounts: LensAmounts;
  notice: string | null;
}

export interface ArenaRoundNote {
  id: 'round1' | 'round2' | 'round3' | 'round4';
  title: string;
  verdict: string;
  commentary: string;
}

export interface ArenaPlanNote {
  goal: StrategyGoal;
  verdict: string;
  rationale: string;
  opportunityCost: string;
}

export interface ArenaAnalysisResult {
  mode: 'ai' | 'basic';
  requestId: string;
  headline: string;
  rounds: ArenaRoundNote[];
  plans: ArenaPlanNote[];
  finalReflection: string;
  notice: string | null;
}

export interface ArenaAnalysisInput {
  availableCents: number;
  goalLabel?: string | null;
  persona?: PersonaTag | null;
  items: readonly ArenaItem[];
  plans: readonly StrategyPlan[];
}

const NOTICE_TEXT: Record<ExplanationFallbackReason, string> = {
  AI_NOT_CONFIGURED: '服务端未配置 AI 密钥，当前为规则参考结果（未进行 AI 分析）。',
  TIMEOUT: 'AI 分析请求超时，已保留规则参考结果（未进行 AI 分析）。',
  UPSTREAM_ERROR: 'AI 服务暂时不可用，已保留规则参考结果（未进行 AI 分析）。',
  INVALID_RESPONSE: 'AI 返回内容不符合约定结构，已保留规则参考结果（未进行 AI 分析）。',
  NETWORK_ERROR: '网络异常，无法获取 AI 分析，已保留规则参考结果。',
  INVALID_REQUEST: '请求参数不合法，已保留规则参考结果（未进行 AI 分析）。',
};

function toValueInput(input: LensAnalysisInput): ItemValueInput {
  return {
    name: input.item.name,
    priceCents: input.item.priceCents,
    expectedUses: input.item.expectedUses,
    importance: input.item.importance,
    availableCents: input.availableCents,
    goalLabel: input.goalLabel,
    persona: input.persona,
    purpose: input.insight.purpose,
    model: input.insight.model,
    existingAlternatives: input.insight.existingAlternatives,
    annualUpkeepCents: input.insight.annualUpkeepCents,
    acceptablePerUseCents: input.acceptablePerUseCents,
    otherItemNames: input.otherItemNames,
  };
}

export function buildLocalLensResult(
  input: LensAnalysisInput,
  reason: ExplanationFallbackReason = 'UPSTREAM_ERROR',
  requestId = createRequestId(),
): LensAnalysisResult {
  const valueInput = toValueInput(input);
  const reference = analyzeValue(valueInput);
  return {
    mode: 'basic',
    requestId,
    dimensions: reference.dimensions,
    ...buildValueNarrative(valueInput, reference),
    amounts: {
      perUseCents: reference.perUseCents,
      acceptablePerUseCents: reference.acceptablePerUseCents,
      targetUses: reference.target.targetUses,
      extraUsesNeeded: reference.target.extraUsesNeeded,
      budgetShare: reference.budgetShare,
      balanceAfterCents: reference.balanceAfterCents,
      overBudget: reference.overBudget,
    },
    notice: NOTICE_TEXT[reason],
  };
}

const DIMENSION_IDS = new Set<ValueDimensionId>(VALUE_DIMENSIONS.map((dimension) => dimension.id));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}

function readTextList(value: unknown, min: number, max: number, maxLength: number): string[] | null {
  if (!Array.isArray(value)) return null;
  const list: string[] = [];
  for (const entry of value) {
    const text = readText(entry, maxLength);
    if (!text) return null;
    list.push(text);
  }
  if (list.length < min || list.length > max) return null;
  return list;
}

function parseDimensions(value: unknown): ValueDimensionResult[] | null {
  if (!Array.isArray(value) || value.length !== VALUE_DIMENSIONS.length) return null;
  const seen = new Set<string>();
  const dimensions: ValueDimensionResult[] = [];

  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !DIMENSION_IDS.has(raw.id as ValueDimensionId)) {
      return null;
    }
    if (seen.has(raw.id)) return null;
    seen.add(raw.id);

    const score = raw.score;
    if (
      score !== null &&
      (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5)
    ) {
      return null;
    }
    const basis = readTextList(raw.basis, 1, 4, 120);
    const knownFacts = readTextList(raw.knownFacts, 0, 4, 120);
    const uncertainties = readTextList(raw.uncertainties, 0, 4, 120);
    const advice = readText(raw.advice, 160);
    if (!basis || !knownFacts || !uncertainties || !advice) return null;

    dimensions.push({
      id: raw.id as ValueDimensionId,
      label: VALUE_DIMENSIONS.find((entry) => entry.id === raw.id)?.label ?? raw.id,
      score: score as number | null,
      basis,
      knownFacts,
      uncertainties,
      advice,
    });
  }

  if (seen.size !== DIMENSION_IDS.size) return null;
  return dimensions;
}

/** 严格解析服务端/模型结果；失败返回 null 由调用方降级。 */
export function parseLensAnalysis(
  value: unknown,
  local: LensAnalysisResult,
): LensAnalysisResult | null {
  if (!isRecord(value)) return null;
  if (value.mode !== 'ai' && value.mode !== 'basic') return null;

  // 基础模式以本地确定性结果为准，只吸收服务端的降级说明。
  if (value.mode === 'basic') {
    return {
      ...local,
      mode: 'basic',
      requestId: typeof value.requestId === 'string' && value.requestId ? value.requestId : local.requestId,
      notice: typeof value.notice === 'string' && value.notice.trim() ? value.notice : local.notice,
    };
  }

  const dimensions = parseDimensions(value.dimensions);
  const realProblem = readText(value.realProblem, 240);
  const overestimatedValue = readText(value.overestimatedValue, 240);
  const repeatPurchaseRisk = readText(value.repeatPurchaseRisk, 240);
  const reflectionQuestion = readText(value.reflectionQuestion, 200);
  const betterConditions = readTextList(value.betterConditions, 1, 4, 160);
  const alternatives = readTextList(value.alternatives, 0, 4, 160);
  if (!dimensions || !realProblem || !overestimatedValue || !repeatPurchaseRisk || !reflectionQuestion) {
    return null;
  }
  if (!betterConditions || !alternatives) return null;

  // 金额永远以本地计算结果为准，忽略任何来自模型/服务端的金额字段。
  return {
    mode: 'ai',
    requestId: typeof value.requestId === 'string' && value.requestId ? value.requestId : local.requestId,
    dimensions,
    realProblem,
    overestimatedValue,
    repeatPurchaseRisk,
    betterConditions,
    alternatives,
    reflectionQuestion,
    amounts: local.amounts,
    notice: null,
  };
}

export function buildLocalArenaResult(
  input: ArenaAnalysisInput,
  reason: ExplanationFallbackReason = 'UPSTREAM_ERROR',
  requestId = createRequestId(),
): ArenaAnalysisResult {
  const essential = input.items.filter((item) => item.importance >= 4);
  const highUse = input.items.filter((item) => item.expectedUses >= 60);
  const withAlternatives = input.items.filter(
    (item) =>
      item.existingAlternatives &&
      !/^(无|没有|暂无|none|n\/a|na)$/i.test(item.existingAlternatives.trim()),
  );
  const cheapest = [...input.plans].sort((a, b) => a.summary.spendCents - b.summary.spendCents)[0];
  const names = (list: readonly ArenaItem[]) =>
    list.length > 0 ? list.map((item) => item.name).join('、') : '无';

  const rounds: ArenaRoundNote[] = ARENA_ROUNDS.map((meta) => {
    if (meta.id === 'round1') {
      return {
        ...meta,
        verdict: `${essential.length} 件被标记为重要（≥4/5）`,
        commentary:
          essential.length > 0
            ? `重要商品：${names(essential)}。其余商品需要说明没有它时哪个具体场景会受影响。`
            : '还没有商品被标记为重要，先补充真实使用场景。',
      };
    }
    if (meta.id === 'round2') {
      return {
        ...meta,
        verdict: `${highUse.length} 件预计使用 ≥60 次`,
        commentary:
          highUse.length > 0
            ? `高频商品：${names(highUse)}；低频商品优先考虑替代或延后。`
            : '预计使用次数普遍偏低，建议先降低购买件数。',
      };
    }
    if (meta.id === 'round3') {
      return {
        ...meta,
        verdict:
          withAlternatives.length > 0
            ? `${withAlternatives.length} 件已有替代品`
            : '未填写已有替代品，暂不判重复消费',
        commentary:
          withAlternatives.length > 0
            ? `存在重复消费风险：${names(withAlternatives)}。`
            : '补充已有替代品后，这一回合才能给出明确淘汰结论。',
      };
    }
    return {
      ...meta,
      verdict: '按重要性顺序分配预算',
      commentary: cheapest
        ? `最省方案支出 ${formatCents(cheapest.summary.spendCents)}，剩余 ${formatCents(cheapest.summary.balanceCents)}。`
        : '没有可用组合。',
    };
  });

  const plans: ArenaPlanNote[] = input.plans.map((plan) => ({
    goal: plan.goal,
    verdict: plan.isEmptyPlan
      ? '暂不购买'
      : `保留 ${plan.keptIds.length} 件 · 剩余 ${formatCents(plan.summary.balanceCents)}`,
    rationale: plan.reasons.slice(0, 3).join('；'),
    opportunityCost: plan.opportunityCost,
  }));

  return {
    mode: 'basic',
    requestId,
    headline: '基础模式：5 种目标组合（未进行 AI 分析）',
    rounds,
    plans,
    finalReflection: '如果一周后再决定，你还会保留同样的商品吗？',
    notice: NOTICE_TEXT[reason],
  };
}

export function parseArenaAnalysis(
  value: unknown,
  local: ArenaAnalysisResult,
): ArenaAnalysisResult | null {
  if (!isRecord(value)) return null;
  if (value.mode !== 'ai' && value.mode !== 'basic') return null;

  if (value.mode === 'basic') {
    return {
      ...local,
      mode: 'basic',
      requestId: typeof value.requestId === 'string' && value.requestId ? value.requestId : local.requestId,
      notice: typeof value.notice === 'string' && value.notice.trim() ? value.notice : local.notice,
    };
  }

  const headline = readText(value.headline, 80);
  const finalReflection = readText(value.finalReflection, 160);
  if (!headline || !finalReflection) return null;

  if (!Array.isArray(value.rounds) || value.rounds.length !== ARENA_ROUNDS.length) return null;
  const rounds: ArenaRoundNote[] = [];
  for (let index = 0; index < ARENA_ROUNDS.length; index += 1) {
    const meta = ARENA_ROUNDS[index];
    const raw = value.rounds[index];
    if (!isRecord(raw) || raw.id !== meta.id) return null;
    const verdict = readText(raw.verdict, 120);
    const commentary = readText(raw.commentary, 300);
    if (!verdict || !commentary) return null;
    rounds.push({ id: meta.id, title: meta.title, verdict, commentary });
  }

  if (!Array.isArray(value.plans) || value.plans.length !== inputPlanCount(local)) return null;
  const byGoal = new Map<StrategyGoal, ArenaPlanNote>();
  for (const raw of value.plans) {
    if (!isRecord(raw) || typeof raw.goal !== 'string') return null;
    const goal = raw.goal as StrategyGoal;
    if (!local.plans.some((plan) => plan.goal === goal) || byGoal.has(goal)) return null;
    const verdict = readText(raw.verdict, 80);
    const rationale = readText(raw.rationale, 300);
    const opportunityCost = readText(raw.opportunityCost, 240);
    if (!verdict || !rationale || !opportunityCost) return null;
    byGoal.set(goal, { goal, verdict, rationale, opportunityCost });
  }
  if (byGoal.size !== local.plans.length) return null;

  return {
    mode: 'ai',
    requestId: typeof value.requestId === 'string' && value.requestId ? value.requestId : local.requestId,
    headline,
    rounds,
    plans: local.plans.map((plan) => byGoal.get(plan.goal) as ArenaPlanNote),
    finalReflection,
    notice: null,
  };
}

function inputPlanCount(local: ArenaAnalysisResult): number {
  return local.plans.length;
}

interface RequestOptions {
  endpoint?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

type PostResult =
  | { kind: 'ok'; data: unknown }
  | { kind: 'fallback'; reason: ExplanationFallbackReason };

async function postAnalysis(
  body: unknown,
  { endpoint = '/api/explain', timeoutMs = 9000, signal, fetchImpl = fetch }: RequestOptions,
): Promise<PostResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener('abort', abortFromCaller);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) return { kind: 'fallback', reason: 'UPSTREAM_ERROR' };
    try {
      return { kind: 'ok', data: await response.json() };
    } catch {
      return { kind: 'fallback', reason: 'INVALID_RESPONSE' };
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: 'fallback', reason: controller.signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}

/** 价格透镜 AI 分析请求；失败时返回明确标注的基础模式结果。 */
export async function requestLensAnalysis(
  input: LensAnalysisInput,
  options: RequestOptions = {},
): Promise<LensAnalysisResult> {
  const requestId = createRequestId();
  const local = buildLocalLensResult(input, 'UPSTREAM_ERROR', requestId);

  const payload = {
    kind: 'lens',
    requestId,
    availableCents: input.availableCents,
    item: input.item,
    insight: {
      purpose: input.insight.purpose,
      model: input.insight.model,
      existingAlternatives: input.insight.existingAlternatives,
      acceptablePerUseCents: input.acceptablePerUseCents,
      annualUpkeepCents: input.insight.annualUpkeepCents,
    },
    goalLabel: input.goalLabel ?? '',
    persona: input.persona ?? null,
  };

  const posted = await postAnalysis(payload, options);
  if (posted.kind === 'fallback') {
    return buildLocalLensResult(input, posted.reason, requestId);
  }
  const parsed = parseLensAnalysis(posted.data, local);
  return parsed ?? buildLocalLensResult(input, 'INVALID_RESPONSE', requestId);
}

/** 预算大逃杀 AI 裁判请求；组合与金额始终来自本地 core。 */
export async function requestArenaAnalysis(
  input: ArenaAnalysisInput,
  options: RequestOptions = {},
): Promise<ArenaAnalysisResult> {
  const requestId = createRequestId();
  const local = buildLocalArenaResult(input, 'UPSTREAM_ERROR', requestId);

  const payload = {
    kind: 'arena',
    requestId,
    availableCents: input.availableCents,
    goalLabel: input.goalLabel ?? '',
    persona: input.persona ?? null,
    items: input.items.map((item) => ({
      id: item.id,
      name: item.name,
      priceCents: item.priceCents,
      importance: item.importance,
      expectedUses: item.expectedUses,
      purpose: item.purpose ?? '',
      existingAlternatives: item.existingAlternatives ?? '',
    })),
    plans: input.plans.map((plan) => ({ goal: plan.goal, keptIds: plan.keptIds })),
  };

  const posted = await postAnalysis(payload, options);
  if (posted.kind === 'fallback') {
    return buildLocalArenaResult(input, posted.reason, requestId);
  }
  const parsed = parseArenaAnalysis(posted.data, local);
  return parsed ?? buildLocalArenaResult(input, 'INVALID_RESPONSE', requestId);
}

/** 从 B 的本地 insights 取商品补充信息，便于组件组装请求。 */
export function insightFor(insights: InsightsState, itemId: string): ItemInsight {
  return getItemInsight(insights, itemId);
}

/** 预算占比展示辅助（用于组合卡片的可核对文案）。 */
export function shareOf(partCents: number, wholeCents: number): number | null {
  return safeRatio(partCents, wholeCents);
}
