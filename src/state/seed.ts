import type { AppState } from '../shared/types';
import { STORAGE_VERSION } from '../shared/types';

/** 干净状态：重置后进入这里 */
export function createEmptyState(): AppState {
  return {
    version: STORAGE_VERSION,
    onboarding: 'pending',
    persona: null,
    budgetCents: 300000,
    reserveCents: 80000,
    items: [],
    primaryItemId: null,
    alternativeIds: [],
    goalLabel: '',
    demoMode: false,
  };
}

/** 首次进入 / 手动载入的演示数据（界面必须标注） */
export function createDemoState(): AppState {
  return {
    version: STORAGE_VERSION,
    onboarding: 'pending',
    persona: null,
    budgetCents: 500000,
    reserveCents: 150000,
    items: [
      {
        id: 'demo-headphone',
        name: '降噪耳机',
        priceCents: 129900,
        importance: 5,
        expectedUses: 320,
        emoji: '🎧',
      },
      {
        id: 'demo-keyboard',
        name: '机械键盘',
        priceCents: 69900,
        importance: 3,
        expectedUses: 500,
        emoji: '⌨️',
      },
      {
        id: 'demo-watch',
        name: '智能手表',
        priceCents: 189900,
        importance: 4,
        expectedUses: 730,
        emoji: '⌚',
      },
      {
        id: 'demo-coffee',
        name: '胶囊咖啡机',
        priceCents: 89900,
        importance: 2,
        expectedUses: 200,
        emoji: '☕',
      },
      {
        id: 'demo-shoes',
        name: '越野跑鞋',
        priceCents: 59900,
        importance: 4,
        expectedUses: 120,
        emoji: '👟',
      },
      {
        id: 'demo-projector',
        name: '便携投影仪',
        priceCents: 249900,
        importance: 3,
        expectedUses: 60,
        emoji: '📽️',
      },
    ],
    primaryItemId: 'demo-headphone',
    alternativeIds: ['demo-keyboard', 'demo-shoes'],
    goalLabel: '换一台轻一点的电脑',
    demoMode: true,
  };
}
