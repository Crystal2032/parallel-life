/**
 * 金额工具：内部一律使用整数"分"。所有边界（空值 / 小数 / 负数 / 非数字）
 * 都在这里收敛为明确返回值，不向上抛 NaN。
 */

export type Cents = number;

const AMOUNT_PATTERN = /^-?\d+(?:\.\d+)?$/;

/** 兜底把任意数字规整为整数分；非有限值视为 0。 */
export function safeCents(value: number | null | undefined): Cents {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0;
  return Math.round(value);
}

/**
 * 解析用户输入的金额（元）为整数分。
 * - 支持 "1500"、"1500.5"、"¥1,500.00"、" 600 " 等
 * - 空字符串 / null / 非数字 / 空白 → null（由调用方决定如何提示）
 * - 小数按四舍五入到分（0.1 + 0.2 类浮点误差被 Math.round 吸收）
 */
export function parseAmountToCents(input: string | number | null | undefined): Cents | null {
  if (input === null || input === undefined) return null;

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    return Math.round(input * 100);
  }

  const cleaned = String(input).trim().replace(/[¥￥,，\s]/g, '');
  if (cleaned === '') return null;
  if (!AMOUNT_PATTERN.test(cleaned)) return null;

  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

/**
 * 解析"使用次数"类正整数输入。
 * - 空字符串 / 非整数 / 负数 → null
 * - 允许 0（UI 用来展示"未填写/暂无"语义时自行判断）
 */
export function parseCount(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;

  const text = typeof input === 'number' ? String(input) : String(input).trim();
  if (!/^\d+$/.test(text)) return null;

  const value = Number(text);
  if (!Number.isSafeInteger(value)) return null;
  return value;
}

/** 金额展示：¥1,500.00；无效值统一显示 —（不显示 NaN）。 */
export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const value = cents / 100;
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}¥${abs}`;
}

/** 紧凑金额展示：整元不带小数（¥3,000），有分则保留两位。 */
export function formatCentsCompact(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const rounded = Math.round(cents);
  if (rounded % 100 === 0) {
    const value = rounded / 100;
    const sign = value < 0 ? '-' : '';
    return `${sign}¥${Math.abs(value).toLocaleString('en-US')}`;
  }
  return formatCents(rounded);
}

/**
 * 占比计算：分母 <= 0、分母/分子非有限值时返回 null（而不是 Infinity / NaN）。
 * 返回 0~1 之间的小数，调用方负责百分比展示。
 */
export function safeRatio(part: number | null | undefined, whole: number | null | undefined): number | null {
  if (part === null || part === undefined || whole === null || whole === undefined) return null;
  if (!Number.isFinite(part) || !Number.isFinite(whole)) return null;
  if (whole <= 0) return null;
  return part / whole;
}

/** 占比展示：60.0%；null 显示 —。 */
export function formatRatio(ratio: number | null | undefined, fractionDigits = 1): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(fractionDigits)}%`;
}
