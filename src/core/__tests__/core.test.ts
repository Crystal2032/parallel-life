import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildSelection, suggestBattlePlans, toggleKeep, type BattleItem } from '../battle';
import { formatCents, formatRatio, parseAmountToCents, parseCount, safeRatio } from '../money';
import { scorePreference, PREFERENCE_QUESTIONS } from '../preferences';
import { computeCostPerUse, computeDisposableCents, summarizeScenario } from '../scenario';

const tablet: BattleItem = { id: 'tablet', name: '平板', priceCents: 150_000 };
const headphones: BattleItem = { id: 'headphones', name: '耳机', priceCents: 99_900 };
const course: BattleItem = { id: 'course', name: '课程', priceCents: 60_000 };
const items = [tablet, headphones, course];

describe('可动用预算', () => {
  it('3000 元预算无保留金 → 300000 分', () => {
    assert.equal(computeDisposableCents(300_000, 0), 300_000);
  });

  it('保留金从预算中扣除', () => {
    assert.equal(computeDisposableCents(300_000, 100_000), 200_000);
  });

  it('保留金大于预算时按 0 处理', () => {
    assert.equal(computeDisposableCents(100_000, 300_000), 0);
  });
});

describe('情景汇总', () => {
  it('3000 元预算买 1500 元平板 → 支出 1500、剩余 1500', () => {
    const summary = summarizeScenario({ items: [tablet], budgetCents: 300_000 });
    assert.equal(summary.disposableCents, 300_000);
    assert.equal(summary.spendCents, 150_000);
    assert.equal(summary.balanceCents, 150_000);
    assert.equal(summary.overspendCents, 0);
    assert.equal(summary.budgetShare, 0.5);
    assert.equal(summary.isEmpty, false);
  });

  it('平板+耳机+课程 → 支出 3099 元、超支 99 元（保留真实缺口）', () => {
    const summary = summarizeScenario({ items, budgetCents: 300_000 });
    assert.equal(summary.spendCents, 309_900);
    assert.equal(summary.balanceCents, -9_900);
    assert.equal(summary.overspendCents, 9_900);
    assert.equal(summary.isOverBudget, true);
    assert.equal(formatCents(summary.overspendCents), '¥99.00');
  });

  it('淘汰耳机后 → 支出 2100 元、剩余 900 元', () => {
    const selection = buildSelection(items, ['tablet', 'course'], 300_000);
    assert.equal(selection.spendCents, 210_000);
    assert.equal(selection.balanceCents, 90_000);
    assert.deepEqual(selection.keptIds, ['tablet', 'course']);
    assert.deepEqual(selection.droppedIds, ['headphones']);
  });

  it('零预算：支出全为缺口，占比无法计算', () => {
    const summary = summarizeScenario({ items: [tablet], budgetCents: 0 });
    assert.equal(summary.disposableCents, 0);
    assert.equal(summary.budgetShare, null);
    assert.equal(summary.overspendCents, 150_000);
    assert.equal(formatRatio(summary.budgetShare), '—');
  });

  it('空输入：支出 0、余额等于可动用预算、占比 0', () => {
    const summary = summarizeScenario({ items: [], budgetCents: 300_000 });
    assert.equal(summary.isEmpty, true);
    assert.equal(summary.spendCents, 0);
    assert.equal(summary.balanceCents, 300_000);
    assert.equal(summary.budgetShare, 0);
    assert.equal(summary.budgetShare, 0); // 不是 null，也不是 NaN
  });

  it('非法价格被忽略，不产生 NaN', () => {
    const summary = summarizeScenario({
      items: [{ id: 'bad', name: '坏数据', priceCents: Number.NaN }, tablet],
      budgetCents: 300_000,
    });
    assert.equal(summary.spendCents, 150_000);
    assert.equal(Number.isNaN(summary.balanceCents), false);
  });
});

