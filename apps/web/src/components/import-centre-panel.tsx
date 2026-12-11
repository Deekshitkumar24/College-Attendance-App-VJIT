'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  DateOrderPreference,
  DuplicateInFilePolicy,
  ExistingStudentPolicy,
  ImportCanonicalField,
  ImportJobStatus,
  ImportScanStatus,
} from '@attendpro/shared';
import { ApiError, API_BASE, apiRequest, apiUploadForm, type AuthMeResponse } from '../lib/api-client';

const CANONICAL_OPTIONS: ReadonlyArray<{ value: ImportCanonicalField; label: string }> = [
  { value: 'admission_no', label: 'Admission No (Required Unique Key)' },
  { value: 'roll_no', label: 'Roll No (Required Section Label)' },
  { value: 'full_name', label: 'Full Name' },
  { value: 'first_name', label: 'First Name' },
  { value: 'last_name', label: 'Last Name' },
  { value: 'department_code', label: 'Department Code (Required)' },
  { value: 'programme', label: 'Programme / Course (Required)' },
  { value: 'year', label: 'Academic Year (Required)' },
  { value: 'semester', label: 'Semester (Required)' },
  { value: 'section', label: 'Section (Required)' },
  { value: 'email', label: 'Student Email' },
  { value: 'student_phone', label: 'Student Mobile (+91)' },
  { value: 'parent_name', label: 'Parent / Guardian Name' },
  { value: 'parent_phone', label: 'Parent / Guardian Mobile (+91)' },
  { value: 'batch_group', label: 'Batch / Subgroup Label' },
  { value: 'status', label: 'Student Status (ACTIVE/INACTIVE)' },
];

interface ImportJobDto {
  id: string;
  departmentId: string | null;
  sectionId: string | null;
  sourceFilename: string;
  status: ImportJobStatus;
  scanStatus: ImportScanStatus;
  autoRecoveryAllowed: boolean;
  manualRecoveryAllowed: boolean;
  autoScanAttempts: number;
  manualRescanCount: number;
  lastScanErrorCode: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  sheetName: string | null;
  headerRowIndex: number | null;
  batchSize: number;
  totalRows: number;
  createCount: number;
  updateCount: number;
  noopCount: number;
  rejectedCount: number;
  appliedCreateCount: number;
  appliedUpdateCount: number;
  rolledBackRowCount: number;
  hasErrorWorkbook: boolean;
  commitKeyReserved: boolean;
  scanRecoveryDeadlineAt: string | null;
  commitRecoveryDeadlineAt: string | null;
  rollbackDeadlineAt: string | null;
  createdAt: string;
}

interface InspectResponse {
  jobId: string;
  sheets: Array<{ name: string; state: string; selectedByDefault: boolean; rowCount: number }>;
  defaultSheetName: string;
  headerRowIndex: number;
  bannerRowsSkipped: number;
  headers: string[];
  mappingSuggestions: Array<{
    sourceHeader: string;
    targetField: ImportCanonicalField | null;
    confidence: number;
    ambiguousCandidates: ImportCanonicalField[];
    deferredIgnored: boolean;
  }>;
  requiresUserConfirmation: boolean;
  ambiguityReasons: string[];
}

interface StagedSampleRow {
  id?: string;
  rowNumber: number;
  actionKind: string;
  commitOutcome?: string;
  admissionNo: string;
  rollNoInSection: string;
  formulaInjectionFlagged?: boolean;
  issues?: Array<{ column: string; problem: string; severity: string }>;
  issuesJson?: Array<{ column: string; problem: string; severity: string }>;
}

interface DepartmentOption {
  id: string;
  code: string;
  name: string;
}

interface SectionOption {
  id: string;
  departmentId: string;
  code: string;
  name: string;
}

