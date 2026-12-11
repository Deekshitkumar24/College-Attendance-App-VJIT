import { describe, expect, it } from 'vitest';
import {
  MissingStatusDefinitionError,
  StatusDefinitionAmbiguityError,
  calculateWeightedAttendancePercentage,
  formatAttendancePercentage,
  resolveStatusDefinitionForDate,
  roundHalfUp2,
  validateStatusDefinitionInput,
  type StatusDefinitionRecord,
} from './statuses.js';

describe('M2 Attendance Statuses & Weighted Percentage Domain Logic', () => {
  const lateV1: StatusDefinitionRecord = {
    id: '00000000-0000-4000-8000-000000000001',
    code: 'LATE',
    versionNo: 1,
    label: 'Late',
    countsAs: 'ATTENDED',
    weight: 1.0,
    isSystemLocked: false,
    effectiveFrom: '2026-07-01',
    effectiveTo: '2026-09-01',
  };

  const lateV2: StatusDefinitionRecord = {
    id: '00000000-0000-4000-8000-000000000002',
    code: 'LATE',
    versionNo: 2,
    label: 'Late (Half Weight)',
    countsAs: 'ATTENDED',
    weight: 0.5,
    isSystemLocked: false,
    effectiveFrom: '2026-09-01',
    effectiveTo: null,
  };

  it('validates counts_as and weight bounds (AT-M2-S01)', () => {
    expect(
      validateStatusDefinitionInput({
        code: 'LATE',
        label: 'Late',
        countsAs: 'ATTENDED',
        weight: 0.5,
      }),
    ).toEqual({ valid: true });

    expect(
      validateStatusDefinitionInput({
        code: 'LATE',
        label: 'Late',
        countsAs: 'ATTENDED',
        weight: 1.01,
      }).valid,
    ).toBe(false);

    expect(
      validateStatusDefinitionInput({
        code: 'LATE',
        label: 'Late',
        countsAs: 'ATTENDED',
        weight: -0.01,
      }).valid,
    ).toBe(false);

    expect(
      validateStatusDefinitionInput({
        code: 'EXCUSED',
        label: 'Excused',
        countsAs: 'EXCLUDED',
        weight: 0.5,
      }).valid,
    ).toBe(false);

    expect(
      validateStatusDefinitionInput({
        code: 'NOT_RECORDED',
        label: 'Not Recorded',
        countsAs: 'BLOCKING',
        weight: null,
      }).valid,
    ).toBe(false);
  });

  it('throws loudly on pre-baseline dates and ambiguities without silent fallback (AT-M2-S04)', () => {
    expect(() => resolveStatusDefinitionForDate([lateV1, lateV2], 'LATE', '2026-06-15')).toThrow(
      MissingStatusDefinitionError,
    );

    const overlappingV2: StatusDefinitionRecord = {
      ...lateV2,
      effectiveFrom: '2026-08-15',
    };
    expect(() =>
      resolveStatusDefinitionForDate([lateV1, overlappingV2], 'LATE', '2026-08-20'),
    ).toThrow(StatusDefinitionAmbiguityError);

    expect(resolveStatusDefinitionForDate([lateV1, lateV2], 'LATE', '2026-07-15').id).toBe(
      lateV1.id,
    );
    expect(resolveStatusDefinitionForDate([lateV1, lateV2], 'LATE', '2026-09-01').weight).toBe(
      0.5,
    );
  });

  it('rounds weighted percentage half-up to 2 decimals and formats 0 denominator as N/A (AT-M2-S05)', () => {
    expect(roundHalfUp2(83.335)).toBe(83.34);
    expect(roundHalfUp2(83.334)).toBe(83.33);

    const empty = calculateWeightedAttendancePercentage([
      { countsAs: 'EXCLUDED', weight: null },
      { countsAs: 'BLOCKING', weight: null },
    ]);
    expect(empty.denominator).toBe(0);
    expect(empty.percentage).toBeNull();
    expect(formatAttendancePercentage(empty.percentage)).toBe('N/A');

    const result = calculateWeightedAttendancePercentage([
      { countsAs: 'ATTENDED', weight: 1.0 },
      { countsAs: 'ATTENDED', weight: 1.0 },
      { countsAs: 'ATTENDED', weight: 0.5 },
    ]);
    expect(result.numerator).toBe(2.5);
    expect(result.denominator).toBe(3);
    expect(result.percentage).toBe(83.33);
    expect(formatAttendancePercentage(result.percentage)).toBe('83.33%');
  });
});
