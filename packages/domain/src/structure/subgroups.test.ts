import { describe, expect, it } from 'vitest';
import {
  classifySubgroup,
  compareRollNumbers,
  validateSubgroupConfig,
} from './subgroups.js';
import { ciKey, getUtcDateString, normalizeIdentifierPreserveLeadingZeros } from './identifiers.js';

describe('M2 Subgroups & Identifier Normalization Domain Logic', () => {
  it('preserves leading zeros and trims whitespace without uppercasing raw display value (AT-M2-U01 / U03)', () => {
    expect(normalizeIdentifierPreserveLeadingZeros('  007  ')).toBe('007');
    expect(normalizeIdentifierPreserveLeadingZeros('  AbC0042 ')).toBe('AbC0042');
    expect(ciKey('  ADM0042 ')).toBe('adm0042');
    expect(getUtcDateString(new Date('2026-07-01T23:59:59Z'))).toBe('2026-07-01');
  });

  it('rejects overlapping ROLL_RANGE intervals and classifies leading-zero rolls (AT-M2-10)', () => {
    expect(compareRollNumbers('007', '060')).toBeLessThan(0);
    expect(
      validateSubgroupConfig({
        mode: 'ROLL_RANGE',
        batchAStart: '001',
        batchAEnd: '060',
        batchBStart: '061',
        batchBEnd: '120',
      }).valid,
    ).toBe(true);

    expect(
      validateSubgroupConfig({
        mode: 'ROLL_RANGE',
        batchAStart: '001',
        batchAEnd: '060',
        batchBStart: '050',
        batchBEnd: '070',
      }).valid,
    ).toBe(false);

    const cfg = {
      mode: 'ROLL_RANGE' as const,
      batchAStart: '001',
      batchAEnd: '060',
      batchBStart: '061',
      batchBEnd: '120',
    };
    expect(classifySubgroup(cfg, '007')).toBe('BATCH_A');
    expect(classifySubgroup(cfg, '075')).toBe('BATCH_B');
    expect(classifySubgroup(cfg, '999')).toBeNull();
  });

  it('validates and classifies IMPORT_COLUMN mode (AT-M2-11)', () => {
    expect(
      validateSubgroupConfig({
        mode: 'IMPORT_COLUMN',
        importColumnName: 'batch',
        batchAValue: 'A',
        batchBValue: 'A',
      }).valid,
    ).toBe(false);

    const cfg = {
      mode: 'IMPORT_COLUMN' as const,
      importColumnName: 'batch',
      batchAValue: 'A',
      batchBValue: 'B',
    };
    expect(classifySubgroup(cfg, 'a')).toBe('BATCH_A');
    expect(classifySubgroup(cfg, 'B')).toBe('BATCH_B');
  });
});