describe('每次使用成本', () => {
  it('平板 1500 元 / 156 次 → 每次约 9.62 元', () => {
    const cost = computeCostPerUse(150_000, 156);
    assert.equal(cost.perUseCents, 962);
    assert.equal(cost.label, '¥9.62');
  });

  it('零使用次数 → null，不产生 Infinity', () => {
    const cost = computeCostPerUse(150_000, 0);
    assert.equal(cost.perUseCents, null);
    assert.equal(cost.label, '—');
  });

  it('未填写使用次数（null）→ null', () => {
    assert.equal(computeCostPerUse(150_000, null).perUseCents, null);
  });
});

describe('金额解析与占比', () => {
  it('整数、小数、带符号与千分位', () => {
    assert.equal(parseAmountToCents('1500'), 150_000);
    assert.equal(parseAmountToCents('1500.5'), 150_050);
    assert.equal(parseAmountToCents('¥1,500.00'), 150_000);
    assert.equal(parseAmountToCents(19.99), 1_999);
    assert.equal(parseAmountToCents('0'), 0);
  });

  it('空输入与非法输入返回 null', () => {
    assert.equal(parseAmountToCents(''), null);
    assert.equal(parseAmountToCents('   '), null);
    assert.equal(parseAmountToCents('abc'), null);
    assert.equal(parseAmountToCents(null), null);
    assert.equal(parseAmountToCents(Number.NaN), null);
  });

  it('浮点小数不丢精度', () => {
    assert.equal(parseAmountToCents('0.1'), 10);
    assert.equal(parseAmountToCents('0.07'), 7);
    assert.equal(parseAmountToCents(0.29), 29);
  });

  it('使用次数只接受非负整数', () => {
    assert.equal(parseCount('156'), 156);
    assert.equal(parseCount(''), null);
    assert.equal(parseCount('1.5'), null);
    assert.equal(parseCount('-3'), null);
  });

  it('零分母占比返回 null', () => {
    assert.equal(safeRatio(100, 0), null);
    assert.equal(safeRatio(0, 0), null);
    assert.equal(formatRatio(null), '—');
  });
});

describe('预算大逃杀', () => {
  it('保留/淘汰可反复切换', () => {
    assert.deepEqual(toggleKeep([], 'tablet'), ['tablet']);
    assert.deepEqual(toggleKeep(['tablet'], 'tablet'), []);
  });

  it('未知 ID 被忽略', () => {
    const selection = buildSelection(items, ['nope', 'tablet'], 300_000);
    assert.deepEqual(selection.keptIds, ['tablet']);
    assert.equal(selection.spendCents, 150_000);
  });

  it('枚举组合按优先级排序，且不超预算', () => {
    const plans = suggestBattlePlans(items, {
      budgetCents: 300_000,
      priorityIds: ['headphones', 'tablet'],
      maxPlans: 3,
    });
    assert.equal(plans.length, 3);
    assert.deepEqual(plans[0].keptIds, ['tablet', 'headphones']);
    assert.equal(plans[0].summary.spendCents, 249_900);
    for (const plan of plans) {
      assert.equal(plan.summary.isOverBudget, false);
    }
  });

  it('零预算时不产出方案', () => {
    assert.deepEqual(suggestBattlePlans(items, { budgetCents: 0 }), []);
  });
});

describe('消费偏好评分', () => {
  it('空作答不出人格，也不给财务评分', () => {
    const result = scorePreference({});
    assert.equal(result.complete, false);
    assert.equal(result.topDimension, null);
    assert.equal(result.archetype, null);
    assert.match(result.disclaimer, /娱乐/);
  });

  it('同构作答结果稳定，且只返回偏好人格', () => {
    const answers: Record<string, string> = {};
    for (const question of PREFERENCE_QUESTIONS) {
      answers[question.id] = question.options[0].id;
    }
    const first = scorePreference(answers);
    const second = scorePreference(answers);
    assert.equal(first.complete, true);
    assert.deepEqual(first.scores, second.scores);
    assert.equal(first.topDimension, 'value');
    assert.ok(first.archetype);
    assert.equal(Object.keys(first).includes('financialScore'), false);
  });
});
