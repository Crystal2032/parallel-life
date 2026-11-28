import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { analyzePurchase, buildParallelPaths } from '../analysis';
import { recommendBattlePlan, type BattleItem } from '../battle';
import { estimateTotalUses } from '../usage';

const tablet: BattleItem = { id: 'tablet', name: '平板', priceCents: 150_000 };
const headphones: BattleItem = { id: 'headphones', name: '耳机', priceCents: 99_900 };
const course: BattleItem = { id: 'course', name: '课程', priceCents: 60_000 };
const items = [tablet, headphones, course];

describe('智能组合推荐', () => {
  it('按优先级选取且不超预算，并给出可核对依据', () => {
    const plan = recommendBattlePlan(items, {
      budgetCents: 300_000,
      priorityIds: ['headphones', 'tablet', 'course'],
    });
    assert.ok(plan);
    assert.deepEqual(plan.keptIds, ['tablet', 'headphones']);
    assert.equal(plan.summary.spendCents, 249_900);
    assert.equal(plan.summary.isOverBudget, false);
    assert.deepEqual(plan.droppedItems.map((item) => item.name), ['课程']);
    assert.equal(plan.reasons.length, 3);
    assert.match(plan.reasons[0], /优先级命中 2 件/);
  });

  it('零预算时没有推荐，不伪造方案', () => {
    assert.equal(recommendBattlePlan(items, { budgetCents: 0 }), null);
  });

  it('结果确定可复现（非随机）', () => {
    const first = recommendBattlePlan(items, { budgetCents: 300_000, priorityIds: ['course'] });
    const second = recommendBattlePlan(items, { budgetCents: 300_000, priorityIds: ['course'] });
    assert.deepEqual(first, second);
  });
});

describe('三条平行人生路径', () => {
  it('返回全部保留 / 预算内推荐 / 暂不购买，金额与示例一致', () => {
    const paths = buildParallelPaths({
      items,
      budgetCents: 300_000,
      priorityIds: ['headphones', 'tablet', 'course'],
      context: { preferenceLabel: '体验收藏家', goal: '提升工作效率' },
    });

    assert.deepEqual(
      paths.map((path) => path.id),
      ['keep-all', 'recommended', 'defer'],
    );
    assert.equal(paths[0].summary.spendCents, 309_900);
    assert.equal(paths[0].summary.overspendCents, 9_900);
    assert.equal(paths[1].summary.isOverBudget, false);
    assert.equal(paths[1].summary.balanceCents, 50_100);
    assert.equal(paths[2].summary.spendCents, 0);
    assert.equal(paths[2].summary.balanceCents, 300_000);
    assert.match(paths[0].goalLink, /提升工作效率/);
    assert.ok(paths.every((path) => path.question.length > 0));
  });

  it('未填写目标时明确提示，不编造目标关系', () => {
    const paths = buildParallelPaths({ items: [tablet], budgetCents: 300_000 });
    assert.match(paths[0].goalLink, /尚未填写个人目标/);
  });
});

describe('价格透镜四维分析', () => {
  it('1500 元 / 3000 元预算 / 156 次 → 50%、¥9.62、剩余 1500', () => {
    const analysis = analyzePurchase({
      priceCents: 150_000,
      budgetCents: 300_000,
      uses: 156,
      alternatives: [
        { name: '耳机', priceCents: 99_900 },
        { name: '课程', priceCents: 60_000 },
      ],
    });

    assert.equal(analysis.budgetShare, 0.5);
    assert.equal(analysis.perUse.label, '¥9.62');
    assert.equal(analysis.balanceAfterCents, 150_000);
    assert.equal(analysis.dimensions.length, 4);
    assert.equal(analysis.opportunity?.name, '耳机');
    assert.match(analysis.dimensions[3].note, /同样这笔钱也可选择/);
  });

  it('零预算：占比为 null、缺口为真实金额', () => {
    const analysis = analyzePurchase({ priceCents: 150_000, budgetCents: 0, uses: 0 });
    assert.equal(analysis.budgetShare, null);
    assert.equal(analysis.overspendCents, 150_000);
    assert.equal(analysis.perUse.perUseCents, null);
    assert.equal(analysis.opportunity, null);
  });
});

describe('使用次数估算', () => {
  it('2 年 × 每周 3 次 = 312 次，并展示假设', () => {
    const estimate = estimateTotalUses(2, 3);
    assert.equal(estimate.totalUses, 312);
    assert.match(estimate.assumption ?? '', /312/);
    assert.match(estimate.assumption ?? '', /52 周/);
  });

  it('缺失或零值不推算', () => {
    assert.equal(estimateTotalUses(0, 3).totalUses, null);
    assert.equal(estimateTotalUses(2, 0).totalUses, null);
    assert.equal(estimateTotalUses(null, null).totalUses, null);
    assert.equal(estimateTotalUses('', '').assumption, null);
  });

  it('支持小数年限', () => {
    assert.equal(estimateTotalUses(1.5, 2).totalUses, 156);
  });
});
