import { formatCents, formatRatio, safeCents, safeRatio } from './money';
import { recommendBattlePlan, type BattleItem } from './battle';
import { computeCostPerUse, computeDisposableCents, summarizeScenario, type CostPerUse, type ScenarioSummary } from './scenario';

export interface PersonalizationContext {
  /** 偏好人格名称（来自偏好测试，仅作措辞参考） */
  preferenceLabel?: string | null;
  /** 用户填写的个人目标 */
  goal?: string | null;
}

export type ParallelPathId = 'keep-all' | 'recommended' | 'defer';

export interface ParallelPath {
  id: ParallelPathId;
  label: string;
  keptIds: string[];
  keptItems: BattleItem[];
  summary: ScenarioSummary;
  /** 当前选择带来的价值 */
  value: string;
  /** 放弃的其他已知选择 */
  tradeoff: string;
  /** 预算影响 */
  budgetImpact: string;
  /** 与个人目标的关系（目标未填写时明确提示） */
  goalLink: string;
  /** 值得进一步考虑的问题 */
  question: string;
  /** 组合依据，可核对 */
  basis: string[];
}

export interface BuildParallelPathsInput {
  items: readonly BattleItem[];
  budgetCents: number;
  reserveCents?: number;
  /** 用户填写的优先级（商品 id，越靠前越重要） */
  priorityIds?: readonly string[];
  context?: PersonalizationContext;
}

