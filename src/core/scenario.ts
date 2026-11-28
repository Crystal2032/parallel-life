import { formatCents, safeCents, safeRatio } from './money';

/** 商品最小契约：A 的主页面只需提供 id / name / priceCents。 */
export interface PricedItem {
  id: string;
  name: string;
  priceCents: number;
}

export interface ScenarioSummary {
  /** 可动用预算 = 预算 - 保留金，最低为 0 */
  disposableCents: number;
  /** 情景支出 = 选中商品价格求和 */
  spendCents: number;
  /** 情景余额 = 可动用预算 - 情景支出，可为负（超支） */
  balanceCents: number;
  /** 超支缺口 = max(0, -balance)，保留真实数值 */
  overspendCents: number;
  /** 预算占比，可动用预算为 0 时返回 null */
  budgetShare: number | null;
  itemCount: number;
  isEmpty: boolean;
  isOverBudget: boolean;
}

export interface ScenarioInput {
  items: readonly PricedItem[];
  budgetCents: number;
  reserveCents?: number;
}

/** 可动用预算＝budgetCents－reserveCents；保留金大于预算时按 0 处理（不产生负预算）。 */
export function computeDisposableCents(budgetCents: number, reserveCents = 0): number {
  const budget = Math.max(0, safeCents(budgetCents));
  const reserve = Math.max(0, safeCents(reserveCents));
  return Math.max(0, budget - reserve);
}

/** 情景支出：忽略非法/负数价格，空数组为 0。 */
export function sumItemCents(items: readonly { priceCents: number }[]): number {
  return items.reduce((total, item) => total + Math.max(0, safeCents(item.priceCents)), 0);
}

/** 汇总一个消费情景。空输入：支出 0、余额等于可动用预算、占比 null。 */
export function summarizeScenario({ items, budgetCents, reserveCents = 0 }: ScenarioInput): ScenarioSummary {
  const disposableCents = computeDisposableCents(budgetCents, reserveCents);
  const spendCents = sumItemCents(items);
  const balanceCents = disposableCents - spendCents;
  const overspendCents = Math.max(0, -balanceCents);

  return {
    disposableCents,
    spendCents,
    balanceCents,
    overspendCents,
    budgetShare: safeRatio(spendCents, disposableCents),
    itemCount: items.length,
    isEmpty: items.length === 0,
    isOverBudget: overspendCents > 0,
  };
}

export interface CostPerUse {
  /** 每次使用成本（分，四舍五入）；次数为 0 / 非法时为 null */
  perUseCents: number | null;
  /** 展示文案，无效时显式给出 — 而不是 0 或 Infinity */
  label: string;
}

/**
 * 预计每次使用成本 = 价格 / 使用次数。
 * 使用次数 <= 0 或非有限 → null（UI 显示"填写次数后计算"）。
 */
export function computeCostPerUse(priceCents: number, uses: number | null | undefined): CostPerUse {
  if (uses === null || uses === undefined || !Number.isFinite(uses) || uses <= 0) {
    return { perUseCents: null, label: '—' };
  }
  const price = Math.max(0, safeCents(priceCents));
  const perUseCents = Math.round(price / uses);
  return { perUseCents, label: formatCents(perUseCents) };
}

/** 余额展示辅助：超支时给出带缺口的文案。 */
export function describeBalance(summary: ScenarioSummary): string {
  if (summary.spendCents === 0 && summary.isEmpty) {
    return `尚未选择商品，可动用预算 ${formatCents(summary.disposableCents)}`;
  }
  if (summary.isOverBudget) {
    return `超出预算 ${formatCents(summary.overspendCents)}`;
  }
  return `剩余 ${formatCents(summary.balanceCents)}`;
}
