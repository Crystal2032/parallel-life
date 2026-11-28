/** 生成稳定的本地 id（无需服务端） */
export function createId(prefix = 'it'): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  const raw = uuid ?? `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  return `${prefix}_${raw.replace(/-/g, '').slice(0, 10)}`;
}
