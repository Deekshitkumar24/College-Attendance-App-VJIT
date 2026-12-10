import type {
  DateOrderPreference,
  DuplicateInFilePolicy,
  ExistingStudentPolicy,
  ImportCanonicalField,
  ImportRowActionKind,
} from '@attendpro/shared';
import { ciKey, normalizeIdentifierPreserveLeadingZeros } from '../structure/identifiers.js';
import { hasFormulaInjectionPrefix, neutralizeFormulaCellForExport } from './formula.js';
import {
  normalizeStudentEmail,
  normalizeStudentPhoneE164,
  normalizeStudentStatus,
  normalizeUnicodeName,
  parseAmbiguousDate,
} from './normalize.js';

export interface SectionLookupEntry {
  sectionId: string;
  sectionCode: string;
  sectionName: string;
  departmentId: string;
  departmentCode: string;
  programmeCode: string;
  programmeName: string;
  academicYearLabel: string;
  semesterLabel: string;
  semesterNumber: number;
  semesterStartYmd: string;
  semesterEndYmd: string;
  archived: boolean;
}

export interface ExistingStudentSnapshot {
  studentId: string;
  userId: string | null;
  admissionNo: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'GRADUATED' | 'WITHDRAWN';
  activeEnrolmentId: string | null;
  activeSectionId: string | null;
  activeRollNoInSection: string | null;
  activeEffectiveFromYmd: string | null;
  parentName: string | null;
  parentPhone: string | null;
}

export interface RawSheetCell {
  rawValue: string;
  missingFormulaCache?: boolean;
}

export interface RawSheetRowInput {
  rowNumber: number;
  cells: Record<string, RawSheetCell>;
}

export interface ImportRowValidationIssue {
  sheet: string;
  row: number;
  column: string;
  value: string;
  problem: string;
  suggestedFix: string;
  severity: 'ERROR' | 'WARNING';
}

export interface ExportedErrorWorkbookRow {
  sheet: string;
  row: number;
  column: string;
  value: string;
  problem: string;
  suggestedFix: string;
  originalRowData: string;
}

export interface StagedImportRowPlan {
  rowNumber: number;
  actionKind: ImportRowActionKind;
  studentId: string | null;
  enrolmentId: string | null;
  admissionNo: string;
  rollNoInSection: string;
  sectionId: string;
  departmentId: string;
  beforeSnapshot: Record<string, unknown> | null;
  afterSnapshot: {
    admissionNo: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    status: 'ACTIVE' | 'INACTIVE' | 'GRADUATED' | 'WITHDRAWN';
    sectionId: string;
    rollNoInSection: string;
    effectiveFrom: string;
    parentName: string | null;
    parentPhone: string | null;
    batchGroup: string | null;
    updatedFields?: string[];
  } | null;
  issues: ImportRowValidationIssue[];
  formulaInjectionFlagged: boolean;
}

export interface BatchValidationSummary {
  totalRows: number;
  createCount: number;
  updateCount: number;
  noopCount: number;
  rejectedCount: number;
  warningCount: number;
  stagedRows: StagedImportRowPlan[];
  errorWorkbookRows: ExportedErrorWorkbookRow[];
}

export interface ValidateRosterInput {
  sheetName: string;
  rows: readonly RawSheetRowInput[];
  columnMap: ReadonlyArray<{ sourceHeader: string; targetField: ImportCanonicalField | null }>;
  sections: readonly SectionLookupEntry[];
  existingStudents: readonly ExistingStudentSnapshot[];
  existingSectionRollKeys?: ReadonlySet<string>; // key `${sectionId}:${ciKey(rollNo)}` -> occupied by another admissionNo
  existingSectionRollOwners?: ReadonlyMap<string, string>; // key `${sectionId}:${ciKey(rollNo)}` -> ciKey(admissionNo)
  duplicateInFilePolicy: DuplicateInFilePolicy;
  existingStudentPolicy: ExistingStudentPolicy;
  dateOrder?: DateOrderPreference;
  defaultEffectiveFromYmd: string;
}

function normToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function findMatchingSection(
  sections: readonly SectionLookupEntry[],
  deptRaw: string,
  progRaw: string,
  yearRaw: string,
  semRaw: string,
  secRaw: string,
): { section: SectionLookupEntry | null; error?: string } {
  const dept = normToken(deptRaw);
  const prog = normToken(progRaw);
  const sec = normToken(secRaw);
  const yr = normToken(yearRaw);
  const sem = normToken(semRaw);

  const candidates = sections.filter((s) => {
    const deptOk = normToken(s.departmentCode) === dept;
    const progOk = normToken(s.programmeCode) === prog || normToken(s.programmeName) === prog;
    const secOk = normToken(s.sectionCode) === sec || normToken(s.sectionName) === sec;
    const yrOk =
      normToken(s.academicYearLabel) === yr ||
      normToken(s.academicYearLabel).startsWith(yr) ||
      yr === String(s.semesterNumber);
    const semOk = normToken(s.semesterLabel) === sem || String(s.semesterNumber) === sem;
    return deptOk && progOk && secOk && yrOk && semOk;
  });

  if (candidates.length === 0) {
    return {
      section: null,
      error: `No active section matches dept="${deptRaw}", programme="${progRaw}", year="${yearRaw}", sem="${semRaw}", section="${secRaw}".`,
    };
  }
  if (candidates.length > 1) {
    return {
      section: null,
      error: `Multiple sections match target reference (${candidates.map((c) => c.sectionCode).join(', ')}).`,
    };
  }
  const match = candidates[0]!;
  if (match.archived) {
    return { section: null, error: `Section "${match.sectionCode}" is archived.` };
  }
  return { section: match };
}

function formatOriginalRowNeutralized(
  cells: Record<string, RawSheetCell>,
  headers: readonly string[],
): string {
  const parts: string[] = [];
  for (const header of headers) {
    const raw = cells[header]?.rawValue ?? '';
    parts.push(`${neutralizeFormulaCellForExport(header)}=${neutralizeFormulaCellForExport(raw)}`);
  }
  return parts.join('; ');
}

