import { ciKey, normalizeIdentifierPreserveLeadingZeros } from './identifiers.js';

export type SubgroupMode = 'ROLL_RANGE' | 'IMPORT_COLUMN';
export type SubgroupBatch = 'BATCH_A' | 'BATCH_B';

export interface RollRangeSubgroupConfig {
  mode: 'ROLL_RANGE';
  batchAStart: string;
  batchAEnd: string;
  batchBStart: string;
  batchBEnd: string;
}

export interface ImportColumnSubgroupConfig {
  mode: 'IMPORT_COLUMN';
  importColumnName: string;
  batchAValue: string;
  batchBValue: string;
}

export type SubgroupConfigInput = RollRangeSubgroupConfig | ImportColumnSubgroupConfig;

/**
 * Compares section roll strings: uses exact numeric order when both are pure ASCII digits
 * (preserving leading zeros verbatim in storage) and natural case-insensitive string order otherwise.
 */
export function compareRollNumbers(a: string, b: string): number {
  const cleanA = normalizeIdentifierPreserveLeadingZeros(a);
  const cleanB = normalizeIdentifierPreserveLeadingZeros(b);
  const digitsOnly = /^\d+$/;
  if (digitsOnly.test(cleanA) && digitsOnly.test(cleanB)) {
    const bigA = BigInt(cleanA);
    const bigB = BigInt(cleanB);
    if (bigA < bigB) return -1;
    if (bigA > bigB) return 1;
    return 0;
  }
  return cleanA.localeCompare(cleanB, 'en', { numeric: true, sensitivity: 'base' });
}

export function validateSubgroupConfig(
  cfg: SubgroupConfigInput,
): { valid: true } | { valid: false; reason: string } {
  if (cfg.mode === 'ROLL_RANGE') {
    const aStart = normalizeIdentifierPreserveLeadingZeros(cfg.batchAStart);
    const aEnd = normalizeIdentifierPreserveLeadingZeros(cfg.batchAEnd);
    const bStart = normalizeIdentifierPreserveLeadingZeros(cfg.batchBStart);
    const bEnd = normalizeIdentifierPreserveLeadingZeros(cfg.batchBEnd);

    if (!aStart || !aEnd || !bStart || !bEnd) {
      return { valid: false, reason: 'All Batch A and Batch B range bounds are required.' };
    }
    if (compareRollNumbers(aStart, aEnd) > 0) {
      return { valid: false, reason: 'Batch A start roll must be <= Batch A end roll.' };
    }
    if (compareRollNumbers(bStart, bEnd) > 0) {
      return { valid: false, reason: 'Batch B start roll must be <= Batch B end roll.' };
    }
    const disjoint = compareRollNumbers(aEnd, bStart) < 0 || compareRollNumbers(bEnd, aStart) < 0;
    if (!disjoint) {
      return { valid: false, reason: 'Batch A and Batch B roll ranges must not overlap.' };
    }
    return { valid: true };
  }

  const col = normalizeIdentifierPreserveLeadingZeros(cfg.importColumnName);
  const aVal = normalizeIdentifierPreserveLeadingZeros(cfg.batchAValue);
  const bVal = normalizeIdentifierPreserveLeadingZeros(cfg.batchBValue);
  if (!col || !aVal || !bVal) {
    return { valid: false, reason: 'Import column name and Batch A/B values are required.' };
  }
  if (ciKey(aVal) === ciKey(bVal)) {
    return { valid: false, reason: 'Batch A and Batch B column values must be distinct.' };
  }
  return { valid: true };
}

export function classifySubgroup(
  cfg: SubgroupConfigInput,
  rollOrImportValue: string,
): SubgroupBatch | null {
  const clean = normalizeIdentifierPreserveLeadingZeros(rollOrImportValue);
  if (!clean) {
    return null;
  }

  if (cfg.mode === 'ROLL_RANGE') {
    if (
      compareRollNumbers(clean, cfg.batchAStart) >= 0 &&
      compareRollNumbers(clean, cfg.batchAEnd) <= 0
    ) {
      return 'BATCH_A';
    }
    if (
      compareRollNumbers(clean, cfg.batchBStart) >= 0 &&
      compareRollNumbers(clean, cfg.batchBEnd) <= 0
    ) {
      return 'BATCH_B';
    }
    return null;
  }

  if (ciKey(clean) === ciKey(cfg.batchAValue)) {
    return 'BATCH_A';
  }
  if (ciKey(clean) === ciKey(cfg.batchBValue)) {
    return 'BATCH_B';
  }
  return null;
}
