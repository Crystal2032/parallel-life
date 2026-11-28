export interface UsageEstimate {
  /** 估算总使用次数；输入不完整时为 null */
  totalUses: number | null;
  /** 明确展示的计算假设，不展示任何推测 */
  assumption: string | null;
}

/** 每年按 52 周估算，不使用任何未填写的使用频率。 */
export const WEEKS_PER_YEAR = 52;

/**
 * 由「预计使用年限 + 每周使用频率」估算总使用次数。
 * 任一输入缺失 / 非正数 / 非法 → null，并给出明确提示而不是默认猜测。
 */
export function estimateTotalUses(
  yearsInput: string | number | null | undefined,
  weeklyInput: string | number | null | undefined,
): UsageEstimate {
  const years = toPositiveNumber(yearsInput);
  const weekly = toPositiveNumber(weeklyInput);

  if (years === null || weekly === null) {
    return { totalUses: null, assumption: null };
  }

  const totalUses = Math.round(years * WEEKS_PER_YEAR * weekly);
  if (totalUses <= 0) {
    return { totalUses: null, assumption: null };
  }

  return {
    totalUses,
    assumption: `按每年 ${WEEKS_PER_YEAR} 周 × 每周 ${weekly} 次 × ${years} 年估算，共 ${totalUses} 次（未考虑损耗与闲置）。`,
  };
}

function toPositiveNumber(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const parsed = typeof input === 'number' ? input : Number(String(input).trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}
