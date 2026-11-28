/** 金额 / 百分比格式化。所有入参均为整数分。 */

const yuanFormatter = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** 129900 -> "¥1,299"；433 -> "¥4.33"；-5000 -> "-¥50" */
export function formatYuan(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = safe < 0 ? '-' : '';
  const yuan = Math.abs(safe) / 100;
  return `${sign}¥${yuanFormatter.format(Number(yuan.toFixed(2)))}`;
}

/** 0.372 -> "37%"；null / 非法 -> "—" */
export function formatShare(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${Math.round(ratio * 100)}%`;
}

/** "1,299.5" / "¥1299" -> 129950；非法输入返回 null */
export function parseYuanToCents(input: string): number | null {
  const cleaned = input.replace(/[,¥￥\s]/g, '');
  if (!cleaned) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

/** 129900 -> "1299"；433 -> "4.33"（用于输入框回填） */
export function centsToInput(cents: number): string {
  if (!Number.isFinite(cents) || cents <= 0) return '';
  return (cents / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

/** 机会成本参考：这笔钱约等于多少杯 ¥25 咖啡 */
export function coffeeCups(cents: number): number {
  return Math.max(1, Math.round(cents / 2500));
}
