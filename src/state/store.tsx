import { createContext, useContext, useEffect, useMemo, useReducer } from 'react';
import type { Dispatch, ReactNode } from 'react';
import type { AppState, Importance, Item, PersonaTag } from '../shared/types';
import { MAX_ITEMS, STORAGE_KEY, STORAGE_VERSION } from '../shared/types';
import { createDemoState, createEmptyState } from './seed';

export type Action =
  | { type: 'setBudget'; cents: number }
  | { type: 'setReserve'; cents: number }
  | { type: 'setGoal'; value: string }
  | { type: 'setPersona'; persona: PersonaTag }
  | { type: 'skipOnboarding' }
  | { type: 'restartOnboarding' }
  | { type: 'addItem'; item: Item }
  | { type: 'updateItem'; id: string; patch: Partial<Omit<Item, 'id'>> }
  | { type: 'removeItem'; id: string }
  | { type: 'setPrimary'; id: string | null }
  | { type: 'setAlternatives'; ids: string[] }
  | { type: 'setUses'; id: string; uses: number }
  | { type: 'reset' }
  | { type: 'loadDemo' };

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeItems(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: Item[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Partial<Item>;
    if (typeof candidate.id !== 'string' || !candidate.id) continue;
    if (typeof candidate.name !== 'string' || !candidate.name.trim()) continue;
    if (typeof candidate.priceCents !== 'number' || candidate.priceCents < 0) continue;
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    const importance = clampInt(Number(candidate.importance), 1, 5) as Importance;
    const expectedUses = clampInt(Number(candidate.expectedUses), 1, 9999);
    items.push({
      id: candidate.id,
      name: candidate.name.trim().slice(0, 40),
      priceCents: clampInt(candidate.priceCents, 0, 100_000_000),
      importance,
      expectedUses,
      emoji: typeof candidate.emoji === 'string' ? candidate.emoji.slice(0, 4) : undefined,
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

const PERSONA_TAGS: PersonaTag[] = [
  'value_hunter',
  'experience_seeker',
  'impulse_spark',
  'steady_planner',
  'essence_purist',
];

function reviveState(raw: unknown): AppState | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Partial<AppState>;
  if (data.version !== STORAGE_VERSION) return null;

  const items = normalizeItems(data.items);
  const ids = new Set(items.map((item) => item.id));

  const primaryItemId =
    typeof data.primaryItemId === 'string' && ids.has(data.primaryItemId)
      ? data.primaryItemId
      : null;

  const alternativeIds = Array.isArray(data.alternativeIds)
    ? Array.from(
        new Set(
          data.alternativeIds.filter(
            (id): id is string => typeof id === 'string' && ids.has(id) && id !== primaryItemId,
          ),
        ),
      ).slice(0, MAX_ITEMS)
    : [];

  const budgetCents = clampInt(Number(data.budgetCents), 0, 100_000_000);
  const reserveCents = clampInt(Number(data.reserveCents), 0, budgetCents);

  return {
    version: STORAGE_VERSION,
    onboarding:
      data.onboarding === 'done' || data.onboarding === 'skipped' || data.onboarding === 'pending'
        ? data.onboarding
        : 'pending',
    persona:
      typeof data.persona === 'string' && PERSONA_TAGS.includes(data.persona as PersonaTag)
        ? (data.persona as PersonaTag)
        : null,
    budgetCents,
    reserveCents,
    items,
    primaryItemId,
    alternativeIds,
    goalLabel: typeof data.goalLabel === 'string' ? data.goalLabel.slice(0, 24) : '',
    demoMode: Boolean(data.demoMode),
  };
}

function loadInitialState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDemoState();
    const revived = reviveState(JSON.parse(raw));
    return revived ?? createDemoState();
  } catch {
    return createDemoState();
  }
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'setBudget': {
      const budgetCents = clampInt(action.cents, 0, 100_000_000);
      return {
        ...state,
        budgetCents,
        reserveCents: Math.min(state.reserveCents, budgetCents),
      };
    }
    case 'setReserve': {
      const reserveCents = clampInt(action.cents, 0, state.budgetCents);
      return { ...state, reserveCents };
    }
    case 'setGoal':
      return { ...state, goalLabel: action.value.slice(0, 24) };
    case 'setPersona':
      return { ...state, persona: action.persona, onboarding: 'done' };
    case 'skipOnboarding':
      return { ...state, onboarding: 'skipped' };
    case 'restartOnboarding':
      return { ...state, onboarding: 'pending' };
    case 'addItem': {
      if (state.items.length >= MAX_ITEMS) return state;
      if (state.items.some((item) => item.id === action.item.id)) return state;
      const items = [...state.items, action.item];
      return {
        ...state,
        items,
        primaryItemId: state.primaryItemId ?? action.item.id,
      };
    }
    case 'updateItem': {
      const items = state.items.map((item) =>
        item.id === action.id
          ? {
              ...item,
              ...action.patch,
              name:
                typeof action.patch.name === 'string' && action.patch.name.trim()
                  ? action.patch.name.trim().slice(0, 40)
                  : item.name,
              priceCents:
                typeof action.patch.priceCents === 'number'
                  ? clampInt(action.patch.priceCents, 0, 100_000_000)
                  : item.priceCents,
              importance:
                typeof action.patch.importance === 'number'
                  ? (clampInt(action.patch.importance, 1, 5) as Importance)
                  : item.importance,
              expectedUses:
                typeof action.patch.expectedUses === 'number'
                  ? clampInt(action.patch.expectedUses, 1, 9999)
                  : item.expectedUses,
            }
          : item,
      );
      return { ...state, items };
    }
    case 'removeItem': {
      const items = state.items.filter((item) => item.id !== action.id);
      const primaryItemId =
        state.primaryItemId === action.id ? (items[0]?.id ?? null) : state.primaryItemId;
      return {
        ...state,
        items,
        primaryItemId,
        alternativeIds: state.alternativeIds.filter((id) => id !== action.id),
      };
    }
    case 'setPrimary': {
      const primaryItemId =
        action.id && state.items.some((item) => item.id === action.id) ? action.id : null;
      return {
        ...state,
        primaryItemId,
        alternativeIds: state.alternativeIds.filter((id) => id !== primaryItemId),
      };
    }
    case 'setAlternatives': {
      const ids = Array.from(
        new Set(
          action.ids.filter(
            (id) =>
              state.items.some((item) => item.id === id) &&
              id !== state.primaryItemId,
          ),
        ),
      ).slice(0, MAX_ITEMS);
      return { ...state, alternativeIds: ids };
    }
    case 'setUses': {
      const uses = clampInt(action.uses, 1, 9999);
      return {
        ...state,
        items: state.items.map((item) =>
          item.id === action.id ? { ...item, expectedUses: uses } : item,
        ),
      };
    }
    case 'reset':
      return createEmptyState();
    case 'loadDemo':
      return {
        ...createDemoState(),
        onboarding: state.onboarding === 'pending' ? 'done' : state.onboarding,
        persona: state.persona,
      };
    default:
      return state;
  }
}

interface AppContextValue {
  state: AppState;
  dispatch: Dispatch<Action>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, loadInitialState);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* 存储不可用时静默降级，不影响本次会话 */
    }
  }, [state]);

  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp 必须在 AppProvider 内使用');
  return context;
}
