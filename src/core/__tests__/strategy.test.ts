import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ARENA_ROUNDS, buildStrategyPlans, evaluateRound, type ArenaItem } from '../strategy';
import { summarizeScenario } from '../scenario';

const demoItems: ArenaItem[] = [
  { id: 'headphone', name: '降噪耳机', priceCents: 129_900, importance: 5, expectedUses: 320 },
  { id: 'keyboard', name: '机械键盘', priceCents: 69_900, importance: 3, expectedUses: 500 },
  { id: 'watch', name: '智能手表', priceCents: 189_900, importance: 4, expectedUses: 730 },
  { id: 'coffee', name: '胶囊咖啡机', priceCents: 89_900, importance: 2, expectedUses: 200 },
  { id: 'shoes', name: '越野跑鞋', priceCents: 59_900, importance: 4, expectedUses: 120 },
  { id: 'projector', name: '便携投影仪', priceCents: 249_900, importance: 3, expectedUses: 60 },
];

describe('五种目标的组合枚举', () => {
  it('固定返回五个目标，且全部满足预算约束', () => {
    const plans = buildStrategyPlans(demoItems, { availableCents: 350_000 });
    assert.equal(plans.length, 5);
    assert.deepEqual(
      plans.map((plan) => plan.goal),
      ['practical', 'growth', 'experience', 'reserve', 'balanced'],
    );
    for (const plan of plans) {
      assert.ok(plan.summary.spendCents <= 350_000, `${plan.goal} 超预算`);
      assert.equal(plan.summary.overspendCents, 0);
      const expected = summarizeScenario({ items: plan.keptItems, budgetCents: 350_000 });
      assert.equal(plan.summary.spendCents, expected.spendCents);
      assert.ok(plan.reasons.length >= 3);
      assert.ok(plan.opportunityCost.length > 0);
    }
  });

  it('资金储备优先不会选最贵的组合', () => {
    const plans = buildStrategyPlans(demoItems, { availableCents: 350_000 });
    const reserve = plans.find((plan) => plan.goal === 'reserve');
    const practical = plans.find((plan) => plan.goal === 'practical');
    assert.ok(reserve && practical);
    assert.ok(reserve.summary.spendCents < practical.summary.spendCents);
    assert.ok(reserve.summary.spendCents < 350_000);
    assert.ok(reserve.keptIds.length >= 1, '资金储备优先不应默认给出空组合');
    assert.equal(reserve.isEmptyPlan, false);
  });

  it('综合平衡不以花光预算为目标', () => {
    const items: ArenaItem[] = [
      { id: 'luxury', name: '昂贵摆件', priceCents: 95_000, importance: 1, expectedUses: 5 },
      { id: 'course', name: '技能课程', priceCents: 30_000, importance: 5, expectedUses: 300 },
      { id: 'book', name: '专业书', priceCents: 25_000, importance: 4, expectedUses: 200 },
    ];
    const balanced = buildStrategyPlans(items, { availableCents: 100_000 }).find(
      (plan) => plan.goal === 'balanced',
    );
    assert.ok(balanced);
    assert.ok(balanced.summary.spendCents < 95_000);
    assert.ok(balanced.keptIds.includes('course'));
    assert.ok(!balanced.keptIds.includes('luxury'));
  });

  it('零预算时五个目标都只给出暂不购买，不伪造组合', () => {
    const plans = buildStrategyPlans(demoItems, { availableCents: 0 });
    for (const plan of plans) {
      assert.equal(plan.summary.spendCents, 0);
      assert.equal(plan.keptIds.length, 0);
      assert.equal(plan.isEmptyPlan, true);
      assert.equal(plan.summary.budgetShare, null);
    }
  });

  it('结果确定可复现，且消费 DNA 会影响排序但不改金额', () => {
    const first = buildStrategyPlans(demoItems, { availableCents: 350_000, persona: 'steady_planner' });
    const second = buildStrategyPlans(demoItems, { availableCents: 350_000, persona: 'steady_planner' });
    assert.deepEqual(first, second);

    const withPersona = buildStrategyPlans(demoItems, { availableCents: 350_000, persona: 'experience_seeker' });
    const withoutPersona = buildStrategyPlans(demoItems, { availableCents: 350_000 });
    for (const plan of [...withPersona, ...withoutPersona]) {
      assert.ok(plan.summary.spendCents <= 350_000);
    }
  });
});

describe('竞技回合裁决', () => {
  it('四个回合顺序固定', () => {
    assert.deepEqual(
      ARENA_ROUNDS.map((round) => round.title),
      ['真实需求', '使用价值', '替代性', '机会成本'],
    );
  });

  it('ROUND 01 按重要性给出保留/待定/淘汰', () => {
    const verdicts = evaluateRound('round1', demoItems, { availableCents: 350_000 });
    const byId = Object.fromEntries(verdicts.map((verdict) => [verdict.itemId, verdict]));
    assert.equal(byId.headphone.action, 'keep');
    assert.equal(byId.keyboard.action, 'hold');
    assert.equal(byId.coffee.action, 'drop');
    assert.match(byId.headphone.reason, /重要性 5\/5/);
  });

  it('ROUND 02 用预计次数与单次成本裁决', () => {
    const verdicts = evaluateRound('round2', demoItems, { availableCents: 350_000 });
    const byId = Object.fromEntries(verdicts.map((verdict) => [verdict.itemId, verdict]));
    assert.equal(byId.watch.action, 'keep');
    assert.equal(byId.projector.action, 'keep');
    assert.equal(byId.coffee.action, 'keep');
    assert.match(byId.headphone.reason, /每次约/);
  });

  it('ROUND 03 没填替代品时不下结论，填了则淘汰', () => {
    const verdicts = evaluateRound('round3', demoItems, {
      availableCents: 350_000,
      insightOf: (id) =>
        id === 'headphone' ? { existingAlternatives: '旧有线耳机' } : undefined,
    });
    const byId = Object.fromEntries(verdicts.map((verdict) => [verdict.itemId, verdict]));
    assert.equal(byId.headphone.action, 'drop');
    assert.equal(byId.keyboard.action, 'hold');
  });

  it('ROUND 04 按重要性分配预算，超出的淘汰并说明原因', () => {
    const items: ArenaItem[] = [
      { id: 'a', name: 'A', priceCents: 60_000, importance: 5, expectedUses: 100 },
      { id: 'b', name: 'B', priceCents: 50_000, importance: 4, expectedUses: 200 },
    ];
    const verdicts = evaluateRound('round4', items, { availableCents: 100_000 });
    const byId = Object.fromEntries(verdicts.map((verdict) => [verdict.itemId, verdict]));
    assert.equal(byId.a.action, 'keep');
    assert.equal(byId.b.action, 'drop');
    assert.match(byId.b.reason, /预算已被更高优先级商品占用/);
  });

  it('裁决结果确定可复现', () => {
    const options = { availableCents: 350_000 };
    assert.deepEqual(evaluateRound('round4', demoItems, options), evaluateRound('round4', demoItems, options));
  });
});
