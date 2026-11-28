/**
 * 预算大逃杀 3.0 的确定性内核：竞技回合裁决 + 五种目标的组合枚举。
 *
 * - 组合枚举与金额全部在这里完成，AI 只负责解释，不参与选品或改价。
 * - 五种目标各有独立评分函数，不使用「预算使用率最大化」作为默认目标。
 * - 结果确定、可复现；同分时优先花得更少、保留件数更少。
 */
import type { PersonaTag } from '../shared/types';
import { formatCents, formatRatio, safeCents, safeRatio } from './money';
import { summarizeScenario, type ScenarioSummary } from './scenario';
import { extractGoalTokens } from './value';

export const ARENA_MAX_ITEMS = 10;

export type StrategyGoal = 'practical' | 'growth' | 'experience' | 'reserve' | 'balanced';

export interface StrategyMeta {
  id: StrategyGoal;
  label: string;
  tagline: string;
}

/** 固定顺序，界面与接口都依赖它。 */
export const STRATEGY_GOALS: readonly StrategyMeta[] = [
  { id: 'practical', label: '实用价值优先', tagline: '先保住真正会用、且重要的商品' },
  { id: 'growth', label: '个人成长优先', tagline: '把预算投向学习、技能与健康' },
  { id: 'experience', label: '生活体验优先', tagline: '换取更多真实发生的体验' },
  { id: 'reserve', label: '资金储备优先', tagline: '只留必要项，把余量留给未来' },
  { id: 'balanced', label: '综合平衡', tagline: '兼顾重要性、单次成本与预算余量' },
];

export interface ArenaItem {
  id: string;
  name: string;
  priceCents: number;
  importance: number;
  expectedUses: number;
  purpose?: string | null;
  existingAlternatives?: string | null;
}

export interface StrategyPlan {
  goal: StrategyGoal;
  label: string;
  tagline: string;
  keptIds: string[];
  keptItems: ArenaItem[];
  droppedItems: ArenaItem[];
  summary: ScenarioSummary;
  /** 该目标下的规则得分，只用于同目标比较，不是金额 */
  score: number;
  reasons: string[];
  opportunityCost: string;
  isEmptyPlan: boolean;
}

export interface StrategyInput {
  availableCents: number;
  goalLabel?: string | null;
  persona?: PersonaTag | null;
}

export type ArenaRoundId = 'round1' | 'round2' | 'round3' | 'round4';

export interface ArenaRoundMeta {
  id: ArenaRoundId;
  label: string;
  title: string;
  question: string;
}

export const ARENA_ROUNDS: readonly ArenaRoundMeta[] = [
  { id: 'round1', label: 'ROUND 01', title: '真实需求', question: '没有它，你的哪个具体场景会真的受影响？' },
  { id: 'round2', label: 'ROUND 02', title: '使用价值', question: '按预计次数，你愿意为每次使用付这个价吗？' },
  { id: 'round3', label: 'ROUND 03', title: '替代性', question: '家里已有的东西，能不能完成同样的事？' },
  { id: 'round4', label: 'ROUND 04', title: '机会成本', question: '买下它，会挤掉哪件更重要的事？' },
];

export interface RoundVerdict {
  itemId: string;
  action: 'keep' | 'drop' | 'hold';
  reason: string;
}

const GROWTH_KEYWORDS = [
  '学习',
  '课程',
  '书',
  '阅读',
  '考试',
  '技能',
  '训练',
  '健身',
  '健康',
  '英语',
  '编程',
  '职业',
  '成长',
  '效率',
  '生产力',
  '工具',
];
const EXPERIENCE_KEYWORDS = [
  '旅行',
  '旅游',
  '演出',
  '门票',
  '体验',
  '游戏',
  '聚会',
  '摄影',
  '音乐',
  '电影',
  '运动',
  '露营',
  '咖啡',
  '美食',
  '兴趣',
];
const UTILITY_KEYWORDS = ['日用', '通勤', '工作', '办公', '家务', '替换', '维修', '刚需', '消耗', '收纳', '睡眠'];

const PERSONA_STRATEGY_BONUS: Record<PersonaTag, Partial<Record<StrategyGoal, number>>> = {
  value_hunter: { practical: 8, balanced: 6 },
  experience_seeker: { experience: 12, balanced: 2 },
  impulse_spark: { reserve: 10, practical: 4 },
  steady_planner: { reserve: 12, balanced: 4 },
  essence_purist: { practical: 6, growth: 2 },
};

