import { IMPORT_LIMITS, type ImportCanonicalField } from '@attendpro/shared';

export interface CanonicalFieldMeta {
  field: ImportCanonicalField;
  required: boolean;
  aliases: readonly string[];
}

/**
 * Header alias dictionary aligned to BUILD_PLAN §7 (M3-DEC-03 excludes deferred fields:
 * `parent_email`, `admission_year`, `subgroup_code` remain rejected if targeted).
 */
export const IMPORT_ALIAS_DICTIONARY: readonly CanonicalFieldMeta[] = [
  {
    field: 'admission_no',
    required: true,
    aliases: ['admission no', 'adm no', 'admn no', 'admission number', 'admission id', 'reg no'],
  },
  {
    field: 'roll_no',
    required: true,
    aliases: ['roll no', 'roll number', 'roll', 'class roll no', 'section roll no'],
  },
  {
    field: 'full_name',
    required: true,
    aliases: ['student name', 'name of the student', 'full name', 'name'],
  },
  {
    field: 'first_name',
    required: false,
    aliases: ['first name', 'given name'],
  },
  {
    field: 'last_name',
    required: false,
    aliases: ['last name', 'surname', 'family name'],
  },
  {
    field: 'email',
    required: false,
    aliases: ['email', 'email id', 'mail', 'student email'],
  },
  {
    field: 'student_phone',
    required: false,
    aliases: ['mobile', 'student mobile', 'phone', 'student phone', 'mobile no'],
  },
  {
    field: 'parent_name',
    required: false,
    aliases: ['fathers name', 'father name', 'guardian name', 'parent name'],
  },
  {
    field: 'parent_phone',
    required: false,
    aliases: ['parent mobile', 'guardian mobile', 'father mobile', 'parent phone', 'guardian phone'],
  },
  {
    field: 'programme',
    required: true,
    aliases: ['course', 'programme', 'program', 'degree'],
  },
  {
    field: 'department_code',
    required: true,
    aliases: ['dept', 'department', 'department code', 'branch'],
  },
  {
    field: 'section',
    required: true,
    aliases: ['sec', 'section', 'division'],
  },
  {
    field: 'year',
    required: true,
    aliases: ['year', 'yr', 'class year', 'academic year'],
  },
  {
    field: 'semester',
    required: true,
    aliases: ['sem', 'semester'],
  },
  {
    field: 'batch_group',
    required: false,
    aliases: ['batch', 'group', 'lab batch', 'elective'],
  },
  {
    field: 'status',
    required: false,
    aliases: ['status', 'active', 'student status'],
  },
];

export const DEFERRED_COLUMN_ALIASES = new Set([
  'parent email',
  'guardian email',
  'adm year',
  'joining year',
  'admission year',
  'subgroup code',
]);

export function normalizeHeaderLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface HeaderDetectionResult {
  headerRowIndex: number;
  headers: string[];
  matchedAliasCount: number;
  bannerRowsSkipped: number;
}

/**
 * Scans the first 30 rows to detect the true tabular header row, skipping title banners
 * and merged header chrome (BUILD_PLAN §7).
 */
export function detectHeaderRow(rows: readonly (readonly string[])[]): HeaderDetectionResult {
  const limit = Math.min(rows.length, IMPORT_LIMITS.HEADER_SCAN_MAX_ROWS);
  let bestIndex = 0;
  let bestScore = -1;
  let bestMatched = 0;

  for (let r = 0; r < limit; r += 1) {
    const row = rows[r] ?? [];
    const nonEmptyCells = row.map((c) => c.trim()).filter((c) => c.length > 0);
    if (nonEmptyCells.length < 2) {
      continue;
    }

    let matched = 0;
    const seenTargets = new Set<string>();
    for (const cell of nonEmptyCells) {
      const norm = normalizeHeaderLabel(cell);
      for (const meta of IMPORT_ALIAS_DICTIONARY) {
        if (meta.aliases.includes(norm) && !seenTargets.has(meta.field)) {
          seenTargets.add(meta.field);
          matched += 1;
          break;
        }
      }
    }

    const score = matched * 10 + nonEmptyCells.length;
    if (matched > bestMatched || (matched === bestMatched && score > bestScore)) {
      bestIndex = r;
      bestMatched = matched;
      bestScore = score;
    }
  }

  const rawHeaders = (rows[bestIndex] ?? []).map((h) => h.trim());
  let lastNonEmpty = rawHeaders.length - 1;
  while (lastNonEmpty >= 0 && rawHeaders[lastNonEmpty] === '') {
    lastNonEmpty -= 1;
  }

  return {
    headerRowIndex: bestIndex,
    headers: rawHeaders.slice(0, Math.max(0, lastNonEmpty + 1)),
    matchedAliasCount: bestMatched,
    bannerRowsSkipped: bestIndex,
  };
}