export function validateStudentRosterRows(input: ValidateRosterInput): BatchValidationSummary {
  const fieldToHeader = new Map<ImportCanonicalField, string>();
  const allHeaders: string[] = [];
  for (const entry of input.columnMap) {
    allHeaders.push(entry.sourceHeader);
    if (entry.targetField && !fieldToHeader.has(entry.targetField)) {
      fieldToHeader.set(entry.targetField, entry.sourceHeader);
    }
  }

  const existingByAdm = new Map<string, ExistingStudentSnapshot>();
  for (const st of input.existingStudents) {
    existingByAdm.set(ciKey(st.admissionNo), st);
  }

  const getCell = (row: RawSheetRowInput, field: ImportCanonicalField): RawSheetCell => {
    const header = fieldToHeader.get(field);
    if (!header) {
      return { rawValue: '' };
    }
    return row.cells[header] ?? { rawValue: '' };
  };

  // Pre-scan duplicate admission_no & section+roll_no occurrences inside the file
  const admOccurrences = new Map<string, number[]>();
  for (const row of input.rows) {
    const adm = normalizeIdentifierPreserveLeadingZeros(getCell(row, 'admission_no').rawValue);
    if (adm !== '') {
      const k = ciKey(adm);
      const list = admOccurrences.get(k) ?? [];
      list.push(row.rowNumber);
      admOccurrences.set(k, list);
    }
  }

  const rollOccurrences = new Map<string, number[]>();
  const sectionByRow = new Map<number, SectionLookupEntry | null>();
  for (const row of input.rows) {
    const { section } = findMatchingSection(
      input.sections,
      getCell(row, 'department_code').rawValue,
      getCell(row, 'programme').rawValue,
      getCell(row, 'year').rawValue,
      getCell(row, 'semester').rawValue,
      getCell(row, 'section').rawValue,
    );
    sectionByRow.set(row.rowNumber, section);
    const roll = normalizeIdentifierPreserveLeadingZeros(getCell(row, 'roll_no').rawValue);
    if (section && roll !== '') {
      const rk = `${section.sectionId}:${ciKey(roll)}`;
      const list = rollOccurrences.get(rk) ?? [];
      list.push(row.rowNumber);
      rollOccurrences.set(rk, list);
    }
  }

  const stagedRows: StagedImportRowPlan[] = [];
  const errorWorkbookRows: ExportedErrorWorkbookRow[] = [];
  let createCount = 0;
  let updateCount = 0;
  let noopCount = 0;
  let rejectedCount = 0;
  let warningCount = 0;

  for (const row of input.rows) {
    const issues: ImportRowValidationIssue[] = [];
    let formulaInjectionFlagged = false;

    const addIssue = (
      field: ImportCanonicalField | 'section_ref' | 'formula' | 'date',
      rawVal: string,
      problem: string,
      suggestedFix: string,
      severity: 'ERROR' | 'WARNING' = 'ERROR',
    ) => {
      const colName =
        field === 'section_ref' || field === 'formula' || field === 'date'
          ? field
          : (fieldToHeader.get(field) ?? field);
      issues.push({
        sheet: input.sheetName,
        row: row.rowNumber,
        column: colName,
        value: rawVal,
        problem,
        suggestedFix,
        severity,
      });
      if (severity === 'WARNING') {
        warningCount += 1;
      }
    };

    // Check missing cached formula values & formula prefixes across mapped cells
    for (const entry of input.columnMap) {
      if (!entry.targetField) {
        continue;
      }
      const cell = row.cells[entry.sourceHeader];
      if (!cell) {
        continue;
      }
      if (cell.missingFormulaCache) {
        addIssue(
          entry.targetField,
          cell.rawValue,
          'Formula cell has no cached value; AttendPro never guesses calculated results.',
          'Recalculate and save the workbook with cached values or replace the formula with plain text.',
          'ERROR',
        );
      }
      if (
        entry.targetField !== 'student_phone' &&
        entry.targetField !== 'parent_phone' &&
        hasFormulaInjectionPrefix(cell.rawValue)
      ) {
        formulaInjectionFlagged = true;
        addIssue(
          entry.targetField,
          cell.rawValue,
          'Text begins with formula prefix (=, +, -, @); stored strictly as neutralized text.',
          'Verify this is intentional plain text rather than an injected spreadsheet formula.',
          'WARNING',
        );
      }
    }

    const admissionNo = normalizeIdentifierPreserveLeadingZeros(getCell(row, 'admission_no').rawValue);
    if (!admissionNo) {
      addIssue('admission_no', '', 'Missing required Admission No.', 'Provide unique Admission No.', 'ERROR');
    }

    const rollNo = normalizeIdentifierPreserveLeadingZeros(getCell(row, 'roll_no').rawValue);
    if (!rollNo) {
      addIssue('roll_no', '', 'Missing required Roll No.', 'Provide section Roll No.', 'ERROR');
    }

    const rawFullName = getCell(row, 'full_name').rawValue;
    const rawFirst = getCell(row, 'first_name').rawValue;
    const rawLast = getCell(row, 'last_name').rawValue;
    const combinedName =
      rawFullName.trim() !== ''
        ? normalizeUnicodeName(rawFullName)
        : normalizeUnicodeName(`${rawFirst} ${rawLast}`);

    if (!combinedName) {
      addIssue(
        'full_name',
        '',
        'Missing required student name (Full Name or First + Last Name).',
        'Supply Full Name or both First Name and Last Name.',
        'ERROR',
      );
    }

    const sectionLookup = findMatchingSection(
      input.sections,
      getCell(row, 'department_code').rawValue,
      getCell(row, 'programme').rawValue,
      getCell(row, 'year').rawValue,
      getCell(row, 'semester').rawValue,
      getCell(row, 'section').rawValue,
    );
    if (!sectionLookup.section) {
      addIssue(
        'section',
        getCell(row, 'section').rawValue,
        sectionLookup.error ?? 'Unknown section reference.',
        'Match an active department, programme, year, semester, and section created in M2.',
        'ERROR',
      );
    }

    const emailRes = normalizeStudentEmail(getCell(row, 'email').rawValue);
    if (!emailRes.ok) {
      addIssue('email', getCell(row, 'email').rawValue, emailRes.error!, 'Supply valid email or leave blank.', 'ERROR');
    }

    const studentPhoneRes = normalizeStudentPhoneE164(getCell(row, 'student_phone').rawValue);
    if (!studentPhoneRes.ok) {
      addIssue(
        'student_phone',
        getCell(row, 'student_phone').rawValue,
        studentPhoneRes.error!,
        'Use 10-digit Indian number or +91 E.164 format.',
        'ERROR',
      );
    }

    const parentPhoneRes = normalizeStudentPhoneE164(getCell(row, 'parent_phone').rawValue);
    if (!parentPhoneRes.ok) {
      addIssue(
        'parent_phone',
        getCell(row, 'parent_phone').rawValue,
        parentPhoneRes.error!,
        'Use 10-digit Indian number or +91 E.164 format.',
        'ERROR',
      );
    }

    const statusRes = normalizeStudentStatus(getCell(row, 'status').rawValue);
    if (!statusRes.ok) {
      addIssue(
        'status',
        getCell(row, 'status').rawValue,
        statusRes.error!,
        'Use ACTIVE, INACTIVE, GRADUATED, or WITHDRAWN.',
        'ERROR',
      );
    }

    const defaultDateCheck = parseAmbiguousDate(input.defaultEffectiveFromYmd, input.dateOrder);
    let effectiveFrom = input.defaultEffectiveFromYmd;
    if (defaultDateCheck.kind === 'AMBIGUOUS') {
      addIssue(
        'date',
        defaultDateCheck.raw,
        `Ambiguous date "${defaultDateCheck.raw}" (${defaultDateCheck.dmyCandidate} DD/MM vs ${defaultDateCheck.mdyCandidate} MM/DD).`,
        'Specify DMY or MDY date format explicitly before committing.',
        'ERROR',
      );
    } else if (defaultDateCheck.kind === 'INVALID') {
      addIssue('date', defaultDateCheck.raw, defaultDateCheck.error, 'Use YYYY-MM-DD.', 'ERROR');
    } else if (defaultDateCheck.kind === 'OK') {
      effectiveFrom = defaultDateCheck.ymd;
    }

    // Duplicate Admission No within file check
    if (admissionNo !== '') {
      const occ = admOccurrences.get(ciKey(admissionNo)) ?? [];
      if (occ.length > 1) {
        const keepRow =
          input.duplicateInFilePolicy === 'KEEP_FIRST'
            ? occ[0]
            : input.duplicateInFilePolicy === 'KEEP_LAST'
              ? occ[occ.length - 1]
              : -1;
        if (input.duplicateInFilePolicy === 'FIX_FILE') {
          addIssue(
            'admission_no',
            admissionNo,
            `Duplicate Admission No "${admissionNo}" in file (rows ${occ.join(', ')}).`,
            'Remove duplicate Admission No rows or choose Keep First / Keep Last.',
            'ERROR',
          );
        } else if (row.rowNumber !== keepRow) {
          addIssue(
            'admission_no',
            admissionNo,
            `Superseded duplicate Admission No "${admissionNo}" skipped by ${input.duplicateInFilePolicy} policy.`,
            `Retained row ${keepRow}.`,
            'ERROR',
          );
        }
      }
    }

    // Duplicate Roll No within section check (in-file + DB)
    if (sectionLookup.section && rollNo !== '') {
      const rk = `${sectionLookup.section.sectionId}:${ciKey(rollNo)}`;
      const rOcc = rollOccurrences.get(rk) ?? [];
      if (rOcc.length > 1) {
        const keepRow =
          input.duplicateInFilePolicy === 'KEEP_FIRST'
            ? rOcc[0]
            : input.duplicateInFilePolicy === 'KEEP_LAST'
              ? rOcc[rOcc.length - 1]
              : -1;
        if (input.duplicateInFilePolicy === 'FIX_FILE' || row.rowNumber !== keepRow) {
          addIssue(
            'roll_no',
            rollNo,
            `Duplicate Roll No "${rollNo}" in section "${sectionLookup.section.sectionCode}" (rows ${rOcc.join(', ')}).`,
            'Ensure Roll No is unique within each section.',
            'ERROR',
          );
        }
      } else if (input.existingSectionRollOwners) {
        const existingOwnerAdmCi = input.existingSectionRollOwners.get(rk);
        if (existingOwnerAdmCi && existingOwnerAdmCi !== ciKey(admissionNo)) {
          addIssue(
            'roll_no',
            rollNo,
            `Roll No "${rollNo}" is already assigned in section "${sectionLookup.section.sectionCode}" to a different student.`,
            'Assign an unused Roll No in the target section.',
            'ERROR',
          );
        }
      }
    }

    const hasBlockingError = issues.some((i) => i.severity === 'ERROR');
    if (hasBlockingError || !sectionLookup.section) {
      rejectedCount += 1;
      for (const issue of issues) {
        errorWorkbookRows.push({
          sheet: neutralizeFormulaCellForExport(issue.sheet),
          row: issue.row,
          column: neutralizeFormulaCellForExport(issue.column),
          value: neutralizeFormulaCellForExport(issue.value),
          problem: neutralizeFormulaCellForExport(issue.problem),
          suggestedFix: neutralizeFormulaCellForExport(issue.suggestedFix),
          originalRowData: formatOriginalRowNeutralized(row.cells, allHeaders),
        });
      }
      stagedRows.push({
        rowNumber: row.rowNumber,
        actionKind: 'REJECTED',
        studentId: null,
        enrolmentId: null,
        admissionNo,
        rollNoInSection: rollNo,
        sectionId: sectionLookup.section?.sectionId ?? '',
        departmentId: sectionLookup.section?.departmentId ?? '',
        beforeSnapshot: null,
        afterSnapshot: null,
        issues,
        formulaInjectionFlagged,
      });
      continue;
    }

    const sec = sectionLookup.section;
    const rawParentName = getCell(row, 'parent_name').rawValue;
    const parentNameNormalized = rawParentName.trim() !== '' ? normalizeUnicodeName(rawParentName) : null;
    const batchGroupRaw = getCell(row, 'batch_group').rawValue.trim();

    const existing = existingByAdm.get(ciKey(admissionNo));
    if (!existing) {
      createCount += 1;
      stagedRows.push({
        rowNumber: row.rowNumber,
        actionKind: 'CREATE',
        studentId: null,
        enrolmentId: null,
        admissionNo,
        rollNoInSection: rollNo,
        sectionId: sec.sectionId,
        departmentId: sec.departmentId,
        beforeSnapshot: null,
        afterSnapshot: {
          admissionNo,
          fullName: combinedName,
          email: emailRes.value,
          phone: studentPhoneRes.value,
          status: statusRes.value,
          sectionId: sec.sectionId,
          rollNoInSection: rollNo,
          effectiveFrom,
          parentName: parentNameNormalized,
          parentPhone: parentPhoneRes.value,
          batchGroup: batchGroupRaw || null,
        },
        issues,
        formulaInjectionFlagged,
      });
      continue;
    }

    // Existing match found by case-insensitive admission_no (never mutate admissionNo)
    if (input.existingStudentPolicy === 'SKIP') {
      noopCount += 1;
      stagedRows.push({
        rowNumber: row.rowNumber,
        actionKind: 'NOOP',
        studentId: existing.studentId,
        enrolmentId: existing.activeEnrolmentId,
        admissionNo: existing.admissionNo,
        rollNoInSection: rollNo,
        sectionId: sec.sectionId,
        departmentId: sec.departmentId,
        beforeSnapshot: null,
        afterSnapshot: null,
        issues,
        formulaInjectionFlagged,
      });
      continue;
    }

    // Compare only mapped fields on existing record
    const mappedSet = new Set(input.columnMap.map((c) => c.targetField).filter(Boolean));
    const nextFullName =
      mappedSet.has('full_name') || mappedSet.has('first_name') || mappedSet.has('last_name')
        ? combinedName
        : existing.fullName;
    const nextEmail = mappedSet.has('email') ? emailRes.value : existing.email;
    const nextPhone = mappedSet.has('student_phone') ? studentPhoneRes.value : existing.phone;
    const nextStatus = mappedSet.has('status') ? statusRes.value : existing.status;
    const nextParentName = mappedSet.has('parent_name') ? parentNameNormalized : existing.parentName;
    const nextParentPhone = mappedSet.has('parent_phone') ? parentPhoneRes.value : existing.parentPhone;
    const nextRollNo =
      mappedSet.has('roll_no') && existing.activeSectionId === sec.sectionId
        ? rollNo
        : existing.activeRollNoInSection ?? rollNo;

    const changedFields: string[] = [];
    if (nextFullName !== existing.fullName) changedFields.push('fullName');
    if (nextEmail !== existing.email) changedFields.push('email');
    if (nextPhone !== existing.phone) changedFields.push('phone');
    if (nextStatus !== existing.status) changedFields.push('status');
    if (nextParentName !== existing.parentName) changedFields.push('parentName');
    if (nextParentPhone !== existing.parentPhone) changedFields.push('parentPhone');
    if (existing.activeSectionId === sec.sectionId && nextRollNo !== existing.activeRollNoInSection) {
      changedFields.push('rollNoInSection');
    }

    if (changedFields.length === 0) {
      noopCount += 1;
      stagedRows.push({
        rowNumber: row.rowNumber,
        actionKind: 'NOOP',
        studentId: existing.studentId,
        enrolmentId: existing.activeEnrolmentId,
        admissionNo: existing.admissionNo,
        rollNoInSection: nextRollNo,
        sectionId: sec.sectionId,
        departmentId: sec.departmentId,
        beforeSnapshot: null,
        afterSnapshot: null,
        issues,
        formulaInjectionFlagged,
      });
    } else {
      updateCount += 1;
      stagedRows.push({
        rowNumber: row.rowNumber,
        actionKind: 'UPDATE',
        studentId: existing.studentId,
        enrolmentId: existing.activeEnrolmentId,
        admissionNo: existing.admissionNo,
        rollNoInSection: nextRollNo,
        sectionId: sec.sectionId,
        departmentId: sec.departmentId,
        beforeSnapshot: {
          admissionNo: existing.admissionNo,
          userId: existing.userId,
          fullName: existing.fullName,
          email: existing.email,
          phone: existing.phone,
          status: existing.status,
          enrolmentId: existing.activeEnrolmentId,
          sectionId: existing.activeSectionId,
          rollNoInSection: existing.activeRollNoInSection,
          parentName: existing.parentName,
          parentPhone: existing.parentPhone,
        },
        afterSnapshot: {
          admissionNo: existing.admissionNo,
          fullName: nextFullName,
          email: nextEmail,
          phone: nextPhone,
          status: nextStatus,
          sectionId: existing.activeSectionId ?? sec.sectionId,
          rollNoInSection: nextRollNo,
          effectiveFrom: existing.activeEffectiveFromYmd ?? effectiveFrom,
          parentName: nextParentName,
          parentPhone: nextParentPhone,
          batchGroup: batchGroupRaw || null,
          updatedFields: changedFields,
        },
        issues,
        formulaInjectionFlagged,
      });
    }
  }

  return {
    totalRows: input.rows.length,
    createCount,
    updateCount,
    noopCount,
    rejectedCount,
    warningCount,
    stagedRows,
    errorWorkbookRows,
  };
}
