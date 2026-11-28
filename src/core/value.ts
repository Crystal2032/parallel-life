/**
 * 商品本质价值分析（价格透镜 3.0 的确定性内核）。
 *
 * 设计原则：
 * - 只使用用户实际填写的事实（价格、预计次数、重要性、用途、型号、已有替代品、维护成本）。
 * - 信息不足的维度返回 score:null，并说明缺什么，绝不随机给分、不编造竞品价格或参数。
 * - 所有分数都是「规则参考分」，不是 AI 结论；界面必须标注来源。
 */
import type { PersonaTag } from '../shared/types';
import { formatCents, safeCents, safeRatio } from './money';
import { computeCostPerUse } from './scenario';

export type ValueDimensionId =
  | 'practicality'
  | 'costPerformance'
  | 'useValue'
  | 'irreplaceability'
  | 'goalFit'
  | 'holdingCost';

export interface ValueDimensionMeta {
  id: ValueDimensionId;
  label: string;
  short: string;
  color: string;
}

/** 六维固定顺序，雷达图与卡片都按这个顺序渲染。 */
export const VALUE_DIMENSIONS: readonly ValueDimensionMeta[] = [
  { id: 'practicality', label: '实用性', short: '能否解决真实问题', color: '#2b4eff' },
  { id: 'costPerformance', label: '性价比', short: '单次成本是否划算', color: '#00c48c' },
  { id: 'useValue', label: '使用价值', short: '会被真正用多少次', color: '#b7cc00' },
  { id: 'irreplaceability', label: '不可替代性', short: '是否与已有物品重复', color: '#ff6c58' },
  { id: 'goalFit', label: '目标匹配度', short: '与个人目标的关系', color: '#a855f7' },
  { id: 'holdingCost', label: '长期持有成本', short: '维护与耗材负担', color: '#e08a00' },
];

export interface ValueDimensionResult {
  id: ValueDimensionId;
  label: string;
  /** 1..5 的规则参考分；信息不足时为 null（不评分） */
  score: number | null;
  /** 评分依据：为什么是这个分 */
  basis: string[];
  /** 已知事实：来自用户输入 */
  knownFacts: string[];
  /** 不确定因素：哪些信息缺失或未经验证 */
  uncertainties: string[];
  /** 改善决策的建议 */
  advice: string;
}

export interface ItemValueInput {
  name: string;
  priceCents: number;
  expectedUses: number;
  importance: number;
  availableCents: number;
  goalLabel?: string | null;
  persona?: PersonaTag | null;
  purpose?: string | null;
  model?: string | null;
  existingAlternatives?: string | null;
  annualUpkeepCents?: number | null;
  acceptablePerUseCents?: number | null;
  otherItemNames?: readonly string[];
}

export interface TargetUses {
  /** 达到可接受单次成本所需的总使用次数；无法计算时为 null */
  targetUses: number | null;
  /** 还差多少次（target - expectedUses，最低 0）；无法计算时为 null */
  extraUsesNeeded: number | null;
}

export interface ValueReference {
  dimensions: ValueDimensionResult[];
  scoredCount: number;
  perUseCents: number | null;
  acceptablePerUseCents: number | null;
  target: TargetUses;
  budgetShare: number | null;
  balanceAfterCents: number;
  overBudget: boolean;
  /** 消费 DNA 视角，只改措辞不改金额 */
  personaHint: string | null;
}

export interface ValueNarrative {
  /** 商品真正能够解决的问题 */
  realProblem: string;
  /** 可能被高估的价值 */
  overestimatedValue: string;
  /** 重复消费风险 */
  repeatPurchaseRisk: string;
  /** 更合理的购买条件 */
  betterConditions: string[];
  /** 值得考虑的替代方案 */
  alternatives: string[];
  /** 最终消费反思问题 */
  reflectionQuestion: string;
}