export interface MappedHeaderSuggestion {
  sourceHeader: string;
  targetField: ImportCanonicalField | null;
  confidence: number;
  ambiguousCandidates: ImportCanonicalField[];
  deferredIgnored: boolean;
}

export interface AutoMapResult {
  suggestions: MappedHeaderSuggestion[];
  requiresUserConfirmation: boolean;
  ambiguityReasons: string[];
}

/**
 * Matches sheet headers against the canonical alias dictionary with explicit ambiguity guards.
 * Never resolves duplicate target collisions or mixed Roll/Admission ambiguity silently.
 */
export function autoMapHeaders(headers: readonly string[]): AutoMapResult {
  const suggestions: MappedHeaderSuggestion[] = [];
  const targetUsageCount = new Map<ImportCanonicalField, string[]>();
  const ambiguityReasons: string[] = [];

  for (const sourceHeader of headers) {
    const trimmed = sourceHeader.trim();
    if (!trimmed) {
      continue;
    }
    const norm = normalizeHeaderLabel(trimmed);
    if (DEFERRED_COLUMN_ALIASES.has(norm)) {
      suggestions.push({
        sourceHeader: trimmed,
        targetField: null,
        confidence: 0,
        ambiguousCandidates: [],
        deferredIgnored: true,
      });
      continue;
    }

    const candidates: Array<{ field: ImportCanonicalField; confidence: number }> = [];
    for (const meta of IMPORT_ALIAS_DICTIONARY) {
      if (meta.aliases.includes(norm)) {
        candidates.push({ field: meta.field, confidence: 1.0 });
      }
    }

    // Check explicit partial ambiguity between roll_no and admission_no labels
    if (candidates.length === 0) {
      const mentionsAdmission = norm.includes('admis') || norm.includes('admn') || norm.includes('adm ');
      const mentionsRoll = norm.includes('roll');
      if (mentionsAdmission && mentionsRoll) {
        candidates.push({ field: 'admission_no', confidence: 0.5 });
        candidates.push({ field: 'roll_no', confidence: 0.5 });
      }
    }

    if (candidates.length === 1) {
      const winner = candidates[0]!;
      const existingSources = targetUsageCount.get(winner.field) ?? [];
      existingSources.push(trimmed);
      targetUsageCount.set(winner.field, existingSources);
      suggestions.push({
        sourceHeader: trimmed,
        targetField: winner.field,
        confidence: winner.confidence,
        ambiguousCandidates: [],
        deferredIgnored: false,
      });
    } else if (candidates.length > 1) {
      const candFields = candidates.map((c) => c.field);
      ambiguityReasons.push(
        `Header "${trimmed}" matches multiple canonical fields (${candFields.join(', ')}). Explicit selection required.`,
      );
      suggestions.push({
        sourceHeader: trimmed,
        targetField: null,
        confidence: 0.5,
        ambiguousCandidates: candFields,
        deferredIgnored: false,
      });
    } else {
      suggestions.push({
        sourceHeader: trimmed,
        targetField: null,
        confidence: 0,
        ambiguousCandidates: [],
        deferredIgnored: false,
      });
    }
  }

  for (const [field, cols] of targetUsageCount.entries()) {
    if (cols.length > 1) {
      ambiguityReasons.push(
        `Multiple headers (${cols.join(', ')}) mapped to canonical field "${field}". Resolve collision before commit.`,
      );
      for (const s of suggestions) {
        if (s.targetField === field) {
          s.targetField = null;
          s.confidence = 0.5;
          s.ambiguousCandidates = [field];
        }
      }
    }
  }

  return {
    suggestions,
    requiresUserConfirmation: ambiguityReasons.length > 0,
    ambiguityReasons,
  };
}