/** 按优先级排序商品；未填写的排在后面，保持原顺序。 */
export function sortByPriority(items: readonly BattleItem[], priorityIds: readonly string[] = []): BattleItem[] {
  return items
    .map((item, index) => ({ item, index, rank: priorityIds.indexOf(item.id) }))
    .sort((a, b) => {
      const rankA = a.rank === -1 ? Number.MAX_SAFE_INTEGER : a.rank;
      const rankB = b.rank === -1 ? Number.MAX_SAFE_INTEGER : b.rank;
      if (rankA !== rankB) return rankA - rankB;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

function goalLinkText(context: PersonalizationContext | undefined, summary: ScenarioSummary): string {
  const goal = context?.goal?.trim();
  if (!goal) return '尚未填写个人目标；补充目标后可评估这笔支出与目标的关系。';
  return `你填写的目标是「${goal}」；该路径占用可动用预算的 ${formatRatio(
    safeRatio(summary.spendCents, summary.disposableCents),
  )}，请确认是否仍为目标留出余量。`;
}

function namesOf(items: readonly BattleItem[]): string {
  return items.map((item) => item.name).join('、');
}

/**
 * 生成三条平行人生路径：全部保留 / 预算内推荐 / 暂不购买。
 * 所有金额、商品与取舍均来自输入事实，不编造使用经历、价格或回报。
 */
export function buildParallelPaths(input: BuildParallelPathsInput): ParallelPath[] {
  const { items, budgetCents, reserveCents = 0, priorityIds = [], context } = input;
  const disposableCents = computeDisposableCents(budgetCents, reserveCents);
  const allSummary = summarizeScenario({ items, budgetCents, reserveCents });
  const recommendation = recommendBattlePlan(items, { budgetCents, reserveCents, priorityIds, maxPlans: 1 });

  const recommendedItems = recommendation?.keptItems ?? sortByPriority(items, priorityIds).slice(0, 1);
  const recommendedSummary = summarizeScenario({ items: recommendedItems, budgetCents, reserveCents });
  const keptSet = new Set(recommendedItems.map((item) => item.id));
  const droppedItems = items.filter((item) => !keptSet.has(item.id));

  const paths: ParallelPath[] = [];

  // 路径一：全部保留
  paths.push({
    id: 'keep-all',
    label: '全部保留',
    keptIds: items.map((item) => item.id),
    keptItems: [...items],
    summary: allSummary,
    value: items.length > 0 ? `一次拿到 ${items.length} 件商品：${namesOf(items)}。` : '当前没有候选商品。',
    tradeoff: '放弃其他未选情景，并把当前可动用预算全部投入这套组合。',
    budgetImpact: allSummary.isOverBudget
      ? `超支 ${formatCents(allSummary.overspendCents)}，需要从保留金或其他支出中补足。`
      : `购买后剩余 ${formatCents(allSummary.balanceCents)}。`,
    goalLink: goalLinkText(context, allSummary),
    question: '这些商品里，哪一件最容易被现有物品替代？',
    basis: [`候选 ${items.length} 件`, `支出 ${formatCents(allSummary.spendCents)}`],
  });

  // 路径二：预算内推荐（无可用方案时退回优先级最高的一件）
  paths.push({
    id: 'recommended',
    label: recommendation ? '预算内推荐' : '核心优先',
    keptIds: recommendedItems.map((item) => item.id),
    keptItems: recommendedItems,
    summary: recommendedSummary,
    value:
      recommendedItems.length > 0
        ? `在可动用预算内保住 ${recommendedItems.length} 件：${namesOf(recommendedItems)}。`
        : '可动用预算为 0，暂时无法组合商品。',
    tradeoff:
      droppedItems.length > 0
        ? `放弃：${namesOf(droppedItems)}。`
        : '没有需要淘汰的商品，取舍空间主要在使用频率上。',
    budgetImpact: recommendedSummary.isOverBudget
      ? `仍超支 ${formatCents(recommendedSummary.overspendCents)}。`
      : `购买后剩余 ${formatCents(recommendedSummary.balanceCents)}，可留作缓冲。`,
    goalLink: goalLinkText(context, recommendedSummary),
    question: '被淘汰的商品，能否用已有物品或更低成本的替代品满足？',
    basis:
      recommendation?.reasons ??
      [`优先级最高：${recommendedItems.map((item) => item.name).join('、') || '暂无商品'}`, '未超出可动用预算'],
  });

  // 路径三：暂不购买
  paths.push({
    id: 'defer',
    label: '暂不购买',
    keptIds: [],
    keptItems: [],
    summary: summarizeScenario({ items: [], budgetCents, reserveCents }),
    value: `保留 ${formatCents(disposableCents)} 可动用预算，延后决策。`,
    tradeoff: items.length > 0 ? `放弃：${namesOf(items)}（当前合计 ${formatCents(allSummary.spendCents)}）。` : '暂无商品可放弃。',
    budgetImpact: '支出 ¥0.00，可动用预算全额保留。',
    goalLink: goalLinkText(context, summarizeScenario({ items: [], budgetCents, reserveCents })),
    question: '如果一周后再决定，你还会选同样的商品吗？',
    basis: ['支出为 0', '预算全部保留'],
  });

  return paths;
}

export interface PurchaseAlternative {
  name: string;
  priceCents: number;
}

export type LensDimensionId = 'budget' | 'usage' | 'balance' | 'opportunity';

export interface LensDimension {
  id: LensDimensionId;
  label: string;
  value: string;
  note: string;
  tone: 'good' | 'warn' | 'neutral';
}

export interface PurchaseAnalysis {
  priceCents: number;
  disposableCents: number;
  budgetShare: number | null;
  perUse: CostPerUse;
  balanceAfterCents: number;
  overspendCents: number;
  dimensions: LensDimension[];
  opportunity: { name: string; priceCents: number; note: string } | null;
  /** 只包含用户实际填写或系统规则产生的假设 */
  assumptions: string[];
}

export interface AnalyzePurchaseInput {
  priceCents: number;
  budgetCents: number;
  reserveCents?: number;
  uses: number | null;
  alternatives?: readonly PurchaseAlternative[];
  /** 来自「使用年限 + 每周频率」估算的假设说明 */
  usageAssumption?: string | null;
}

/**
 * 价格透镜四维分析：预算 / 使用 / 余额 / 机会成本。
 * 机会成本只与用户实际填写的其他商品比较，不虚构外部价格。
 */
export function analyzePurchase(input: AnalyzePurchaseInput): PurchaseAnalysis {
  const priceCents = Math.max(0, safeCents(input.priceCents));
  const disposableCents = computeDisposableCents(input.budgetCents, input.reserveCents ?? 0);
  const budgetShare = safeRatio(priceCents, disposableCents);
  const perUse = computeCostPerUse(priceCents, input.uses);
  const balanceAfterCents = disposableCents - priceCents;
  const overspendCents = Math.max(0, -balanceAfterCents);
  const alternatives = [...(input.alternatives ?? [])].filter((item) => item.name.trim() && item.priceCents >= 0);

  const opportunityAlternative = pickAlternative(alternatives, priceCents);
  const opportunity = opportunityAlternative
    ? {
        name: opportunityAlternative.name,
        priceCents: Math.round(opportunityAlternative.priceCents),
        note: `同样这笔钱也可选择「${opportunityAlternative.name}」（${formatCents(
          opportunityAlternative.priceCents,
        )}）；选择当前商品意味着暂缓它。`,
      }
    : null;

  const dimensions: LensDimension[] = [
    {
      id: 'budget',
      label: '预算透镜',
      value: formatRatio(budgetShare),
      note:
        disposableCents === 0
          ? '可动用预算为 0，占比无法计算。'
          : `可动用预算 ${formatCents(disposableCents)}。`,
      tone: budgetShare === null ? 'warn' : budgetShare > 1 ? 'warn' : 'good',
    },
    {
      id: 'usage',
      label: '使用透镜',
      value: perUse.label,
      note:
        perUse.perUseCents === null
          ? '填写使用次数后可计算每次成本。'
          : `按 ${input.uses} 次使用估算。`,
      tone: perUse.perUseCents === null ? 'neutral' : 'good',
    },
    {
      id: 'balance',
      label: '余额透镜',
      value: formatCents(Math.abs(balanceAfterCents)),
      note:
        balanceAfterCents < 0
          ? `购买后超支，真实缺口 ${formatCents(overspendCents)}。`
          : '购买后仍保留的可动用余额。',
      tone: balanceAfterCents < 0 ? 'warn' : 'good',
    },
    {
      id: 'opportunity',
      label: '机会成本透镜',
      value: opportunity ? opportunity.name : '—',
      note: opportunity ? opportunity.note : '尚未填写替代商品；补充后可比较机会成本。',
      tone: 'neutral',
    },
  ];

  const assumptions = input.usageAssumption?.trim() ? [input.usageAssumption.trim()] : [];

  return {
    priceCents,
    disposableCents,
    budgetShare,
    perUse,
    balanceAfterCents,
    overspendCents,
    dimensions,
    opportunity,
    assumptions,
  };
}

/** 优先选择「价格不高于当前商品」的替代品中价格最高的一件；否则取最便宜的一件。 */
function pickAlternative(alternatives: readonly PurchaseAlternative[], priceCents: number): PurchaseAlternative | null {
  if (alternatives.length === 0) return null;
  const sorted = [...alternatives].sort((a, b) => {
    if (b.priceCents !== a.priceCents) return b.priceCents - a.priceCents;
    return a.name.localeCompare(b.name);
  });
  const affordable = sorted.find((item) => item.priceCents <= priceCents);
  return affordable ?? sorted[sorted.length - 1];
}
