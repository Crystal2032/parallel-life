import type { PersonaTag } from './types';

export interface PersonaOption {
  id: string;
  label: string;
  hint: string;
  scores: Partial<Record<PersonaTag, number>>;
}

export interface PersonaQuestion {
  id: string;
  caption: string;
  prompt: string;
  options: PersonaOption[];
}

export const PERSONA_QUESTIONS: PersonaQuestion[] = [
  {
    id: 'q1',
    caption: '第一反应',
    prompt: '看到一件心动的东西，你最先想到什么？',
    options: [
      {
        id: 'q1a',
        label: '先算单价和使用次数',
        hint: '值不值，得用数字说话',
        scores: { value_hunter: 2, steady_planner: 1 },
      },
      {
        id: 'q1b',
        label: '喜欢就先拥有',
        hint: '错过了会一直惦记',
        scores: { impulse_spark: 2, experience_seeker: 1 },
      },
    ],
  },
  {
    id: 'q2',
    caption: '发薪日',
    prompt: '工资到账那天，你通常先做什么？',
    options: [
      {
        id: 'q2a',
        label: '先划走储蓄和预留',
        hint: '剩下的才是能花的',
        scores: { steady_planner: 2, value_hunter: 1 },
      },
      {
        id: 'q2b',
        label: '犒劳一下自己',
        hint: '辛苦一个月，值得',
        scores: { experience_seeker: 2, impulse_spark: 1 },
      },
    ],
  },
  {
    id: 'q3',
    caption: '同样预算',
    prompt: '同样一笔钱，你更愿意怎么花？',
    options: [
      {
        id: 'q3a',
        label: '买一件用很久的好东西',
        hint: '少而精，天天都在用',
        scores: { essence_purist: 2, value_hunter: 1 },
      },
      {
        id: 'q3b',
        label: '换很多次新鲜体验',
        hint: '快乐要有变化',
        scores: { experience_seeker: 2, impulse_spark: 1 },
      },
    ],
  },
  {
    id: 'q4',
    caption: '买完之后',
    prompt: '买完一件大件，你通常会？',
    options: [
      {
        id: 'q4a',
        label: '记账复盘，看看值不值',
        hint: '下次能买得更准',
        scores: { steady_planner: 2, essence_purist: 1 },
      },
      {
        id: 'q4b',
        label: '享受当下，不太回头看',
        hint: '买了就好好用',
        scores: { impulse_spark: 1, experience_seeker: 2 },
      },
    ],
  },
];

export interface PersonaProfile {
  tag: PersonaTag;
  label: string;
  emoji: string;
  headline: string;
  moneyLens: string;
}

export const PERSONA_PROFILES: Record<PersonaTag, PersonaProfile> = {
  value_hunter: {
    tag: 'value_hunter',
    label: '比价猎手',
    emoji: '🧮',
    headline: '你不是抠，你是在给每一分钱安排工作。',
    moneyLens: '单价 × 使用次数，才是你眼里的真实价格。',
  },
  experience_seeker: {
    tag: 'experience_seeker',
    label: '体验派',
    emoji: '🎢',
    headline: '你买的是感受，不只是物件本身。',
    moneyLens: '为体验付费没问题，只要它真的会发生。',
  },
  impulse_spark: {
    tag: 'impulse_spark',
    label: '心动即买',
    emoji: '⚡',
    headline: '先心动，后思考——这让你快乐，也偶尔超支。',
    moneyLens: '给心动 30 秒，再决定要不要拥有。',
  },
  steady_planner: {
    tag: 'steady_planner',
    label: '稳健规划',
    emoji: '🧱',
    headline: '先划出安全垫，再谈想要。',
    moneyLens: '预留让你自由，不是让你克制。',
  },
  essence_purist: {
    tag: 'essence_purist',
    label: '本质主义',
    emoji: '🕯️',
    headline: '少而好，胜过多而热闹。',
    moneyLens: '你只为一件东西真正被使用的时间买单。',
  },
};

const TIE_BREAK_ORDER: PersonaTag[] = [
  'value_hunter',
  'steady_planner',
  'essence_purist',
  'experience_seeker',
  'impulse_spark',
];

/** 4 题得分最高者；测试结果只用于表达 */
export function scorePersona(answers: Array<string | null>): PersonaTag {
  const scores: Record<PersonaTag, number> = {
    value_hunter: 0,
    experience_seeker: 0,
    impulse_spark: 0,
    steady_planner: 0,
    essence_purist: 0,
  };

  answers.forEach((answerId, index) => {
    if (!answerId) return;
    const option = PERSONA_QUESTIONS[index]?.options.find((o) => o.id === answerId);
    if (!option) return;
    (Object.keys(option.scores) as PersonaTag[]).forEach((tag) => {
      scores[tag] += option.scores[tag] ?? 0;
    });
  });

  return TIE_BREAK_ORDER.reduce(
    (best, tag) => (scores[tag] > scores[best] ? tag : best),
    TIE_BREAK_ORDER[0],
  );
}

export function getPersonaProfile(tag: PersonaTag | null): PersonaProfile | null {
  return tag ? PERSONA_PROFILES[tag] : null;
}

export function personaLabel(tag: PersonaTag | null): string {
  return tag ? PERSONA_PROFILES[tag].label : '未测试';
}

/** 情景文案微调：只改表达，不改计算 */
export function personaNudge(tag: PersonaTag | null, kind: 'buy' | 'defer' | 'combo'): string {
  if (kind === 'buy') {
    if (tag === 'value_hunter') return '先看看每次使用成本，再决定要不要结账。';
    if (tag === 'impulse_spark') return '心动是真的，但先让数字替你看一眼。';
    if (tag === 'essence_purist') return '只买会被长期使用的那一件。';
    if (tag === 'experience_seeker') return '先确认它带来的体验，真的会发生。';
    if (tag === 'steady_planner') return '这笔支出会不会挤占你的安全垫？';
    return '把「想要」换算成三个具体数字。';
  }
  if (kind === 'defer') {
    if (tag === 'steady_planner') return '暂缓不是放弃，是把安全感先放进兜里。';
    if (tag === 'impulse_spark') return '30 天冷静期，专门用来接住你的心动。';
    if (tag === 'value_hunter') return '多一次比较，往往能省下真金白银。';
    if (tag === 'experience_seeker') return '体验不会跑掉，但预算会。';
    if (tag === 'essence_purist') return '真正重要的东西，等 30 天也不会消失。';
    return '不买也是一种选择，而且它不花一分钱。';
  }
  if (tag === 'essence_purist') return '组合不是凑数，是让预算只流向真正重要的事。';
  if (tag === 'value_hunter') return '同样的钱，换一种分配方式。';
  if (tag === 'impulse_spark') return '用组合给心动降一点温，快乐不减。';
  if (tag === 'steady_planner') return '组合内的每一件，都该通过你的预算线。';
  if (tag === 'experience_seeker') return '用同样的钱，换更多使用场景。';
  return '换一组商品，看看预算的另一种可能。';
}
