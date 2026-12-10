/**
 * Q-12 provisional identifier normalization:
 * trim surrounding whitespace, preserve exact raw characters/case & leading zeros ("007" !== "7"),
 * and key uniqueness case-insensitively on lowercase trimmed form.
 */

export function normalizeIdentifierPreserveLeadingZeros(raw: string): string {
  return raw.trim();
}

export function ciKey(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Returns deterministic YYYY-MM-DD UTC calendar date string regardless of host OS timezone.
 */
export function getUtcDateString(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
