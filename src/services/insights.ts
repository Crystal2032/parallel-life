/**
 * 价格透镜 / 预算大逃杀的商品补充信息。
 * 属于 B 模块自己的本地存储，不修改 A 的 AppState 与共享契约。
 */
export const INSIGHTS_STORAGE_KEY = 'parallel-life:insights:v1';
export const INSIGHTS_VERSION = 1;

export interface ItemInsight {
  /** 商品用途：它真正要解决什么问题 */
  purpose: string;
  /** 具体型号 */
  model: string;
  /** 已拥有的替代商品 */
  existingAlternatives: string;
  /** 预计每年维护/耗材成本（分），未填写为 null */
  annualUpkeepCents: number | null;
}

export interface InsightsState {
  version: number;
  /** 用户可接受的单次使用成本（分），未填写为 null */
  acceptablePerUseCents: number | null;
  items: Record<string, ItemInsight>;
}

export const EMPTY_INSIGHT: ItemInsight = {
  purpose: '',
  model: '',
  existingAlternatives: '',
  annualUpkeepCents: null,
};

export function createEmptyInsights(): InsightsState {
  return { version: INSIGHTS_VERSION, acceptablePerUseCents: null, items: {} };
}

function readText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function readOptionalCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value);
}

function reviveInsight(raw: unknown): ItemInsight | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Partial<ItemInsight>;
  const insight: ItemInsight = {
    purpose: readText(data.purpose, 120),
    model: readText(data.model, 60),
    existingAlternatives: readText(data.existingAlternatives, 120),
    annualUpkeepCents: readOptionalCents(data.annualUpkeepCents),
  };
  if (
    !insight.purpose &&
    !insight.model &&
    !insight.existingAlternatives &&
    insight.annualUpkeepCents === null
  ) {
    return null;
  }
  return insight;
}

export function reviveInsights(raw: unknown): InsightsState {
  const state = createEmptyInsights();
  if (!raw || typeof raw !== 'object') return state;
  const data = raw as Partial<InsightsState>;
  state.acceptablePerUseCents = readOptionalCents(data.acceptablePerUseCents);
  if (data.items && typeof data.items === 'object') {
    for (const [id, value] of Object.entries(data.items)) {
      if (!id || id.length > 64) continue;
      const insight = reviveInsight(value);
      if (insight) state.items[id] = insight;
    }
  }
  return state;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadInsights(): InsightsState {
  const store = storage();
  if (!store) return createEmptyInsights();
  try {
    const raw = store.getItem(INSIGHTS_STORAGE_KEY);
    if (!raw) return createEmptyInsights();
    return reviveInsights(JSON.parse(raw));
  } catch {
    return createEmptyInsights();
  }
}

export function saveInsights(state: InsightsState): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(INSIGHTS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* 存储不可用时静默降级，不影响本次会话 */
  }
}

export function getItemInsight(state: InsightsState, itemId: string): ItemInsight {
  return state.items[itemId] ?? EMPTY_INSIGHT;
}

export function updateItemInsight(
  state: InsightsState,
  itemId: string,
  patch: Partial<ItemInsight>,
): InsightsState {
  if (!itemId) return state;
  const current = getItemInsight(state, itemId);
  const next: ItemInsight = {
    purpose: patch.purpose !== undefined ? readText(patch.purpose, 120) : current.purpose,
    model: patch.model !== undefined ? readText(patch.model, 60) : current.model,
    existingAlternatives:
      patch.existingAlternatives !== undefined
        ? readText(patch.existingAlternatives, 120)
        : current.existingAlternatives,
    annualUpkeepCents:
      patch.annualUpkeepCents !== undefined
        ? readOptionalCents(patch.annualUpkeepCents)
        : current.annualUpkeepCents,
  };
  const items = { ...state.items, [itemId]: next };
  return { ...state, items };
}

export function setAcceptablePerUseCents(
  state: InsightsState,
  cents: number | null,
): InsightsState {
  return { ...state, acceptablePerUseCents: readOptionalCents(cents) };
}
