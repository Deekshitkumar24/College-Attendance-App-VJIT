/**
 * Pure domain rules for contiguous attendance status versioning and Q-13 rounding.
 * Zero I/O; safe for API, worker, and frontend verification.
 */

export const ALL_ATTENDANCE_STATUS_CODES = [
  'PRESENT',
  'LATE',
  'LEFT_EARLY',
  'OD',
  'EXCUSED',
  'ABSENT',
  'NOT_RECORDED',
] as const;

export type AttendanceStatusCode = (typeof ALL_ATTENDANCE_STATUS_CODES)[number];

export const ALL_STATUS_COUNTS_AS = ['ATTENDED', 'ABSENT', 'EXCLUDED', 'BLOCKING'] as const;
export type StatusCountsAs = (typeof ALL_STATUS_COUNTS_AS)[number];

export interface StatusDefinitionRecord {
  id: string;
  code: AttendanceStatusCode;
  versionNo: number;
  label: string;
  countsAs: StatusCountsAs;
  weight: number | null;
  isSystemLocked: boolean;
  effectiveFrom: string; // YYYY-MM-DD (UTC baseline / institution date)
  effectiveTo: string | null; // half-open [effectiveFrom, effectiveTo)
}

export class MissingStatusDefinitionError extends Error {
  readonly code = 'MISSING_STATUS_DEFINITION';
  constructor(statusCode: string, targetDate: string) {
    super(`No attendance status definition exists for "${statusCode}" on date ${targetDate}.`);
    this.name = 'MissingStatusDefinitionError';
  }
}

export class StatusDefinitionAmbiguityError extends Error {
  readonly code = 'STATUS_DEFINITION_AMBIGUITY';
  constructor(statusCode: string, targetDate: string, count: number) {
    super(
      `Expected strictly 1 status definition for "${statusCode}" on ${targetDate}, found ${count}.`,
    );
    this.name = 'StatusDefinitionAmbiguityError';
  }
}

export function validateStatusDefinitionInput(input: {
  code: AttendanceStatusCode;
  label: string;
  countsAs: StatusCountsAs;
  weight: number | null;
}): { valid: true } | { valid: false; reason: string } {
  if (input.code === 'NOT_RECORDED') {
    return {
      valid: false,
      reason: 'NOT_RECORDED is system-locked and cannot be modified or replaced.',
    };
  }
  if (!input.label || input.label.trim().length === 0) {
    return { valid: false, reason: 'Status label cannot be blank.' };
  }
  if (input.countsAs === 'ATTENDED') {
    if (input.weight === null || !Number.isFinite(input.weight)) {
      return { valid: false, reason: 'ATTENDED status requires a numeric weight.' };
    }
    if (input.weight < 0 || input.weight > 1) {
      return { valid: false, reason: 'ATTENDED status weight must be between 0.00 and 1.00.' };
    }
  } else if (input.weight !== null) {
    return {
      valid: false,
      reason: 'Non-ATTENDED status definitions must have a null weight.',
    };
  }
  return { valid: true };
}

/**
 * Resolves the single applicable status definition using half-open [effectiveFrom, effectiveTo).
 * Fails loudly on pre-baseline dates or ambiguities; never falls back to silent defaults.
 */
export function resolveStatusDefinitionForDate(
  definitions: readonly StatusDefinitionRecord[],
  code: AttendanceStatusCode,
  targetDateYmd: string,
): StatusDefinitionRecord {
  const matches = definitions.filter(
    (d) =>
      d.code === code &&
      d.effectiveFrom <= targetDateYmd &&
      (d.effectiveTo === null || d.effectiveTo > targetDateYmd),
  );
  if (matches.length === 0) {
    throw new MissingStatusDefinitionError(code, targetDateYmd);
  }
  if (matches.length > 1) {
    throw new StatusDefinitionAmbiguityError(code, targetDateYmd, matches.length);
  }
  return matches[0]!;
}

/**
 * Provisional Q-13 rounding: half-up to 2 decimal places (`ROUND(..., 2)`).
 * Scales by 100 before adding integer-precision half-up epsilon to avoid IEEE binary drift.
 */
export function roundHalfUp2(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError('Cannot round non-finite attendance value.');
  }
  const sign = value < 0 ? -1 : 1;
  const scaled = Math.abs(value) * 100;
  const floored = Math.floor(scaled);
  const fraction = scaled - floored;
  const rounded = fraction >= 0.5 - 1e-9 ? floored + 1 : floored;
  return (sign * rounded) / 100;
}

export interface AttendanceEvaluationMark {
  countsAs: StatusCountsAs;
  weight: number | null;
}

export function calculateWeightedAttendancePercentage(
  marks: readonly AttendanceEvaluationMark[],
): { numerator: number; denominator: number; percentage: number | null } {
  let numerator = 0;
  let denominator = 0;

  for (const m of marks) {
    if (m.countsAs === 'EXCLUDED' || m.countsAs === 'BLOCKING') {
      continue;
    }
    denominator += 1;
    if (m.countsAs === 'ATTENDED') {
      numerator += m.weight ?? 1.0;
    }
  }

  if (denominator === 0) {
    return { numerator: 0, denominator: 0, percentage: null };
  }

  const rawPct = (numerator / denominator) * 100;
  return {
    numerator: Math.round(numerator * 100) / 100,
    denominator,
    percentage: roundHalfUp2(rawPct),
  };
}

export function formatAttendancePercentage(percentage: number | null): string {
  if (percentage === null) {
    return 'N/A';
  }
  return `${percentage.toFixed(2)}%`;
}
