/**
 * The number in a digits-only text field (`type="text" inputmode="numeric"`),
 * or null when it is empty or anything but digits. Stricter than `Number()`,
 * which also takes "1e2", "0x10" and "+5".
 */
export function parseWholeNumber(raw: string): number | null {
  const digits = raw.trim()
  return /^\d+$/.test(digits) ? Number(digits) : null
}