interface MappingTemplateOption {
  id: string;
  templateName: string;
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `key-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export function ImportCentrePanel({ auth }: { auth: AuthMeResponse }) {
  const [jobs, setJobs] = useState<ImportJobDto[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [templates, setTemplates] = useState<MappingTemplateOption[]>([]);

  const [selectedJob, setSelectedJob] = useState<ImportJobDto | null>(null);
  const [sampleRows, setSampleRows] = useState<StagedSampleRow[]>([]);
  const [inspectData, setInspectData] = useState<InspectResponse | null>(null);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [columnMap, setColumnMap] = useState<
    Array<{ sourceHeader: string; targetField: ImportCanonicalField | null }>
  >([]);
  const [dupPolicy, setDupPolicy] = useState<DuplicateInFilePolicy>('FIX_FILE');
  const [existingPolicy, setExistingPolicy] = useState<ExistingStudentPolicy>('SKIP');
  const [dateOrder, setDateOrder] = useState<'' | DateOrderPreference>('');
  const [saveTemplateName, setSaveTemplateName] = useState('');

  // Upload form
  const [uploadFileObj, setUploadFileObj] = useState<File | null>(null);
  const [uploadDeptId, setUploadDeptId] = useState('');
  const [uploadSectionId, setUploadSectionId] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');

  // Action confirmations
  const [rollbackReason, setRollbackReason] = useState('');
  const [rollbackConfirmed, setRollbackConfirmed] = useState(false);
  const [inviteOptInConfirmed, setInviteOptInConfirmed] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const isAdmin = auth.activeRole === 'MAIN_ADMIN';
  const canManualRescan = auth.activeRole === 'MAIN_ADMIN' || auth.activeRole === 'HOD';
  const canRollbackRole =
    auth.activeRole === 'MAIN_ADMIN' ||
    auth.activeRole === 'HOD' ||
    auth.activeRole === 'INCHARGE';

  const loadWorkspace = useCallback(async (focusJobId?: string) => {
    setLoading(true);
    setOffline(false);
    try {
      const [jobList, deptList, secList, tplList] = await Promise.all([
        apiRequest<ImportJobDto[]>('/imports'),
        apiRequest<DepartmentOption[]>('/departments').catch(() => [] as DepartmentOption[]),
        apiRequest<SectionOption[]>('/sections').catch(() => [] as SectionOption[]),
        apiRequest<MappingTemplateOption[]>('/imports/mappings').catch(() => [] as MappingTemplateOption[]),
      ]);
      setJobs(jobList);
      setDepartments(deptList);
      setSections(secList);
      setTemplates(tplList);

      const targetId = focusJobId ?? jobList[0]?.id;
      if (targetId) {
        const detail = await apiRequest<{ job: ImportJobDto; sampleRows: StagedSampleRow[] }>(
          `/imports/${targetId}`,
        );
        setSelectedJob(detail.job);
        setSampleRows(detail.sampleRows);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'OFFLINE') {
        setOffline(true);
      } else {
        setBanner({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Unable to load Import Centre.',
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleSelectJob = async (jobId: string) => {
    setBusyAction('select');
    setBanner(null);
    setInspectData(null);
    setRollbackConfirmed(false);
    setRollbackReason('');
    setInviteOptInConfirmed(false);
    try {
      const detail = await apiRequest<{ job: ImportJobDto; sampleRows: StagedSampleRow[] }>(
        `/imports/${jobId}`,
      );
      setSelectedJob(detail.job);
      setSampleRows(detail.sampleRows);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to load job.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFileObj) {
      setBanner({ kind: 'error', text: 'Select a .xlsx, .xls, or .csv student roster file first.' });
      return;
    }
    setBusyAction('upload');
    setBanner(null);
    try {
      const fd = new FormData();
      fd.append('file', uploadFileObj);
      if (uploadDeptId) fd.append('departmentId', uploadDeptId);
      if (uploadSectionId) fd.append('sectionId', uploadSectionId);
      if (selectedTemplateId) fd.append('mappingId', selectedTemplateId);

      const res = await apiUploadForm<{ deduplicated: boolean; job: ImportJobDto }>(
        '/imports/upload',
        fd,
      );
      setInspectData(null);
      setBanner({
        kind: res.job.scanStatus === 'SCAN_UNAVAILABLE' ? 'error' : 'success',
        text: res.deduplicated
          ? `Identical upload matched active job (${res.job.status}).`
          : `Uploaded "${res.job.sourceFilename}". Status: ${res.job.status} (Scan: ${res.job.scanStatus}).`,
      });
      await loadWorkspace(res.job.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleInspect = async () => {
    if (!selectedJob) return;
    setBusyAction('inspect');
    setBanner(null);
    try {
      const inspected = await apiRequest<InspectResponse>(`/imports/${selectedJob.id}/inspect`, {
        method: 'POST',
      });
      setInspectData(inspected);
      setSelectedSheet(inspected.defaultSheetName);
      setColumnMap(
        inspected.mappingSuggestions.map((s) => ({
          sourceHeader: s.sourceHeader,
          targetField: s.targetField,
        })),
      );
      setBanner({
        kind: inspected.requiresUserConfirmation ? 'error' : 'success',
        text: inspected.requiresUserConfirmation
          ? `Resolve ambiguous header mapping (${inspected.ambiguityReasons.join(' ')})`
          : `Detected ${inspected.sheets.length} sheet(s) and ${inspected.headers.length} columns on row ${inspected.headerRowIndex + 1}.`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Inspection failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleValidate = async () => {
    if (!selectedJob) return;
    setBusyAction('validate');
    setBanner(null);
    try {
      const res = await apiRequest<{
        job: ImportJobDto;
        summary: {
          totalRows: number;
          createCount: number;
          updateCount: number;
          noopCount: number;
          rejectedCount: number;
        };
        sampleRows: StagedSampleRow[];
      }>(`/imports/${selectedJob.id}/validate`, {
        method: 'POST',
        body: {
          sheetName: selectedSheet || undefined,
          headerRowIndex: inspectData?.headerRowIndex,
          columnMap: columnMap.length > 0 ? columnMap : undefined,
          duplicateInFilePolicy: dupPolicy,
          existingStudentPolicy: existingPolicy,
          dateOrder: dateOrder || undefined,
          saveTemplateName: saveTemplateName.trim() || undefined,
        },
      });
      setSelectedJob(res.job);
      setSampleRows(res.sampleRows);
      setBanner({
        kind: res.summary.rejectedCount > 0 ? 'error' : 'success',
        text: `Validation finished: ${res.summary.createCount} create, ${res.summary.updateCount} update, ${res.summary.noopCount} unchanged, ${res.summary.rejectedCount} rejected.`,
      });
      await loadWorkspace(selectedJob.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Validation failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCommit = async () => {
    if (!selectedJob) return;
    setBusyAction('commit');
    setBanner(null);
    try {
      const res = await apiRequest<{ replayed: boolean; job: ImportJobDto }>(
        `/imports/${selectedJob.id}/commit`,
        {
          method: 'POST',
          body: {
            commitIdempotencyKey: makeUuid(),
            batchSize: 250,
          },
        },
      );
      setBanner({
        kind: res.job.status === 'COMPLETED' ? 'success' : 'error',
        text: `Commit finished with status ${res.job.status}: ${res.job.appliedCreateCount} created, ${res.job.appliedUpdateCount} updated.`,
      });
      await loadWorkspace(selectedJob.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Commit failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryCommit = async () => {
    if (!selectedJob) return;
    setBusyAction('retry-commit');
    setBanner(null);
    try {
      const res = await apiRequest<{ job: ImportJobDto }>(`/imports/${selectedJob.id}/retry-commit`, {
        method: 'POST',
      });
      setBanner({ kind: 'success', text: `Retry result: ${res.job.status}.` });
      await loadWorkspace(selectedJob.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Retry failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualRescan = async () => {
    if (!selectedJob) return;
    setBusyAction('rescan');
    setBanner(null);
    try {
      const res = await apiRequest<{ job: ImportJobDto }>(`/imports/${selectedJob.id}/rescan`, {
        method: 'POST',
      });
      setBanner({
        kind: res.job.scanStatus === 'SCAN_PASSED' ? 'success' : 'error',
        text: `Manual rescan outcome: ${res.job.status} (Scan: ${res.job.scanStatus}).`,
      });
      await loadWorkspace(selectedJob.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Manual rescan failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRollback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob || !rollbackConfirmed) return;
    setBusyAction('rollback');
    setBanner(null);
    try {
      const res = await apiRequest<{
        deletedStudents: number;
        restoredStudents: number;
        job: ImportJobDto;
      }>(`/imports/${selectedJob.id}/rollback`, {
        method: 'POST',
        body: { reason: rollbackReason.trim() },
      });
      setRollbackConfirmed(false);
      setRollbackReason('');
      setBanner({
        kind: 'success',
        text: `Whole-job rollback completed: ${res.deletedStudents} deleted, ${res.restoredStudents} restored.`,
      });
      await loadWorkspace(selectedJob.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Rollback blocked.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerInvites = async () => {
    if (!selectedJob || !inviteOptInConfirmed) return;
    setBusyAction('invites');
    setBanner(null);
    try {
      const res = await apiRequest<{ provisionedCount: number; emailedCount: number }>(
        `/imports/${selectedJob.id}/trigger-invites`,
        {
          method: 'POST',
          body: { confirmOptIn: true },
        },
      );
      setInviteOptInConfirmed(false);
      setBanner({
        kind: 'success',
        text: `Provisioned ${res.provisionedCount} student account(s); emailed ${res.emailedCount} activation link(s).`,
      });
      await loadWorkspace(selectedJob.id);
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Invite trigger failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="space-y-6" aria-label="Student Roster Import Centre">
      {offline ? (
        <div role="alert" className="rounded-lg border border-amber-600 bg-amber-950/60 p-4 text-sm text-amber-100">
          Network connection unavailable. Reconnect before uploading or committing student rosters.
        </div>
      ) : null}

      {banner ? (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border p-3 text-sm ${
            banner.kind === 'error'
              ? 'border-rose-600 bg-rose-950/70 text-rose-100'
              : 'border-emerald-600 bg-emerald-950/70 text-emerald-100'
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      {/* 1. Upload Card */}
      <form
        onSubmit={(e) => void handleUpload(e)}
        className="rounded-xl border border-slate-800 bg-slate-900/90 p-5 space-y-4"
      >
        <div>
          <h2 className="text-lg font-semibold text-white">Upload Student Roster (.xlsx, .xls, .csv)</h2>
          <p className="mt-1 text-xs text-slate-300">
            Limits: max 10 MB, 20,000 rows, 40 sheets. Files are scanned before parsing; macros, zip bombs, and external links are rejected.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label htmlFor="m3-file-input" className="block text-xs font-medium text-slate-200">
              Roster File
            </label>
            <input
              id="m3-file-input"
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => setUploadFileObj(e.target.files?.[0] ?? null)}
              className="mt-1 block w-full min-h-[44px] rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
          </div>

          {departments.length > 0 ? (
            <div>
              <label htmlFor="m3-dept-select" className="block text-xs font-medium text-slate-200">
                Department Scope
              </label>
              <select
                id="m3-dept-select"
                value={uploadDeptId}
                onChange={(e) => setUploadDeptId(e.target.value)}
                className="mt-1 block w-full min-h-[44px] rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              >
                <option value="">All / Derived from Section</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div>
            <label htmlFor="m3-sec-select" className="block text-xs font-medium text-slate-200">
              Section Scope (Optional for Admin/HOD; Required for In-Charge)
            </label>
            <select
              id="m3-sec-select"
              value={uploadSectionId}
              onChange={(e) => setUploadSectionId(e.target.value)}
              className="mt-1 block w-full min-h-[44px] rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            >
              <option value="">Multi-section file</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {templates.length > 0 ? (
            <select
              aria-label="Saved Mapping Template"
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
              className="min-h-[44px] rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            >
              <option value="">Auto-detect column mapping</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.templateName}
                </option>
              ))}
            </select>
          ) : null}

          <button
            type="submit"
            disabled={busyAction !== null}
            className="min-h-[44px] rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
          >
            {busyAction === 'upload' ? 'Uploading & Scanning...' : 'Upload & Run Malware Scan'}
          </button>
        </div>
      </form>

      {/* 2. Active Job Workspace */}
      {loading ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
          Loading Import Centre history...
        </div>
      ) : !selectedJob ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-300">
          No import jobs recorded yet for your scope. Upload a student roster file above to begin.
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-base font-semibold text-white">
                Active Import: {selectedJob.sourceFilename}
              </h3>
              <p className="mt-1 text-xs text-slate-300">
                Job ID: <code className="text-sky-300">{selectedJob.id}</code> · Status:{' '}
                <span className="font-semibold text-white">{selectedJob.status}</span> · Scan:{' '}
                <span className="font-semibold text-white">{selectedJob.scanStatus}</span>
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Auto scans used: {selectedJob.autoScanAttempts}/5 · Manual rescans: {selectedJob.manualRescanCount}/2
                {selectedJob.lastScanErrorCode ? ` · Last scan notice: ${selectedJob.lastScanErrorCode}` : ''}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {selectedJob.scanStatus === 'SCAN_PASSED' &&
              (selectedJob.status === 'VALIDATING' || selectedJob.status === 'VALIDATED') ? (
                <button
                  type="button"
                  onClick={() => void handleInspect()}
                  disabled={busyAction !== null}
                  className="min-h-[44px] rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"
                >
                  Inspect Sheets &amp; Map Columns
                </button>
              ) : null}

              {canManualRescan &&
              selectedJob.status === 'SCAN_RETRY_EXHAUSTED' &&
              selectedJob.manualRecoveryAllowed ? (
                <button
                  type="button"
                  onClick={() => void handleManualRescan()}
                  disabled={busyAction !== null}
                  className="min-h-[44px] rounded-md border border-amber-500 bg-amber-950/70 px-3 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-900"
                >
                  Request Manual Rescan ({2 - selectedJob.manualRescanCount} remaining)
                </button>
              ) : null}

              {selectedJob.hasErrorWorkbook ? (
                <a
                  href={`${API_BASE}/api/v1/imports/${selectedJob.id}/error-workbook`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[44px] items-center rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700"
                >
                  Download Error Workbook (.xlsx)
                </a>
              ) : null}
            </div>
          </div>

          {/* Metrics Grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            {[
              ['Total Rows', selectedJob.totalRows],
              ['New Students', selectedJob.createCount],
              ['Updates', selectedJob.updateCount],
              ['No Changes', selectedJob.noopCount],
              ['Rejected', selectedJob.rejectedCount],
              ['Committed', selectedJob.appliedCreateCount + selectedJob.appliedUpdateCount],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-lg border border-slate-800 bg-slate-950 p-3">
                <div className="text-[11px] uppercase tracking-wide text-slate-400">{label}</div>
                <div className="mt-1 text-lg font-semibold text-white">{val}</div>
              </div>
            ))}
          </div>

          {/* Column Mapping & Validation Controls */}
          {inspectData ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-4 space-y-4">
              <h4 className="text-sm font-semibold text-white">Sheet &amp; Column Mapping Confirmation</h4>
              <div className="grid gap-3 md:grid-cols-4">
                <div>
                  <label htmlFor="m3-sheet-picker" className="block text-xs text-slate-300">
                    Sheet (hidden unselected by default)
                  </label>
                  <select
                    id="m3-sheet-picker"
                    value={selectedSheet}
                    onChange={(e) => setSelectedSheet(e.target.value)}
                    className="mt-1 w-full min-h-[44px] rounded border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100"
                  >
                    {inspectData.sheets.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name} ({s.state}, {s.rowCount} rows)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="m3-dup-policy" className="block text-xs text-slate-300">
                    In-File Duplicates
                  </label>
                  <select
                    id="m3-dup-policy"
                    value={dupPolicy}
                    onChange={(e) => setDupPolicy(e.target.value as DuplicateInFilePolicy)}
                    className="mt-1 w-full min-h-[44px] rounded border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100"
                  >
                    <option value="FIX_FILE">Reject &amp; fix file</option>
                    <option value="KEEP_FIRST">Keep first row</option>
                    <option value="KEEP_LAST">Keep last row</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="m3-existing-policy" className="block text-xs text-slate-300">
                    Existing Admission No Match
                  </label>
                  <select
                    id="m3-existing-policy"
                    value={existingPolicy}
                    onChange={(e) => setExistingPolicy(e.target.value as ExistingStudentPolicy)}
                    className="mt-1 w-full min-h-[44px] rounded border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100"
                  >
                    <option value="SKIP">Skip (No overwrite)</option>
                    <option value="UPDATE_MAPPED">Update mapped fields only</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="m3-date-order" className="block text-xs text-slate-300">
                    Date Order
                  </label>
                  <select
                    id="m3-date-order"
                    value={dateOrder}
                    onChange={(e) => setDateOrder(e.target.value as '' | DateOrderPreference)}
                    className="mt-1 w-full min-h-[44px] rounded border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100"
                  >
                    <option value="">Strict ISO / Flag ambiguous</option>
                    <option value="DMY">DD/MM/YYYY (India)</option>
                    <option value="MDY">MM/DD/YYYY</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {columnMap.map((entry, idx) => (
                  <div key={entry.sourceHeader} className="rounded border border-slate-800 bg-slate-900 p-2">
                    <div className="text-xs font-medium text-slate-200">{entry.sourceHeader}</div>
                    <select
                      aria-label={`Map header ${entry.sourceHeader}`}
                      value={entry.targetField ?? ''}
                      onChange={(e) => {
                        const nextVal = (e.target.value || null) as ImportCanonicalField | null;
                        setColumnMap((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, targetField: nextVal } : p)),
                        );
                      }}
                      className="mt-1 w-full min-h-[44px] rounded border border-slate-700 bg-slate-950 px-2 text-xs text-slate-100"
                    >
                      <option value="">Ignore column</option>
                      {CANONICAL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  value={saveTemplateName}
                  onChange={(e) => setSaveTemplateName(e.target.value)}
                  placeholder="Optional mapping template name"
                  className="min-h-[44px] rounded border border-slate-700 bg-slate-900 px-3 text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => void handleValidate()}
                  disabled={busyAction !== null}
                  className="min-h-[44px] rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
                >
                  Validate &amp; Preview Rows
                </button>
              </div>
            </div>
          ) : null}

          {/* Commit / Retry Controls */}
          <div className="flex flex-wrap gap-3">
            {selectedJob.status === 'VALIDATED' ? (
              <button
                type="button"
                onClick={() => void handleCommit()}
                disabled={busyAction !== null || selectedJob.createCount + selectedJob.updateCount === 0}
                className="min-h-[44px] rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                Commit Valid Records ({selectedJob.createCount + selectedJob.updateCount})
              </button>
            ) : null}

            {(selectedJob.status === 'FAILED_COMMIT_RETRYABLE' ||
              selectedJob.status === 'PARTIAL_FAILED') &&
            selectedJob.manualRecoveryAllowed ? (
              <button
                type="button"
                onClick={() => void handleRetryCommit()}
                disabled={busyAction !== null}
                className="min-h-[44px] rounded-md border border-sky-500 bg-sky-950 px-4 py-2 text-sm font-semibold text-sky-100 hover:bg-sky-900"
              >
                Retry Pending Rows
              </button>
            ) : null}
          </div>

          {/* MAIN_ADMIN-Only Opt-In Invitations */}
          {isAdmin &&
          (selectedJob.status === 'COMPLETED' || selectedJob.status === 'PARTIAL_FAILED') ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-4 space-y-3">
              <h4 className="text-sm font-semibold text-white">
                Student Activation Invitations (Main Admin Only)
              </h4>
              <label className="flex items-center gap-2 text-xs text-slate-200 min-h-[44px]">
                <input
                  type="checkbox"
                  checked={inviteOptInConfirmed}
                  onChange={(e) => setInviteOptInConfirmed(e.target.checked)}
                />
                I confirm explicit opt-in provisioning of student login accounts &amp; activation links for committed unlinked students.
              </label>
              <button
                type="button"
                onClick={() => void handleTriggerInvites()}
                disabled={!inviteOptInConfirmed || busyAction !== null}
                className="min-h-[44px] rounded-md bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                Provision Student Accounts &amp; Send Invites
              </button>
            </div>
          ) : null}

          {/* Destructive Whole-Job Rollback Confirmation */}
          {canRollbackRole &&
          (selectedJob.status === 'COMPLETED' || selectedJob.status === 'PARTIAL_FAILED') ? (
            <form
              onSubmit={(e) => void handleRollback(e)}
              className="rounded-lg border border-rose-900/70 bg-rose-950/30 p-4 space-y-3"
            >
              <h4 className="text-sm font-semibold text-rose-200">
                Whole-Job Rollback (24-Hour Window, Linked-Account Protected)
              </h4>
              <p className="text-xs text-rose-100/80">
                Rollback reverses all created/updated student rows atomically and aborts if any student is linked to a user account or has downstream attendance.
              </p>
              <input
                type="text"
                value={rollbackReason}
                onChange={(e) => setRollbackReason(e.target.value)}
                required
                minLength={3}
                placeholder="Required rollback reason (e.g. Wrong section selected)"
                className="w-full min-h-[44px] rounded border border-rose-800 bg-slate-950 px-3 text-xs text-slate-100"
              />
              <label className="flex items-center gap-2 text-xs text-rose-100 min-h-[44px]">
                <input
                  type="checkbox"
                  checked={rollbackConfirmed}
                  onChange={(e) => setRollbackConfirmed(e.target.checked)}
                />
                Confirm irreversible whole-job rollback
              </label>
              <button
                type="submit"
                disabled={!rollbackConfirmed || rollbackReason.trim().length < 3 || busyAction !== null}
                className="min-h-[44px] rounded-md bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                Execute Whole-Job Rollback
              </button>
            </form>
          ) : null}

          {/* Sample Rows Table */}
          {sampleRows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
                <thead className="bg-slate-950 text-slate-300">
                  <tr>
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Admission No</th>
                    <th className="px-3 py-2">Roll No</th>
                    <th className="px-3 py-2">Action</th>
                    <th className="px-3 py-2">Outcome</th>
                    <th className="px-3 py-2">Issues / Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {sampleRows.map((r) => {
                    const rowIssues = r.issues ?? r.issuesJson ?? [];
                    return (
                      <tr key={r.id ?? r.rowNumber} className="text-slate-200">
                        <td className="px-3 py-2">{r.rowNumber}</td>
                        <td className="px-3 py-2 font-mono">{r.admissionNo}</td>
                        <td className="px-3 py-2 font-mono">{r.rollNoInSection}</td>
                        <td className="px-3 py-2">{r.actionKind}</td>
                        <td className="px-3 py-2">{r.commitOutcome ?? 'STAGED'}</td>
                        <td className="px-3 py-2 text-amber-200">
                          {r.formulaInjectionFlagged ? '[Formula prefix neutralized] ' : ''}
                          {rowIssues.map((iss) => `${iss.column}: ${iss.problem}`).join(' | ') || 'OK'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      )}

      {/* 3. Job History List */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
        <h3 className="mb-3 text-sm font-semibold text-white">Recent Import Jobs</h3>
        {jobs.length === 0 ? (
          <p className="text-xs text-slate-400">No import jobs in history.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
              <thead className="text-slate-400">
                <tr>
                  <th className="px-3 py-2">File</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Scan</th>
                  <th className="px-3 py-2">Committed</th>
                  <th className="px-3 py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="px-3 py-2">{j.sourceFilename}</td>
                    <td className="px-3 py-2">{j.status}</td>
                    <td className="px-3 py-2">{j.scanStatus}</td>
                    <td className="px-3 py-2">
                      +{j.appliedCreateCount} / ~{j.appliedUpdateCount}
                      {j.rolledBackRowCount > 0 ? ` (rolled back ${j.rolledBackRowCount})` : ''}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => void handleSelectJob(j.id)}
                        className="min-h-[44px] rounded border border-slate-700 px-3 py-1 text-xs font-medium text-sky-300 hover:bg-slate-800"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
