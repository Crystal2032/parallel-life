/**
 * 消费偏好测试：纯规则评分，产出娱乐性消费偏好人格。
 * 明确不做财务健康评分、不做风险评级，也不输出任何投资建议。
 */

export type PreferenceDimension = 'value' | 'experience' | 'novelty' | 'steady';

export const PREFERENCE_DIMENSION_LABEL: Record<PreferenceDimension, string> = {
  value: '精算性价比',
  experience: '体验优先',
  novelty: '新鲜探索',
  steady: '稳妥规划',
};

export interface PreferenceOption {
  id: string;
  label: string;
  scores: Partial<Record<PreferenceDimension, number>>;
}

export interface PreferenceQuestion {
  id: string;
  prompt: string;
  options: PreferenceOption[];
}

/** 5 题，每题选项权重固定，保证同样的作答永远得到同样的结果。 */
export const PREFERENCE_QUESTIONS: PreferenceQuestion[] = [
  {
    id: 'q1',
    prompt: '发工资后第一件事？',
    options: [
      { id: 'q1a', label: '先存一笔，再想怎么花', scores: { value: 2, steady: 2 } },
      { id: 'q1b', label: '约人吃顿好的', scores: { experience: 3 } },
      { id: 'q1c', label: '刷到啥新奇就试试', scores: { novelty: 3 } },
    ],
  },
  {
    id: 'q2',
    prompt: '看中一件 1500 元的东西，你会？',
    options: [
      { id: 'q2a', label: '比价三平台，等最低价', scores: { value: 3 } },
      { id: 'q2b', label: '想想它能带来什么体验', scores: { experience: 2, novelty: 1 } },
      { id: 'q2c', label: '先加购物车冷静三天', scores: { steady: 3 } },
    ],
  },
  {
    id: 'q3',
    prompt: '预算只剩最后 300 元，你更愿意？',
    options: [
      { id: 'q3a', label: '买一件用了很久的日用品', scores: { steady: 2, value: 1 } },
      { id: 'q3b', label: '买张票去看一场演出', scores: { experience: 3 } },
      { id: 'q3c', label: '试试没吃过的小众零食', scores: { novelty: 3 } },
    ],
  },
  {
    id: 'q4',
    prompt: '朋友推荐一个你没听过的品牌，你会？',
    options: [
      { id: 'q4a', label: '先查评测和差评', scores: { value: 2, steady: 1 } },
      { id: 'q4b', label: '直接下单体验一下', scores: { novelty: 2, experience: 1 } },
      { id: 'q4c', label: '等别人用一阵再说', scores: { steady: 3 } },
    ],
  },
  {
    id: 'q5',
    prompt: '你更认同哪句话？',
    options: [
      { id: 'q5a', label: '同样的钱，要买到更多', scores: { value: 3 } },
      { id: 'q5b', label: '钱要花在记得住的时刻', scores: { experience: 3 } },
      { id: 'q5c', label: '没试过的都值得试一次', scores: { novelty: 3 } },
    ],
  },
];

export interface PreferenceArchetype {
  id: PreferenceDimension;
  name: string;
  tagline: string;
  highlights: string[];
  accent: string;
}

export const PREFERENCE_ARCHETYPES: Record<PreferenceDimension, PreferenceArchetype> = {
  value: {
    id: 'value',
    name: '性价比猎手',
    tagline: '每一分钱都要花得明明白白',
    highlights: ['擅长比价与拆解单价', '对"值不值"极其敏感', '容易在凑单上多花一点'],
    accent: '#22d3ee',
  },
  experience: {
    id: 'experience',
    name: '体验收藏家',
    tagline: '买的是记忆，不是物件',
    highlights: ['愿意为当下的感受付费', '重视使用时的情绪价值', '可能低估长期持有成本'],
    accent: '#f472b6',
  },
  novelty: {
    id: 'novelty',
    name: '新鲜感探险家',
    tagline: '下一个没试过的才最有趣',
    highlights: ['对新品类好奇心旺盛', '决策速度快、行动力强', '容易同时开很多新坑'],
    accent: '#a3e635',
  },
  steady: {
    id: 'steady',
    name: '稳妥规划师',
    tagline: '先想清楚，再慢慢拥有',
    highlights: ['习惯冷静期后再下单', '偏好成熟可靠的选择', '可能错过限时的好价'],
    accent: '#818cf8',
  },
};

export const PREFERENCE_DISCLAIMER =
  '结果仅用于娱乐与偏好探索，不构成财务健康评估、风险评级或投资建议。';

/** 平票时的固定优先级，保证结果可复现。 */
const DIMENSION_ORDER: PreferenceDimension[] = ['value', 'experience', 'novelty', 'steady'];

export interface PreferenceResult {
  answeredCount: number;
  totalQuestions: number;
  complete: boolean;
  scores: Record<PreferenceDimension, number>;
  topDimension: PreferenceDimension | null;
  runnerUpDimension: PreferenceDimension | null;
  archetype: PreferenceArchetype | null;
  disclaimer: string;
}

/**
 * 根据作答（questionId → optionId）计算偏好人格。
 * 空作答 / 全部无效作答：topDimension 与 archetype 为 null，UI 提示先完成测试。
 */
export function scorePreference(answers: Readonly<Record<string, string>>): PreferenceResult {
  const scores: Record<PreferenceDimension, number> = { value: 0, experience: 0, novelty: 0, steady: 0 };
  let answeredCount = 0;

  for (const question of PREFERENCE_QUESTIONS) {
    const answerId = answers[question.id];
    if (!answerId) continue;
    const option = question.options.find((candidate) => candidate.id === answerId);
    if (!option) continue;

    answeredCount += 1;
    for (const dimension of DIMENSION_ORDER) {
      scores[dimension] += option.scores[dimension] ?? 0;
    }
  }

  const ranked = [...DIMENSION_ORDER].sort((a, b) => {
    if (scores[b] !== scores[a]) return scores[b] - scores[a];
    return DIMENSION_ORDER.indexOf(a) - DIMENSION_ORDER.indexOf(b);
  });

  const topDimension = answeredCount > 0 ? ranked[0] : null;
  const runnerUpDimension = answeredCount > 1 ? ranked[1] : null;

  return {
    answeredCount,
    totalQuestions: PREFERENCE_QUESTIONS.length,
    complete: answeredCount === PREFERENCE_QUESTIONS.length,
    scores,
    topDimension,
    runnerUpDimension,
    archetype: topDimension ? PREFERENCE_ARCHETYPES[topDimension] : null,
    disclaimer: PREFERENCE_DISCLAIMER,
  };
}