const NEGATIVE_ALTERNATIVE = /^(无|没有|暂无|none|n\/a|na)$/i;

function readText(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeItem(item: ArenaItem): ArenaItem {
  return {
    id: item.id,
    name: item.name,
    priceCents: Math.max(0, safeCents(item.priceCents)),
    importance: Math.min(5, Math.max(1, Math.round(item.importance || 1))),
    expectedUses:
      Number.isFinite(item.expectedUses) && item.expectedUses > 0 ? Math.round(item.expectedUses) : 1,
    purpose: readText(item.purpose) || null,
    existingAlternatives: readText(item.existingAlternatives) || null,
  };
}

function matches(text: string, keywords: readonly string[]): boolean {
  return keywords.some((keyword) => text.includes(keyword));
}

function namesOf(items: readonly ArenaItem[]): string {
  return items.length > 0 ? items.map((item) => item.name).join('、') : '无';
}

interface Candidate {
  items: ArenaItem[];
  summary: ScenarioSummary;
  importanceSum: number;
  usesSum: number;
  perUseCents: number | null;
  spendShare: number;
  growthHits: number;
  experienceHits: number;
  utilityHits: number;
  goalHits: number;
  essentialCount: number;
}

interface ScoredCandidate extends Candidate {
  score: number;
}

function buildCandidate(items: ArenaItem[], availableCents: number, goalTokens: readonly string[]): Candidate {
  const summary = summarizeScenario({ items, budgetCents: availableCents });
  const importanceSum = items.reduce((sum, item) => sum + item.importance, 0);
  const usesSum = items.reduce((sum, item) => sum + item.expectedUses, 0);
  const textOf = (item: ArenaItem) => `${item.name} ${item.purpose ?? ''}`;

  return {
    items,
    summary,
    importanceSum,
    usesSum,
    perUseCents: usesSum > 0 ? Math.round(summary.spendCents / usesSum) : null,
    spendShare: summary.budgetShare ?? 0,
    growthHits: items.filter((item) => matches(textOf(item), GROWTH_KEYWORDS)).length,
    experienceHits: items.filter((item) => matches(textOf(item), EXPERIENCE_KEYWORDS)).length,
    utilityHits: items.filter((item) => matches(textOf(item), UTILITY_KEYWORDS)).length,
    goalHits: items.filter((item) => {
      const text = textOf(item);
      return goalTokens.some((token) => token.length >= 2 && text.includes(token));
    }).length,
    essentialCount: items.filter((item) => item.importance >= 4).length,
  };
}

function scoreCandidate(goal: StrategyGoal, candidate: Candidate, persona: PersonaTag | null): number {
  const empty = candidate.items.length === 0;
  if (empty) {
    // 空组合只在预算内没有任何可买商品时才会胜出；不把「什么都不买」当成默认方案。
    return 0;
  }

  const perUseYuan = candidate.perUseCents === null ? 0 : candidate.perUseCents / 100;
  let base: number;

  switch (goal) {
    case 'practical':
      base =
        candidate.importanceSum * 10 +
        Math.min(candidate.usesSum, 1500) / 15 +
        candidate.utilityHits * 6 -
        Math.min(perUseYuan, 120) * 0.4 -
        candidate.spendShare * 4;
      break;
    case 'growth':
      base =
        candidate.growthHits * 40 +
        candidate.goalHits * 15 +
        candidate.importanceSum * 4 +
        candidate.usesSum / 50 -
        candidate.spendShare * 4;
      break;
    case 'experience':
      base =
        candidate.experienceHits * 40 +
        candidate.importanceSum * 4 +
        candidate.usesSum / 60 -
        Math.min(perUseYuan, 150) * 0.2 -
        candidate.spendShare * 3;
      break;
    case 'reserve':
      base =
        100 -
        candidate.spendShare * 60 +
        candidate.importanceSum * 1.5 +
        candidate.essentialCount * 3;
      break;
    case 'balanced': {
      const coverage = candidate.importanceSum / (5 * candidate.items.length);
      const efficiency = 1 - Math.min(perUseYuan, 120) / 120;
      const headroom = 1 - Math.min(candidate.spendShare, 1);
      const goalPart = Math.min(
        1,
        (candidate.goalHits + candidate.growthHits * 0.5 + candidate.utilityHits * 0.3) /
          candidate.items.length,
      );
      base = coverage * 40 + efficiency * 25 + headroom * 20 + goalPart * 15;
      break;
    }
    default:
      base = 0;
  }

  const bonus = persona ? PERSONA_STRATEGY_BONUS[persona]?.[goal] ?? 0 : 0;
  return Math.round((base + bonus) * 100) / 100;
}

function isBetter(next: ScoredCandidate, current: ScoredCandidate): boolean {
  if (next.score !== current.score) return next.score > current.score;
  if (next.summary.spendCents !== current.summary.spendCents) {
    return next.summary.spendCents < current.summary.spendCents;
  }
  return next.items.length < current.items.length;
}

function goalReason(goal: StrategyGoal, candidate: Candidate, totalAllCents: number): string {
  switch (goal) {
    case 'practical':
      return `重要性合计 ${candidate.importanceSum}，预计总使用 ${candidate.usesSum} 次`;
    case 'growth':
      return `其中 ${candidate.growthHits} 件与学习、技能或健康相关`;
    case 'experience':
      return `其中 ${candidate.experienceHits} 件偏体验型消费`;
    case 'reserve':
      return `比全部买下少花 ${formatCents(Math.max(0, totalAllCents - candidate.summary.spendCents))}，只留必要项`;
    case 'balanced':
    default:
      return `兼顾重要性、单次成本与预算余量（剩余 ${formatCents(candidate.summary.balanceCents)}）`;
  }
}

function buildPlan(
  goal: StrategyGoal,
  candidate: Candidate,
  input: StrategyInput,
  totalAllCents: number,
  allItems: readonly ArenaItem[],
): StrategyPlan {
  const meta = STRATEGY_GOALS.find((entry) => entry.id === goal) ?? STRATEGY_GOALS[0];
  const keptSet = new Set(candidate.items.map((item) => item.id));
  const droppedItems = allItems.filter((item) => !keptSet.has(item.id));
  const isEmptyPlan = candidate.items.length === 0;

  const reasons: string[] = [];
  if (isEmptyPlan) {
    reasons.push('该目标下暂不购买任何商品，预算全部保留');
  } else {
    reasons.push(`保留 ${candidate.items.length} 件：${namesOf(candidate.items)}`);
  }
  reasons.push(
    `总支出 ${formatCents(candidate.summary.spendCents)}，占可动用预算 ${formatRatio(
      safeRatio(candidate.summary.spendCents, candidate.summary.disposableCents),
    )}，剩余 ${formatCents(candidate.summary.balanceCents)}`,
  );
  reasons.push(goalReason(goal, candidate, totalAllCents));
  if (input.goalLabel?.trim()) {
    reasons.push(`已把个人目标「${input.goalLabel.trim()}」纳入排序`);
  }
  if (input.persona) {
    reasons.push('已按消费 DNA 调整该目标的权重，不改变金额');
  }
  if (droppedItems.length > 0) {
    reasons.push(`淘汰 ${droppedItems.length} 件：${namesOf(droppedItems)}`);
  }

  const opportunityCost =
    droppedItems.length > 0
      ? `机会成本：放弃 ${namesOf(droppedItems)}；本次占用 ${formatCents(
          candidate.summary.spendCents,
        )}，剩余 ${formatCents(candidate.summary.balanceCents)} 可留给其他目标。`
      : `没有淘汰商品；机会成本是把 ${formatCents(
          candidate.summary.spendCents,
        )} 全部投入这套组合，剩余 ${formatCents(candidate.summary.balanceCents)}。`;

  return {
    goal,
    label: meta.label,
    tagline: meta.tagline,
    keptIds: candidate.items.map((item) => item.id),
    keptItems: candidate.items,
    droppedItems,
    summary: candidate.summary,
    score: 0,
    reasons,
    opportunityCost,
    isEmptyPlan,
  };
}

/**
 * 为五种目标各生成一个组合。所有组合都满足可动用预算约束。
 * 零预算 / 空清单时返回五个「暂不购买」方案，不伪造商品。
 */
export function buildStrategyPlans(items: readonly ArenaItem[], input: StrategyInput): StrategyPlan[] {
  const availableCents = Math.max(0, safeCents(input.availableCents));
  const normalized = items.slice(0, ARENA_MAX_ITEMS).map(normalizeItem);
  const goalTokens = extractGoalTokens(input.goalLabel);
  const totalAllCents = normalized.reduce((sum, item) => sum + item.priceCents, 0);
  const totalMasks = 1 << normalized.length;

  const candidates: Candidate[] = [];
  for (let mask = 0; mask < totalMasks; mask += 1) {
    const subset = normalized.filter((_, index) => (mask & (1 << index)) !== 0);
    const candidate = buildCandidate(subset, availableCents, goalTokens);
    // 硬约束：非空组合必须落在可动用预算内；空组合只作为「暂不购买」保留。
    if (subset.length > 0 && candidate.summary.isOverBudget) continue;
    candidates.push(candidate);
  }

  return STRATEGY_GOALS.map((meta) => {
    let best: ScoredCandidate | null = null;
    for (const candidate of candidates) {
      const scored: ScoredCandidate = {
        ...candidate,
        score: scoreCandidate(meta.id, candidate, input.persona ?? null),
      };
      if (!best || isBetter(scored, best)) best = scored;
    }
    const plan = buildPlan(meta.id, best as ScoredCandidate, input, totalAllCents, normalized);
    return { ...plan, score: (best as ScoredCandidate).score };
  });
}

/** 单件商品在指定回合的裁决；只引用输入事实。 */
export function evaluateRound(
  roundId: ArenaRoundId,
  items: readonly ArenaItem[],
  options: {
    availableCents: number;
    insightOf?: (itemId: string) => { purpose?: string | null; existingAlternatives?: string | null } | undefined;
  },
): RoundVerdict[] {
  const availableCents = Math.max(0, safeCents(options.availableCents));
  const normalized = items.map((item) => {
    const insight = options.insightOf?.(item.id);
    const purpose = readText(insight?.purpose) || readText(item.purpose);
    const existingAlternatives =
      readText(insight?.existingAlternatives) || readText(item.existingAlternatives);
    return normalizeItem({ ...item, purpose, existingAlternatives });
  });

  if (roundId === 'round4') {
    const verdicts = new Map<string, RoundVerdict>();
    const ordered = [...normalized].sort((a, b) => {
      if (b.importance !== a.importance) return b.importance - a.importance;
      if (b.expectedUses !== a.expectedUses) return b.expectedUses - a.expectedUses;
      if (a.priceCents !== b.priceCents) return a.priceCents - b.priceCents;
      return a.id.localeCompare(b.id);
    });
    let remaining = availableCents;
    for (const item of ordered) {
      if (item.priceCents <= remaining) {
        remaining -= item.priceCents;
        verdicts.set(item.id, {
          itemId: item.id,
          action: 'keep',
          reason: `买下后仍剩 ${formatCents(remaining)}`,
        });
      } else {
        verdicts.set(item.id, {
          itemId: item.id,
          action: 'drop',
          reason: `预算已被更高优先级商品占用（剩余 ${formatCents(remaining)}）`,
        });
      }
    }
    return normalized.map((item) => verdicts.get(item.id) as RoundVerdict);
  }

  return normalized.map((item) => {
    if (roundId === 'round1') {
      const action = item.importance >= 4 ? 'keep' : item.importance === 3 ? 'hold' : 'drop';
      return {
        itemId: item.id,
        action,
        reason: `重要性 ${item.importance}/5${item.purpose ? ` · 用途：${item.purpose}` : ''}`,
      };
    }

    if (roundId === 'round2') {
      const perUseCents = item.expectedUses > 0 ? Math.round(item.priceCents / item.expectedUses) : null;
      const action = item.expectedUses < 20 ? 'drop' : item.expectedUses >= 60 ? 'keep' : 'hold';
      return {
        itemId: item.id,
        action,
        reason: `预计 ${item.expectedUses} 次${
          perUseCents !== null ? ` · 每次约 ${formatCents(perUseCents)}` : ''
        }`,
      };
    }

    const alternative = item.existingAlternatives;
    if (!alternative) {
      return {
        itemId: item.id,
        action: 'hold',
        reason: '未填写已有替代品，无法判断是否重复消费',
      };
    }
    if (NEGATIVE_ALTERNATIVE.test(alternative)) {
      return {
        itemId: item.id,
        action: 'keep',
        reason: '你确认目前没有能替代它的物品',
      };
    }
    return {
      itemId: item.id,
      action: 'drop',
      reason: `已有替代品：${alternative}`,
    };
  });
}