const PERSONA_VALUE_HINT: Record<PersonaTag, string> = {
  value_hunter: '你的消费 DNA 偏精算：先看单次成本，再看是否真的会用。',
  experience_seeker: '你的消费 DNA 偏体验：确认这份体验真的会发生，而不是买回一个想象。',
  impulse_spark: '你的消费 DNA 偏心动驱动：给自己 30 秒冷静期，再决定是否拥有。',
  steady_planner: '你的消费 DNA 偏稳健：先确认这笔支出不会挤压你的安全垫。',
  essence_purist: '你的消费 DNA 偏本质主义：只为会被长期使用的那一件付费。',
};

function readText(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function clampScore(value: number): number {
  return Math.min(5, Math.max(1, Math.round(value)));
}

/** 目标文本切成可匹配的关键词：短句取整体，长句额外取二字片段。 */
export function extractGoalTokens(goal: string | null | undefined): string[] {
  const text = readText(goal);
  if (!text) return [];
  const segments = text.split(/[\s,，、;；/|·.。!！?？:：()（）]+/).filter(Boolean);
  const tokens = new Set<string>();
  for (const segment of segments) {
    if (segment.length >= 2 && segment.length <= 3) tokens.add(segment);
    if (segment.length >= 4) {
      for (let index = 0; index + 2 <= segment.length && tokens.size < 16; index += 1) {
        tokens.add(segment.slice(index, index + 2));
      }
      if (segment.length <= 8) tokens.add(segment);
    }
  }
  return [...tokens].slice(0, 16);
}

function countMatches(text: string, tokens: readonly string[]): string[] {
  return tokens.filter((token) => token.length >= 2 && text.includes(token));
}

/**
 * 反算：达到可接受单次成本所需的使用次数。
 * acceptsCents <= 0 或价格非法 → null，不猜测。
 */
export function computeTargetUses(
  priceCents: number,
  acceptablePerUseCents: number | null | undefined,
  expectedUses?: number | null,
): TargetUses {
  const price = Math.max(0, safeCents(priceCents));
  const acceptable =
    acceptablePerUseCents !== null &&
    acceptablePerUseCents !== undefined &&
    Number.isFinite(acceptablePerUseCents) &&
    acceptablePerUseCents > 0
      ? Math.round(acceptablePerUseCents)
      : null;
  if (acceptable === null) return { targetUses: null, extraUsesNeeded: null };

  const targetUses = price === 0 ? 0 : Math.ceil(price / acceptable);
  const expected =
    typeof expectedUses === 'number' && Number.isFinite(expectedUses) && expectedUses > 0
      ? Math.round(expectedUses)
      : 0;
  return {
    targetUses,
    extraUsesNeeded: Math.max(0, targetUses - expected),
  };
}

interface DimensionDraft {
  score: number | null;
  basis: string[];
  knownFacts: string[];
  uncertainties: string[];
  advice: string;
}

function practicalityDimension(input: {
  purpose: string;
  model: string;
  importance: number;
  priceCents: number;
}): DimensionDraft {
  const knownFacts = [`价格 ${formatCents(input.priceCents)}`, `重要性 ${input.importance}/5`];
  if (input.model) knownFacts.push(`型号：${input.model}`);

  if (!input.purpose) {
    return {
      score: null,
      basis: ['未填写商品用途，无法判断它解决的具体问题'],
      knownFacts,
      uncertainties: ['缺少用途描述：不知道它替代什么、在什么场景使用'],
      advice: '补充一句用途（例如「替代通勤路上坏掉的旧耳机」），再查看参考分。',
    };
  }

  let score = 2;
  if (input.importance >= 4) score += 2;
  else if (input.importance === 3) score += 1;
  else if (input.importance <= 1) score -= 1;
  if (input.purpose.length >= 6) score += 1;

  const uncertainties = ['用途由你自己填写，无法验证是否真的每周发生'];
  if (!input.model) uncertainties.push('未填写具体型号，无法判断同型号替代性');

  return {
    score: clampScore(score),
    basis: [
      `你标记的重要性 ${input.importance}/5`,
      `用途描述 ${input.purpose.length} 字`,
      input.importance >= 4 ? '高重要性场景加分' : '重要性一般，未额外加分',
    ],
    knownFacts: [...knownFacts, `用途：${input.purpose}`],
    uncertainties,
    advice:
      input.importance >= 4
        ? '把用途写成一次可验证的具体场景，买后一周核对它是否真的发生了。'
        : '先观察一周：这个用途是否每周都会出现？不出现就先不买。',
  };
}

function costPerformanceDimension(input: {
  perUseCents: number | null;
  acceptablePerUseCents: number | null;
  expectedUses: number;
  target: TargetUses;
  priceCents: number;
}): DimensionDraft {
  if (input.perUseCents === null) {
    return {
      score: null,
      basis: ['缺少有效的预计使用次数，单次成本无法计算'],
      knownFacts: [`价格 ${formatCents(input.priceCents)}`],
      uncertainties: ['预计使用次数为 0 或非法'],
      advice: '先填写你真实会用多少次，再判断性价比。',
    };
  }

  const knownFacts = [
    `价格 ${formatCents(input.priceCents)}`,
    `预计 ${input.expectedUses} 次`,
    `每次约 ${formatCents(input.perUseCents)}`,
  ];

  if (input.acceptablePerUseCents === null) {
    return {
      score: null,
      basis: ['缺少你个人的价格锚点（可接受的单次使用成本）'],
      knownFacts,
      uncertainties: ['没有价格锚点时，无法判断这个单次成本对你是否划算'],
      advice: '填写你能接受的单次使用成本（例如 ¥5），系统会反算需要多少次才达标。',
    };
  }

  const ratio = input.perUseCents / input.acceptablePerUseCents;
  const score = ratio <= 0.5 ? 5 : ratio <= 0.85 ? 4 : ratio <= 1 ? 3 : ratio <= 1.5 ? 2 : 1;

  return {
    score,
    basis: [
      `单次成本 ${formatCents(input.perUseCents)}`,
      `你的可接受单次成本 ${formatCents(input.acceptablePerUseCents)}`,
      `单次成本是目标锚点的 ${Math.round(ratio * 100)}%`,
    ],
    knownFacts,
    uncertainties: [
      '按你自己填写的使用次数计算，次数被高估时性价比会同步变差',
      '未接入市场比价数据，无法判断是否高于同款市场价',
    ],
    advice:
      ratio <= 1
        ? `当前单次成本已在你的锚点内；仍建议记录实际使用次数。`
        : input.target.targetUses !== null
          ? `至少用满 ${input.target.targetUses} 次，单次成本才会降到 ${formatCents(
              input.acceptablePerUseCents,
            )}；差 ${input.target.extraUsesNeeded ?? 0} 次，先确认能否做到。`
          : '当前单次成本高于你的锚点，建议等降价或提高使用频率。',
  };
}

function useValueDimension(input: {
  expectedUses: number;
  perUseCents: number | null;
  importance: number;
}): DimensionDraft {
  if (input.expectedUses <= 0) {
    return {
      score: null,
      basis: ['预计使用次数缺失'],
      knownFacts: [],
      uncertainties: ['无法判断会被使用多少次'],
      advice: '先估算真实使用频率，再判断使用价值。',
    };
  }

  const score =
    input.expectedUses >= 300
      ? 5
      : input.expectedUses >= 150
        ? 4
        : input.expectedUses >= 60
          ? 3
          : input.expectedUses >= 20
            ? 2
            : 1;

  return {
    score,
    basis: [
      `预计使用 ${input.expectedUses} 次`,
      score >= 4 ? '属于高频使用区间（≥150 次）' : score === 3 ? '属于中频使用区间（60–149 次）' : '属于低频使用区间（<60 次）',
      input.perUseCents !== null ? `对应单次成本 ${formatCents(input.perUseCents)}` : '单次成本暂时无法计算',
    ],
    knownFacts: [`预计使用 ${input.expectedUses} 次`, `重要性 ${input.importance}/5`],
    uncertainties: ['使用次数是你的估计值，实际可能更低；未考虑闲置与损坏'],
    advice:
      input.expectedUses < 30
        ? '低频商品优先考虑借、租或先用现有物品替代；确认一个月内会用到再买。'
        : '买后第 4 周记录实际使用次数，低于预期就重新评估。',
  };
}

function irreplaceabilityDimension(input: {
  existingAlternatives: string;
  name: string;
}): DimensionDraft {
  if (!input.existingAlternatives) {
    return {
      score: null,
      basis: ['未填写已有替代品，无法判断是否重复消费'],
      knownFacts: [`商品：${input.name}`],
      uncertainties: ['不知道你家里是否已有能完成同样用途的物品'],
      advice: '列出家里已有的同类物品；如果有，先试着用满 7 天再决定。',
    };
  }

  const negative = /^(无|没有|暂无|none|n\/a|na)$/i.test(input.existingAlternatives);
  const score = negative ? 5 : 2;

  return {
    score,
    basis: negative
      ? ['你确认目前没有能替代它的物品']
      : [`你已填写替代品：${input.existingAlternatives}`, '存在功能重叠，不可替代性偏低'],
    knownFacts: [`已有替代品：${input.existingAlternatives}`],
    uncertainties: ['替代品能否完全覆盖用途，需要你实际对比一次'],
    advice: negative
      ? '确认替代品确实缺失后，再检查是否可以用租借或二手过渡。'
      : '先用已有替代品完成一次同样的任务；如果体验差距不大，就不必重复购买。',
  };
}

function goalFitDimension(input: {
  goalLabel: string;
  purpose: string;
  name: string;
  importance: number;
  expectedUses: number;
}): DimensionDraft {
  if (!input.goalLabel) {
    return {
      score: null,
      basis: ['未填写个人目标，无法评估目标匹配度'],
      knownFacts: [],
      uncertainties: ['不知道这笔支出服务于什么目标'],
      advice: '在主页面填写一个具体目标（例如「今年存下 1 万元」），再查看匹配度。',
    };
  }

  const tokens = extractGoalTokens(input.goalLabel);
  const text = `${input.name} ${input.purpose}`;
  const matched = countMatches(text, tokens);

  let score = 2;
  if (matched.length > 0) score = 3;
  if (matched.length > 0 && input.importance >= 4) score = 4;
  if (matched.length > 0 && input.importance === 5 && input.expectedUses >= 60) score = 5;

  return {
    score,
    basis: [
      `你的目标：${input.goalLabel}`,
      matched.length > 0
        ? `名称/用途包含目标关键词：${matched.slice(0, 4).join('、')}`
        : '名称/用途未直接包含目标关键词，按弱相关处理',
      `重要性 ${input.importance}/5，预计使用 ${input.expectedUses} 次`,
    ],
    knownFacts: [`目标：${input.goalLabel}`],
    uncertainties: ['关键词匹配只是文本参考，是否真正推进目标需要你判断'],
    advice:
      matched.length > 0
        ? '确认它是直接推进目标，还是只是让你感觉更接近目标；只保留直接相关的支出。'
        : '如果它只是间接相关，优先把钱留给能直接推进目标的项目。',
  };
}

function holdingCostDimension(input: {
  annualUpkeepCents: number | null;
  priceCents: number;
  model: string;
}): DimensionDraft {
  if (input.annualUpkeepCents === null) {
    return {
      score: null,
      basis: ['未填写每年的维护/耗材/配件预算'],
      knownFacts: [`价格 ${formatCents(input.priceCents)}`],
      uncertainties: ['长期持有成本（保养、耗材、配件、维修）未知'],
      advice: '填写预计每年维护/耗材支出后，可评估它会不会变成持续负担。',
    };
  }

  const ratio = input.priceCents > 0 ? input.annualUpkeepCents / input.priceCents : null;
  const score =
    ratio === null
      ? 5
      : ratio <= 0.05
        ? 5
        : ratio <= 0.15
          ? 4
          : ratio <= 0.3
            ? 3
            : ratio <= 0.6
              ? 2
              : 1;

  return {
    score,
    basis: [
      `预计每年维护/耗材 ${formatCents(input.annualUpkeepCents)}`,
      ratio === null ? '售价为 0，按最低负担处理' : `约占售价的 ${Math.round(ratio * 100)}%`,
    ],
    knownFacts: [`价格 ${formatCents(input.priceCents)}`, `年维护 ${formatCents(input.annualUpkeepCents)}`],
    uncertainties: ['维护成本是你的估计，未包含意外维修与时间成本'],
    advice:
      score >= 4
        ? '长期负担较低；仍建议把耗材写进年度预算。'
        : '把维护成本摊进单次成本再比较；如果负担高，优先考虑低维护方案。',
  };
}

/** 六维规则参考分：确定性、可复现，不使用任何随机数。 */
export function analyzeValue(input: ItemValueInput): ValueReference {
  const priceCents = Math.max(0, safeCents(input.priceCents));
  const availableCents = Math.max(0, safeCents(input.availableCents));
  const expectedUses =
    Number.isFinite(input.expectedUses) && input.expectedUses > 0 ? Math.round(input.expectedUses) : 0;
  const importance = Math.min(5, Math.max(1, Math.round(input.importance || 1)));
  const purpose = readText(input.purpose);
  const model = readText(input.model);
  const existingAlternatives = readText(input.existingAlternatives);
  const goalLabel = readText(input.goalLabel);
  const perUseCents = computeCostPerUse(priceCents, expectedUses || null).perUseCents;
  const acceptablePerUseCents =
    input.acceptablePerUseCents !== null &&
    input.acceptablePerUseCents !== undefined &&
    Number.isFinite(input.acceptablePerUseCents) &&
    input.acceptablePerUseCents > 0
      ? Math.round(input.acceptablePerUseCents)
      : null;
  const target = computeTargetUses(priceCents, acceptablePerUseCents, expectedUses);
  const annualUpkeepCents =
    input.annualUpkeepCents !== null &&
    input.annualUpkeepCents !== undefined &&
    Number.isFinite(input.annualUpkeepCents) &&
    input.annualUpkeepCents >= 0
      ? Math.round(input.annualUpkeepCents)
      : null;

  const drafts: Record<ValueDimensionId, DimensionDraft> = {
    practicality: practicalityDimension({ purpose, model, importance, priceCents }),
    costPerformance: costPerformanceDimension({
      perUseCents,
      acceptablePerUseCents,
      expectedUses,
      target,
      priceCents,
    }),
    useValue: useValueDimension({ expectedUses, perUseCents, importance }),
    irreplaceability: irreplaceabilityDimension({ existingAlternatives, name: input.name }),
    goalFit: goalFitDimension({
      goalLabel,
      purpose,
      name: input.name,
      importance,
      expectedUses,
    }),
    holdingCost: holdingCostDimension({ annualUpkeepCents, priceCents, model }),
  };

  const dimensions = VALUE_DIMENSIONS.map((meta) => ({
    id: meta.id,
    label: meta.label,
    ...drafts[meta.id],
  }));

  return {
    dimensions,
    scoredCount: dimensions.filter((dimension) => dimension.score !== null).length,
    perUseCents,
    acceptablePerUseCents,
    target,
    budgetShare: safeRatio(priceCents, availableCents),
    balanceAfterCents: availableCents - priceCents,
    overBudget: priceCents > availableCents,
    personaHint: input.persona ? PERSONA_VALUE_HINT[input.persona] : null,
  };
}

function topDimension(reference: ValueReference): ValueDimensionResult | null {
  const scored = reference.dimensions.filter(
    (dimension): dimension is ValueDimensionResult & { score: number } => dimension.score !== null,
  );
  if (scored.length === 0) return null;
  return scored.reduce((best, current) => (current.score > best.score ? current : best));
}

/**
 * 基础模式（未进行 AI 分析）下的确定性说明。
 * 所有文案只引用输入事实与规则分，不冒充 AI 判断。
 */
export function buildValueNarrative(input: ItemValueInput, reference: ValueReference): ValueNarrative {
  const purpose = readText(input.purpose);
  const goal = readText(input.goalLabel);
  const existing = readText(input.existingAlternatives);
  const expectedUses =
    Number.isFinite(input.expectedUses) && input.expectedUses > 0 ? Math.round(input.expectedUses) : 0;
  const priceCents = Math.max(0, safeCents(input.priceCents));
  const availableCents = Math.max(0, safeCents(input.availableCents));
  const best = topDimension(reference);
  const perUseCents = reference.perUseCents;

  const realProblem = purpose
    ? `按你填写的信息，它要解决的是「${purpose}」。`
    : '尚未填写用途，暂时无法确认它真正解决的问题；目前只能看到价格与使用次数。';

  const overestimatedValue = best
    ? `规则参考分最高的是「${best.label}」（${best.score}/5）；如果使用次数或用途被高估，这项价值会同步缩水。`
    : '六个维度都缺少足够信息，暂时无法判断哪一项价值可能被高估。';

  const repeatPurchaseRisk = existing
    ? /^(无|没有|暂无|none|n\/a|na)$/i.test(existing)
      ? '你填写了「没有已有替代品」，但建议再检查一次家里是否已有同类物品。'
      : `你已填写已有替代品「${existing}」，存在重复消费风险。`
    : '未填写已有替代品，无法判断是否存在重复消费。';

  const betterConditions: string[] = [];
  if (reference.overBudget) {
    betterConditions.push(
      `把价格降到可动用预算 ${formatCents(availableCents)} 以内，或先淘汰清单里的其他商品。`,
    );
  }
  if (
    reference.acceptablePerUseCents !== null &&
    perUseCents !== null &&
    perUseCents > reference.acceptablePerUseCents &&
    reference.target.targetUses !== null
  ) {
    betterConditions.push(
      `把使用次数提高到至少 ${reference.target.targetUses} 次，单次成本才会降到 ${formatCents(
        reference.acceptablePerUseCents,
      )}（当前还差 ${reference.target.extraUsesNeeded ?? 0} 次）。`,
    );
  }
  if (expectedUses > 0 && expectedUses < 30) {
    betterConditions.push('先用现有物品、租借或二手完成一次真实使用，再决定是否购买。');
  }
  if (goal) {
    betterConditions.push(`确认它是否直接推进「${goal}」；如果只是间接相关，优先保住预算。`);
  }
  if (betterConditions.length === 0) {
    betterConditions.push('给自己 7 天冷静期，再回来看是否仍然需要它。');
  }

  const alternatives: string[] = [];
  if (input.otherItemNames && input.otherItemNames.length > 0) {
    alternatives.push(`清单里的其他商品：${input.otherItemNames.slice(0, 5).join('、')}`);
  }
  if (existing) alternatives.push(`你填写的已有替代品：${existing}`);
  if (alternatives.length === 0) alternatives.push('尚未填写替代方案；补充已有物品后再比较。');

  const reflectionQuestion =
    best?.id === 'costPerformance' && perUseCents !== null
      ? `如果只用到 ${expectedUses || '预计'} 次，你愿意为每次使用付 ${formatCents(perUseCents)} 吗？`
      : best?.id === 'irreplaceability'
        ? '家里已有的替代品，为什么不能继续用？'
        : goal
          ? `这件商品是在推进「${goal}」，还是只是让你感觉接近目标？`
          : '如果一周后再决定，你还会买它吗？';

  return {
    realProblem,
    overestimatedValue,
    repeatPurchaseRisk,
    betterConditions: betterConditions.slice(0, 4),
    alternatives: alternatives.slice(0, 4),
    reflectionQuestion,
  };
}
