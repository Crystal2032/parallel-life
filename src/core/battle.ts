import { formatCents } from './money';
import { computeDisposableCents, summarizeScenario, type PricedItem, type ScenarioSummary } from './scenario';

/** 预算大逃杀最多同时展示 6 件商品。 */
export const BATTLE_MAX_ITEMS = 6;
/** 枚举组合的安全上限（2^10 = 1024 次，纯本地计算）。 */
const ENUMERATION_LIMIT = 10;

export interface BattleItem extends PricedItem {
  category?: string;
}

export interface BattleSelection extends ScenarioSummary {
  keptIds: string[];
  keptItems: BattleItem[];
  droppedIds: string[];
  remainingSlots: number;
}

/** 点击"保留/淘汰"：已选则移除，未选则追加（保持点击顺序）。 */
export function toggleKeep(keptIds: readonly string[], id: string): string[] {
  return keptIds.includes(id) ? keptIds.filter((item) => item !== id) : [...keptIds, id];
}

/** 把选中 ID 还原成完整选择结果；未知 ID 自动忽略，不抛错。 */
export function buildSelection(
  items: readonly BattleItem[],
  keptIds: readonly string[],
  budgetCents: number,
  reserveCents = 0,
): BattleSelection {
  const byId = new Map(items.map((item) => [item.id, item]));
  const keptItems = keptIds.map((id) => byId.get(id)).filter((item): item is BattleItem => Boolean(item));
  const keptSet = new Set(keptItems.map((item) => item.id));

  return {
    ...summarizeScenario({ items: keptItems, budgetCents, reserveCents }),
    keptIds: keptItems.map((item) => item.id),
    keptItems,
    droppedIds: items.filter((item) => !keptSet.has(item.id)).map((item) => item.id),
    remainingSlots: Math.max(0, BATTLE_MAX_ITEMS - items.length),
  };
}

export interface BattlePlan {
  keptIds: string[];
  keptItems: BattleItem[];
  summary: ScenarioSummary;
  /** 命中用户优先级的加权得分，越高越靠前 */
  priorityScore: number;
}

export interface SuggestBattlePlansOptions {
  budgetCents: number;
  reserveCents?: number;
  /** 用户填写的优先级：数组越靠前权重越高 */
  priorityIds?: readonly string[];
  maxPlans?: number;
}

/**
 * 在可动用预算内枚举不超过 6 件的组合，按"优先级命中 → 花得更充分"排序。
 * 手动选择始终是主路径，这里只作为"极速推荐"的备选。
 */
export function suggestBattlePlans(
  items: readonly BattleItem[],
  { budgetCents, reserveCents = 0, priorityIds = [], maxPlans = 3 }: SuggestBattlePlansOptions,
): BattlePlan[] {
  if (items.length === 0 || items.length > ENUMERATION_LIMIT) return [];

  const disposable = computeDisposableCents(budgetCents, reserveCents);
  if (disposable <= 0) return [];

  const weightOf = (id: string) => {
    const index = priorityIds.indexOf(id);
    return index === -1 ? 0 : priorityIds.length - index;
  };

  const plans: BattlePlan[] = [];
  const total = 1 << items.length;

  for (let mask = 1; mask < total; mask += 1) {
    const keptItems = items.filter((_, index) => (mask & (1 << index)) !== 0);
    const summary = summarizeScenario({ items: keptItems, budgetCents, reserveCents });
    if (summary.spendCents <= 0 || summary.isOverBudget) continue;

    plans.push({
      keptIds: keptItems.map((item) => item.id),
      keptItems,
      summary,
      priorityScore: keptItems.reduce((score, item) => score + weightOf(item.id), 0),
    });
  }

  plans.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    if (b.summary.spendCents !== a.summary.spendCents) return b.summary.spendCents - a.summary.spendCents;
    return a.keptIds.length - b.keptIds.length;
  });

  return plans.slice(0, Math.max(1, maxPlans));
}

export interface BattleRecommendation extends BattlePlan {
  droppedItems: BattleItem[];
  /** 推荐依据：只陈述优先级、预算与商品事实，不含随机因素 */
  reasons: string[];
}

export interface RecommendBattlePlanOptions extends SuggestBattlePlansOptions {
  /** 用户填写的优先级（商品 id，越靠前越重要） */
  priorityIds?: readonly string[];
}

/**
 * 智能组合：在预算约束下按优先级选出唯一推荐方案，并给出可核对的依据。
 * 与 suggestBattlePlans 同源，结果确定、可复现，不是随机推荐。
 */
export function recommendBattlePlan(
  items: readonly BattleItem[],
  options: RecommendBattlePlanOptions,
): BattleRecommendation | null {
  const plan = suggestBattlePlans(items, { ...options, maxPlans: 1 })[0];
  if (!plan) return null;

  const keptSet = new Set(plan.keptIds);
  const droppedItems = items.filter((item) => !keptSet.has(item.id));
  const priorityIds = options.priorityIds ?? [];
  const priorityHits = plan.keptItems.filter((item) => priorityIds.includes(item.id)).length;

  return {
    ...plan,
    droppedItems,
    reasons: [
      `按优先级命中 ${priorityHits} 件商品`,
      `总支出 ${formatCents(plan.summary.spendCents)}，未超过可动用预算 ${formatCents(plan.summary.disposableCents)}`,
      droppedItems.length > 0
        ? `淘汰 ${droppedItems.map((item) => item.name).join('、')} 以保持在预算内`
        : '所有候选商品都在预算内',
    ],
  };
}
