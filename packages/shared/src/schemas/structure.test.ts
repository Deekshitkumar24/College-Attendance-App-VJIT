import { describe, expect, it } from 'vitest';
import { UpdateInstitutionSchema, UpdateStudentSchema } from './structure.js';

describe('M2 Shared Strict Zod Boundary Schemas', () => {
  it('rejects logoStorageKey updates on institution profile while Q-15 is OPEN (AT-M2-02)', () => {
    const parsed = UpdateInstitutionSchema.safeParse({
      institutionName: 'Valid College',
      logoStorageKey: 'logos/evil.png',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects admissionNo updates on student profile patch (AT-M2-U02)', () => {
    const parsed = UpdateStudentSchema.safeParse({
      fullName: 'Valid Name',
      admissionNo: 'NEW99',
    });
    expect(parsed.success).toBe(false);
  });
});
