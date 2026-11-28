/**
 * 平行人生 · 共享类型契约 v1
 *
 * 维护：A（骨架 / 主界面 / 状态 / 视觉 / 整合）
 * 规则：确认后保持稳定。任何字段变更先同步 docs/SPRINT.md 第 7 节，再改本文件。
 * 金额：全部使用整数「分」，展示层才换算为元。
 */

export const MAX_ITEMS = 6;
export const STORAGE_KEY = 'parallel-life:v1';
export const STORAGE_VERSION = 1;

/** 金额统一为整数分 */
export type Cents = number;

export type Importance = 1 | 2 | 3 | 4 | 5;

/** 消费偏好标签：只影响表达，不参与任何金额计算 */
export type PersonaTag =
  | 'value_hunter'
  | 'experience_seeker'
  | 'impulse_spark'
  | 'steady_planner'
  | 'essence_purist';

export interface Item {
  id: string;
  name: string;
  priceCents: Cents;
  importance: Importance;
  expectedUses: number;
  emoji?: string;
}

export type OnboardingStatus = 'pending' | 'done' | 'skipped';

/**
 * 全局唯一真源。主页面统一管理，两个工具不得另存预算副本。
 */
export interface AppState {
  version: number;
  onboarding: OnboardingStatus;
  persona: PersonaTag | null;
  budgetCents: Cents;
  reserveCents: Cents;
  items: Item[];
  primaryItemId: string | null;
  alternativeIds: string[];
  goalLabel: string;
  /** 是否为演示数据，界面需显式标注 */
  demoMode: boolean;
}

/* ------------------------------------------------------------------ */
/* 工具组件契约                                                        */
/* ------------------------------------------------------------------ */

export interface BattleToolProps {
  items: Item[];
  /** 可动用预算 = budgetCents - reserveCents */
  availableCents: number;
  currentAlternativeIds: string[];
  /** 主购买对象：组合允许包含它，这里仅用于极速推荐的优先级 */
  primaryItemId: string | null;
  /** 提交后回传主页面，写入 alternativeIds */
  onCommit: (alternativeIds: string[]) => void;
  onClose: () => void;
}

export interface PriceLensProps {
  items: Item[];
  availableCents: number;
  focusItemId: string | null;
  /** 使用次数修改实时回写主页面 */
  onUsesChange: (itemId: string, expectedUses: number) => void;
  onClose: () => void;
}

/* ------------------------------------------------------------------ */
/* 计算结果                                                            */
/* ------------------------------------------------------------------ */

export interface ItemCostBreakdown {
  itemId: string;
  /** 占可动用预算比例，0..1（可大于 1）；可动用预算为 0 时为 null */
  budgetShare: number | null;
  /** 购买后余额（分，可为负） */
  balanceAfterCents: Cents;
  /** 预计每次使用成本（分，四舍五入） */
  costPerUseCents: Cents;
}

export interface ScenarioTotals {
  totalCents: Cents;
  /** 可动用预算为 0 时为 null，展示层显示「—」 */
  budgetShare: number | null;
  balanceAfterCents: Cents;
  averageCostPerUseCents: Cents;
}

/* ------------------------------------------------------------------ */
/* AI 解读服务端契约                                                    */
/* ------------------------------------------------------------------ */

export interface ExplainRequest {
  persona: PersonaTag | null;
  goalLabel?: string;
  budgetCents: Cents;
  reserveCents: Cents;
  availableCents: Cents;
  items: Item[];
  primaryItemId: string | null;
  alternativeIds: string[];
  lens: ItemCostBreakdown | null;
}

export interface ExplainResponse {
  text: string;
  source: 'ai' | 'fallback';
}
