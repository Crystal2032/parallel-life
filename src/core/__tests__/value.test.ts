import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { analyzeValue, buildValueNarrative, computeTargetUses, extractGoalTokens } from '../value';

const base = {
  name: '降噪耳机',
  priceCents: 129_900,
  expectedUses: 320,
  importance: 5,
  availableCents: 350_000,
};

describe('反算使用次数', () => {
  it('价格 1299 元、可接受单次 5 元 → 至少 260 次', () => {
    const target = computeTargetUses(129_900, 500, 320);
    assert.equal(target.targetUses, 260);
    assert.equal(target.extraUsesNeeded, 0);
  });

  it('还差多少次按目标减预计计算，最低为 0', () => {
    assert.equal(computeTargetUses(129_900, 500, 100).extraUsesNeeded, 160);
    assert.equal(computeTargetUses(129_900, 500, 999).extraUsesNeeded, 0);
  });

  it('未填写可接受单次成本时不猜测', () => {
    assert.deepEqual(computeTargetUses(129_900, null, 320), {
      targetUses: null,
      extraUsesNeeded: null,
    });
  });
});

describe('六维规则参考分', () => {
  it('信息不足的维度不评分，并说明缺什么', () => {
    const result = analyzeValue(base);
    const byId = Object.fromEntries(result.dimensions.map((dimension) => [dimension.id, dimension]));

    assert.equal(byId.practicality.score, null);
    assert.match(byId.practicality.advice, /用途/);
    assert.equal(byId.costPerformance.score, null);
    assert.match(byId.costPerformance.uncertainties[0], /锚点|可接受/);
    assert.equal(byId.irreplaceability.score, null);
    assert.equal(byId.goalFit.score, null);
    assert.equal(byId.holdingCost.score, null);
    assert.equal(byId.useValue.score, 5);
    assert.equal(result.scoredCount, 1);
    assert.equal(result.perUseCents, 406);
  });

  it('填写用途/锚点/替代品/维护成本后给出有依据的分数', () => {
    const result = analyzeValue({
      ...base,
      purpose: '替代通勤路上坏掉的旧耳机，每天使用',
      existingAlternatives: '已有一副旧有线耳机',
      annualUpkeepCents: 10_000,
      acceptablePerUseCents: 500,
      goalLabel: '换一台轻一点的电脑',
      persona: 'value_hunter',
    });
    const byId = Object.fromEntries(result.dimensions.map((dimension) => [dimension.id, dimension]));

    assert.equal(byId.practicality.score, 5);
    assert.equal(byId.costPerformance.score, 4);
    assert.equal(byId.useValue.score, 5);
    assert.equal(byId.irreplaceability.score, 2);
    assert.equal(byId.goalFit.score, 2);
    assert.equal(byId.holdingCost.score, 4);
    assert.equal(result.scoredCount, 6);
    assert.match(result.personaHint ?? '', /单次成本/);
    assert.ok(byId.costPerformance.basis.length >= 2);
    assert.ok(byId.holdingCost.basis.some((line) => line.includes('售价')));
  });

  it('目标关键词命中时目标匹配度提高（只做文本匹配，不推断）', () => {
    const result = analyzeValue({
      ...base,
      name: '轻薄电脑',
      purpose: '换电脑后在家办公',
      goalLabel: '换一台轻一点的电脑',
    });
    const goalFit = result.dimensions.find((dimension) => dimension.id === 'goalFit');
    assert.equal(goalFit?.score, 5);
    assert.ok(goalFit?.basis.some((line) => line.includes('关键词')));
  });

  it('相同输入结果完全一致（无随机分）', () => {
    const input = {
      ...base,
      purpose: '每天通勤使用',
      acceptablePerUseCents: 400,
      goalLabel: '提升工作效率',
    };
    assert.deepEqual(analyzeValue(input), analyzeValue(input));
  });
});

describe('基础模式说明（未进行 AI 分析）', () => {
  it('只引用输入事实，并给出反思问题与购买条件', () => {
    const input = {
      ...base,
      purpose: '替代旧耳机',
      acceptablePerUseCents: 300,
      expectedUses: 100,
      goalLabel: '提升工作效率',
      otherItemNames: ['机械键盘'],
    };
    const reference = analyzeValue(input);
    const narrative = buildValueNarrative(input, reference);

    assert.match(narrative.realProblem, /替代旧耳机/);
    assert.match(narrative.overestimatedValue, /规则参考分/);
    assert.match(narrative.repeatPurchaseRisk, /未填写已有替代品/);
    assert.ok(narrative.betterConditions.some((line) => line.includes('至少')));
    assert.ok(narrative.alternatives.some((line) => line.includes('机械键盘')));
    assert.ok(narrative.reflectionQuestion.length > 0);
  });

  it('目标关键词提取支持长句二字片段', () => {
    const tokens = extractGoalTokens('今年存下 1 万元去日本旅行');
    assert.ok(tokens.includes('旅行'));
    assert.ok(tokens.length <= 16);
  });
});
