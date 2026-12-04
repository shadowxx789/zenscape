export const DURATIONS = [15, 30, 45] as const
export type DurationMinutes = number
export const DEFAULT_DURATION = 15
export const EXTEND_STEP = 15
export const EXTEND_START = 60   // 第一次点「+15」落到这里
export const MAX_DURATION = 90

/** 「+15」按钮的下一个值；已到上限返回 null */
export function nextExtended(current: number): number | null {
  if (current < EXTEND_START) return EXTEND_START
  const next = current + EXTEND_STEP
  return next > MAX_DURATION ? null : next
}

/** 合法时长：三个档位，或 EXTEND_START..MAX_DURATION 间按 EXTEND_STEP 对齐的值（60/75/90） */
export function isValidDuration(n: unknown): n is number {
  if (typeof n !== 'number' || !Number.isInteger(n)) return false
  if ((DURATIONS as readonly number[]).includes(n)) return true
  return n >= EXTEND_START && n <= MAX_DURATION && (n - EXTEND_START) % EXTEND_STEP === 0
}
