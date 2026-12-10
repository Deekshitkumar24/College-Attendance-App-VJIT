import type { DateOrderPreference } from '@attendpro/shared';

const E164_REGEX = /^\+[1-9]\d{7,14}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Preserves Unicode characters (including Indian scripts) verbatim while trimming
 * surrounding spaces and collapsing repeated internal whitespace (BUILD_PLAN §7).
 */
export function normalizeUnicodeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export interface PhoneNormalizationResult {
  ok: boolean;
  value: string | null;
  error?: string;
}

/**
 * Normalizes local 10-digit numbers or international numbers into E.164 (`+91` default).
 */
export function normalizeStudentPhoneE164(
  raw: string | null | undefined,
  defaultCountryCode = '+91',
): PhoneNormalizationResult {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, value: null };
  }

  const stripped = trimmed.replace(/[\s\-().]/g, '');
  let candidate = stripped;

  if (stripped.startsWith('00')) {
    candidate = `+${stripped.slice(2)}`;
  } else if (/^0\d{10}$/.test(stripped) && defaultCountryCode === '+91') {
    candidate = `${defaultCountryCode}${stripped.slice(1)}`;
  } else if (/^\d{10}$/.test(stripped)) {
    candidate = `${defaultCountryCode}${stripped}`;
  } else if (/^91\d{10}$/.test(stripped) && defaultCountryCode === '+91') {
    candidate = `+${stripped}`;
  } else if (!stripped.startsWith('+')) {
    return {
      ok: false,
      value: null,
      error: `Invalid phone number format "${trimmed}". Expected 10-digit mobile or E.164 format (e.g. +919876543210).`,
    };
  }

  if (!E164_REGEX.test(candidate)) {
    return {
      ok: false,
      value: null,
      error: `Phone number "${trimmed}" could not be normalized to valid E.164 format.`,
    };
  }

  return { ok: true, value: candidate };
}

export function normalizeStudentEmail(
  raw: string | null | undefined,
): { ok: boolean; value: string | null; error?: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, value: null };
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return { ok: false, value: null, error: `Invalid email syntax "${trimmed}".` };
  }
  return { ok: true, value: trimmed.toLowerCase() };
}

export function normalizeStudentStatus(
  raw: string | null | undefined,
): { ok: boolean; value: 'ACTIVE' | 'INACTIVE' | 'GRADUATED' | 'WITHDRAWN'; error?: string } {
  if (raw === null || raw === undefined || raw.trim() === '') {
    return { ok: true, value: 'ACTIVE' };
  }
  const upper = raw.trim().toUpperCase();
  if (upper === 'ACTIVE' || upper === 'A' || upper === 'TRUE' || upper === '1') {
    return { ok: true, value: 'ACTIVE' };
  }
  if (upper === 'INACTIVE' || upper === 'FALSE' || upper === '0') {
    return { ok: true, value: 'INACTIVE' };
  }
  if (upper === 'GRADUATED') {
    return { ok: true, value: 'GRADUATED' };
  }
  if (upper === 'WITHDRAWN') {
    return { ok: true, value: 'WITHDRAWN' };
  }
  return {
    ok: false,
    value: 'ACTIVE',
    error: `Unsupported student status "${raw.trim()}". Use ACTIVE, INACTIVE, GRADUATED, or WITHDRAWN.`,
  };
}

export type ParsedDateResult =
  | { kind: 'EMPTY'; ymd: null }
  | { kind: 'OK'; ymd: string }
  | { kind: 'AMBIGUOUS'; dmyCandidate: string; mdyCandidate: string; raw: string }
  | { kind: 'INVALID'; raw: string; error: string };

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1950 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Resolves explicit ISO (`YYYY-MM-DD`) or slash/dash dates. Ambiguous dates such as
 * `04/05/2026` return `AMBIGUOUS` with both DMY and MDY candidates unless `preference` is supplied.
 */
export function parseAmbiguousDate(
  raw: string | null | undefined,
  preference?: DateOrderPreference,
): ParsedDateResult {
  if (raw === null || raw === undefined) {
    return { kind: 'EMPTY', ymd: null };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { kind: 'EMPTY', ymd: null };
  }

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return { kind: 'INVALID', raw: trimmed, error: `Invalid calendar date "${trimmed}".` };
    }
    return { kind: 'OK', ymd: formatYmd(year, month, day) };
  }

  const slashMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (!slashMatch) {
    return {
      kind: 'INVALID',
      raw: trimmed,
      error: `Date "${trimmed}" must match YYYY-MM-DD, DD/MM/YYYY, or MM/DD/YYYY.`,
    };
  }

  const first = Number(slashMatch[1]);
  const second = Number(slashMatch[2]);
  const year = Number(slashMatch[3]);

  const dmyValid = isValidCalendarDate(year, second, first);
  const mdyValid = isValidCalendarDate(year, first, second);

  if (!dmyValid && !mdyValid) {
    return { kind: 'INVALID', raw: trimmed, error: `Invalid calendar date "${trimmed}".` };
  }

  if (dmyValid && mdyValid && first !== second) {
    const dmyCandidate = formatYmd(year, second, first);
    const mdyCandidate = formatYmd(year, first, second);
    if (preference === 'DMY') {
      return { kind: 'OK', ymd: dmyCandidate };
    }
    if (preference === 'MDY') {
      return { kind: 'OK', ymd: mdyCandidate };
    }
    return {
      kind: 'AMBIGUOUS',
      dmyCandidate,
      mdyCandidate,
      raw: trimmed,
    };
  }

  if (preference === 'MDY' && mdyValid) {
    return { kind: 'OK', ymd: formatYmd(year, first, second) };
  }
  if (preference === 'DMY' && dmyValid) {
    return { kind: 'OK', ymd: formatYmd(year, second, first) };
  }

  return dmyValid
    ? { kind: 'OK', ymd: formatYmd(year, second, first) }
    : { kind: 'OK', ymd: formatYmd(year, first, second) };
}
