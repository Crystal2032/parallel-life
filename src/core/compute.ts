/**
 * 计算占位实现（B 角色可整体替换）
 * 契约见 docs/SPRINT.md 第 3.4 节，保持以下三个导出函数签名即可。
 */
import type { Item, ItemCostBreakdown, ScenarioTotals } from '../shared/types';

/** 可动用预算 = 总预算 - 预留，下限 0 */
export function getAvailableCents(budgetCents: number, reserveCents: number): number {
  return Math.max(0, Math.round(budgetCents) - Math.round(reserveCents));
}

/** 单件商品的价格透镜 */
export function priceLens(item: Item, availableCents: number): ItemCostBreakdown {
  const uses = Math.max(1, Math.round(item.expectedUses));
  return {
    itemId: item.id,
    budgetShare: availableCents > 0 ? item.priceCents / availableCents : item.priceCents > 0 ? 1 : 0,
    balanceAfterCents: availableCents - item.priceCents,
    costPerUseCents: Math.round(item.priceCents / uses),
  };
}

/** 一组商品（替代组合）的汇总 */
export function scenarioTotals(items: Item[], availableCents: number): ScenarioTotals {
  const totalCents = items.reduce((sum, item) => sum + item.priceCents, 0);
  const totalUses = items.reduce((sum, item) => sum + Math.max(1, item.expectedUses), 0);
  return {
    totalCents,
    budgetShare: availableCents > 0 ? totalCents / availableCents : totalCents > 0 ? 1 : 0,
    balanceAfterCents: availableCents - totalCents,
    averageCostPerUseCents: totalUses > 0 ? Math.round(totalCents / totalUses) : 0,
  };
}
