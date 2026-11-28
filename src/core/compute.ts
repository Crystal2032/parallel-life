/**
 * 计算适配层：主页面只依赖这三个函数，内部全部走 B 的 core 模块，
 * 保证界面、工具、服务端使用同一套整数分规则。
 */
import type { Item, ItemCostBreakdown, ScenarioTotals } from '../shared/types';
import { computeCostPerUse, computeDisposableCents, safeRatio, summarizeScenario } from './index';

/** 可动用预算 = 总预算 - 预留，下限 0 */
export function getAvailableCents(budgetCents: number, reserveCents: number): number {
  return computeDisposableCents(budgetCents, reserveCents);
}

/** 单件商品的价格透镜 */
export function priceLens(item: Item, availableCents: number): ItemCostBreakdown {
  return {
    itemId: item.id,
    budgetShare: safeRatio(item.priceCents, availableCents),
    balanceAfterCents: availableCents - item.priceCents,
    costPerUseCents: computeCostPerUse(item.priceCents, item.expectedUses).perUseCents ?? 0,
  };
}

/** 一组商品（替代组合）的汇总 */
export function scenarioTotals(items: Item[], availableCents: number): ScenarioTotals {
  const summary = summarizeScenario({ items, budgetCents: availableCents });
  const totalUses = items.reduce((sum, item) => sum + Math.max(1, item.expectedUses), 0);
  return {
    totalCents: summary.spendCents,
    budgetShare: summary.budgetShare,
    balanceAfterCents: summary.balanceCents,
    averageCostPerUseCents: totalUses > 0 ? Math.round(summary.spendCents / totalUses) : 0,
  };
}
