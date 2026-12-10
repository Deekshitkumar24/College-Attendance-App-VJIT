import { describe, expect, it } from 'vitest';
import {
  autoMapHeaders,
  decodeCsvBytes,
  detectHeaderRow,
  hasFormulaInjectionPrefix,
  neutralizeFormulaCellForExport,
  normalizeStudentPhoneE164,
  normalizeUnicodeName,
  parseAmbiguousDate,
  parseCsvMatrix,
  validateStudentRosterRows,
  type SectionLookupEntry,
} from './index.js';

const SAMPLE_SECTIONS: SectionLookupEntry[] = [
  {
    sectionId: 'sec-cac-a',
    sectionCode: 'CAC-A',
    sectionName: 'CAC Section A',
    departmentId: 'dept-cac',
    departmentCode: 'CAC',
    programmeCode: 'BTECH-CS',
    programmeName: 'B.Tech Computer Science',
    academicYearLabel: '2026-27',
    semesterLabel: 'Sem 1',
    semesterNumber: 1,
    semesterStartYmd: '2026-07-01',
    semesterEndYmd: '2026-12-20',
    archived: false,
  },
];

describe('domain/imports Phase 1 pure modules', () => {
  it('decodes UTF-8 BOM/Indian scripts and falls back to Windows-1252', () => {
    const utf8 = decodeCsvBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('ರಾಮ್,007', 'utf8')]));
    expect(utf8.encoding).toBe('utf-8');
    expect(utf8.text).toBe('ರಾಮ್,007');

    // Windows-1252 byte 0x92 (right single quote) invalid in standalone UTF-8 -> fallback
    const win = decodeCsvBytes(Uint8Array.from([0x4f, 0x92, 0x43, 0x6f, 0x6e, 0x6e, 0x6f, 0x72]));
    expect(win.encoding).toBe('windows-1252');
    expect(win.text).toContain('O');
  });

  it('enforces RFC-4180 CSV parsing and max row ceiling', () => {
    const parsed = parseCsvMatrix('Adm No,Full Name\r\n"00412","Aarav\nKumar"', 10);
    expect(parsed.rows).toEqual([
      ['Adm No', 'Full Name'],
      ['00412', 'Aarav\nKumar'],
    ]);
    expect(() => parseCsvMatrix('a,b\n1,2\n3,4', 2)).toThrow('CSV_ROW_LIMIT_EXCEEDED:2');
  });

  it('neutralizes formula injection prefixes without mutating safe strings', () => {
    expect(hasFormulaInjectionPrefix('=HYPERLINK("http://bad","x")')).toBe(true);
    expect(hasFormulaInjectionPrefix('  +cmd|calc')).toBe(true);
    expect(hasFormulaInjectionPrefix('-2+3')).toBe(true);
    expect(hasFormulaInjectionPrefix('@SUM(A1)')).toBe(true);
    expect(hasFormulaInjectionPrefix('Aarav Rao')).toBe(false);
    expect(neutralizeFormulaCellForExport('=1+1')).toBe("'=1+1");
    expect(neutralizeFormulaCellForExport('00412')).toBe('00412');
  });

  it('detects headers after title banner rows and flags ambiguous Roll/Admission headers', () => {
    const matrix = [
      ['VJIT College Roster Banner'],
      ['Department of CAC — Academic Year 2026-27'],
      ['Adm No', 'Roll No', 'Student Name', 'Dept', 'Programme', 'Year', 'Sem', 'Sec'],
      ['00412', '007', 'Sai Kiran', 'CAC', 'BTECH-CS', '2026-27', '1', 'CAC-A'],
    ];
    const detected = detectHeaderRow(matrix);
    expect(detected.headerRowIndex).toBe(2);
    expect(detected.bannerRowsSkipped).toBe(2);

    const mapped = autoMapHeaders([...detected.headers, 'Parent Email', 'Admission Roll Code']);
    expect(mapped.requiresUserConfirmation).toBe(true);
    expect(mapped.suggestions.find((s) => s.sourceHeader === 'Adm No')?.targetField).toBe('admission_no');
    expect(mapped.suggestions.find((s) => s.sourceHeader === 'Roll No')?.targetField).toBe('roll_no');
    expect(mapped.suggestions.find((s) => s.sourceHeader === 'Parent Email')?.deferredIgnored).toBe(true);
    expect(
      mapped.suggestions.find((s) => s.sourceHeader === 'Admission Roll Code')?.ambiguousCandidates,
    ).toEqual(['admission_no', 'roll_no']);
  });

  it('normalizes Unicode names, +91 E.164 phones, and flags ambiguous 04/05/2026 dates', () => {
    expect(normalizeUnicodeName('  सीता   రామ్  ')).toBe('सीता రామ్');
    expect(normalizeStudentPhoneE164('98765-43210')).toEqual({ ok: true, value: '+919876543210' });
    expect(normalizeStudentPhoneE164('09876543210')).toEqual({ ok: true, value: '+919876543210' });
    expect(normalizeStudentPhoneE164('123')).toMatchObject({ ok: false });

    const amb = parseAmbiguousDate('04/05/2026');
    expect(amb).toEqual({
      kind: 'AMBIGUOUS',
      dmyCandidate: '2026-05-04',
      mdyCandidate: '2026-04-05',
      raw: '04/05/2026',
    });
    expect(parseAmbiguousDate('04/05/2026', 'DMY')).toEqual({ kind: 'OK', ymd: '2026-05-04' });
  });

  it('validates leading zeros, case-insensitive duplicates, missing formula cache, UPDATE vs NOOP, and neutralized error workbook rows', () => {
    const summary = validateStudentRosterRows({
      sheetName: 'Roster',
      rows: [
        {
          rowNumber: 4,
          cells: {
            'Adm No': { rawValue: '  00412 ' },
            'Roll No': { rawValue: '007' },
            'Student Name': { rawValue: '=HYPERLINK("x","Aarav")' },
            Mobile: { rawValue: '9876543210' },
            Dept: { rawValue: 'CAC' },
            Programme: { rawValue: 'BTECH-CS' },
            Year: { rawValue: '2026-27' },
            Sem: { rawValue: '1' },
            Sec: { rawValue: 'CAC-A' },
          },
        },
        {
          rowNumber: 5,
          cells: {
            'Adm No': { rawValue: 'CsE-09' },
            'Roll No': { rawValue: '008' },
            'Student Name': { rawValue: 'Old Cached', missingFormulaCache: true },
            Mobile: { rawValue: '' },
            Dept: { rawValue: 'CAC' },
            Programme: { rawValue: 'BTECH-CS' },
            Year: { rawValue: '2026-27' },
            Sem: { rawValue: '1' },
            Sec: { rawValue: 'CAC-A' },
          },
        },
      ],
      columnMap: [
        { sourceHeader: 'Adm No', targetField: 'admission_no' },
        { sourceHeader: 'Roll No', targetField: 'roll_no' },
        { sourceHeader: 'Student Name', targetField: 'full_name' },
        { sourceHeader: 'Mobile', targetField: 'student_phone' },
        { sourceHeader: 'Dept', targetField: 'department_code' },
        { sourceHeader: 'Programme', targetField: 'programme' },
        { sourceHeader: 'Year', targetField: 'year' },
        { sourceHeader: 'Sem', targetField: 'semester' },
        { sourceHeader: 'Sec', targetField: 'section' },
      ],
      sections: SAMPLE_SECTIONS,
      existingStudents: [],
      duplicateInFilePolicy: 'FIX_FILE',
      existingStudentPolicy: 'UPDATE_MAPPED',
      defaultEffectiveFromYmd: '2026-07-01',
    });

    expect(summary.createCount).toBe(1);
    expect(summary.rejectedCount).toBe(1);
    expect(summary.stagedRows[0]!.admissionNo).toBe('00412');
    expect(summary.stagedRows[0]!.rollNoInSection).toBe('007');
    expect(summary.stagedRows[0]!.formulaInjectionFlagged).toBe(true);
    expect(summary.stagedRows[0]!.afterSnapshot?.phone).toBe('+919876543210');
    expect(summary.errorWorkbookRows[0]!.problem).toContain('no cached value');

    // Re-importing same stored values produces NOOP ("no changes")
    const noopRun = validateStudentRosterRows({
      sheetName: 'Roster',
      rows: [
        {
          rowNumber: 2,
          cells: {
            'Adm No': { rawValue: 'cse-09' },
            'Roll No': { rawValue: '008' },
            'Student Name': { rawValue: 'Meera Nair' },
            Dept: { rawValue: 'CAC' },
            Programme: { rawValue: 'BTECH-CS' },
            Year: { rawValue: '2026-27' },
            Sem: { rawValue: '1' },
            Sec: { rawValue: 'CAC-A' },
          },
        },
      ],
      columnMap: [
        { sourceHeader: 'Adm No', targetField: 'admission_no' },
        { sourceHeader: 'Roll No', targetField: 'roll_no' },
        { sourceHeader: 'Student Name', targetField: 'full_name' },
        { sourceHeader: 'Dept', targetField: 'department_code' },
        { sourceHeader: 'Programme', targetField: 'programme' },
        { sourceHeader: 'Year', targetField: 'year' },
        { sourceHeader: 'Sem', targetField: 'semester' },
        { sourceHeader: 'Sec', targetField: 'section' },
      ],
      sections: SAMPLE_SECTIONS,
      existingStudents: [
        {
          studentId: 'st-1',
          userId: null,
          admissionNo: 'CsE-09',
          fullName: 'Meera Nair',
          email: null,
          phone: null,
          status: 'ACTIVE',
          activeEnrolmentId: 'enr-1',
          activeSectionId: 'sec-cac-a',
          activeRollNoInSection: '008',
          activeEffectiveFromYmd: '2026-07-01',
          parentName: null,
          parentPhone: null,
        },
      ],
      duplicateInFilePolicy: 'FIX_FILE',
      existingStudentPolicy: 'UPDATE_MAPPED',
      defaultEffectiveFromYmd: '2026-07-01',
    });
    expect(noopRun.noopCount).toBe(1);
    expect(noopRun.updateCount).toBe(0);
  });
});
