'use client';

import { useCallback, useEffect, useState } from 'react';
import { ALL_DELEGATE_CAPABILITIES, type DelegateCapability } from '@attendpro/domain';
import { ApiError, apiRequest, type AuthMeResponse } from '../lib/api-client';

interface InstitutionProfileDto {
  institutionName: string;
  shortName: string | null;
  letterheadHeader: string | null;
  letterheadFooter: string | null;
  logoStorageKey: string | null;
  timezone: string | null;
  workingDays: string[];
  periodsPerDay: number;
}

interface StatusDefinitionDto {
  id: string;
  code: 'PRESENT' | 'LATE' | 'LEFT_EARLY' | 'OD' | 'EXCUSED' | 'ABSENT' | 'NOT_RECORDED';
  versionNo: number;
  label: string;
  countsAs: 'ATTENDED' | 'ABSENT' | 'EXCLUDED' | 'BLOCKING';
  weight: number | null;
  isSystemLocked: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

interface DepartmentDto {
  id: string;
  code: string;
  name: string;
  archivedAt: string | null;
  hodPointer?: {
    status: string;
    userId: string | null;
    validFrom: string | null;
    validTo: string | null;
  } | null;
}

interface SectionDto {
  id: string;
  departmentId: string;
  programmeId: string;
  academicYearId: string;
  semesterId: string;
  code: string;
  name: string;
  primaryInchargeId: string | null;
  coInchargeId: string | null;
  subgroupConfig?: {
    mode: string;
    batchAStart: string | null;
    batchAEnd: string | null;
    batchBStart: string | null;
    batchBEnd: string | null;
    importColumnName: string | null;
    batchAValue: string | null;
    batchBValue: string | null;
  } | null;
}

interface ProgrammeDto {
  id: string;
  departmentId: string;
  code: string;
  name: string;
  durationSemesters: number;
}

interface AcademicYearDto {
  id: string;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  semesters: Array<{
    id: string;
    code: string;
    name: string;
    semesterNumber: number;
    startDate: string;
    endDate: string;
  }>;
}

interface SectionStudentRowDto {
  id: string;
  rollNoInSection: string;
  effectiveFrom: string;
  student: {
    id: string;
    admissionNo: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    status: string;
  };
}

interface StudentDetailDto {
  id: string;
  admissionNo: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  status: string;
  userId: string | null;
  parentContact?: { parentName: string | null; parentPhone: string | null } | null;
  enrolments: Array<{
    id: string;
    sectionId: string;
    rollNoInSection: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    transferReason: string | null;
  }>;
}

type StructureTab = 'profile' | 'departments' | 'hierarchy' | 'students';

export function InstitutionStructurePanel({ auth }: { auth: AuthMeResponse }) {
  const isMainAdmin = auth.activeRole === 'MAIN_ADMIN';
  const isHod = auth.activeRole === 'HOD';
  const isIncharge = auth.activeRole === 'INCHARGE';

  const [tab, setTab] = useState<StructureTab>(isIncharge ? 'hierarchy' : 'profile');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [profile, setProfile] = useState<InstitutionProfileDto | null>(null);
  const [statuses, setStatuses] = useState<StatusDefinitionDto[]>([]);
  const [departments, setDepartments] = useState<DepartmentDto[]>([]);
  const [programmes, setProgrammes] = useState<ProgrammeDto[]>([]);
  const [years, setYears] = useState<AcademicYearDto[]>([]);
  const [sections, setSections] = useState<SectionDto[]>([]);

  const [selectedSectionId, setSelectedSectionId] = useState<string>('');
  const [roster, setRoster] = useState<SectionStudentRowDto[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<StudentDetailDto | null>(null);

  // Forms: Institution Init / Department / Status Replacement / Section Subgroup / Student Transfer
  const [initName, setInitName] = useState('AttendPro Institution');
  const [initBaseline, setInitBaseline] = useState(new Date().toISOString().slice(0, 10));
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [statusCode, setStatusCode] = useState<StatusDefinitionDto['code']>('LATE');
  const [statusLabel, setStatusLabel] = useState('Late (Half Credit)');
  const [statusWeight, setStatusWeight] = useState('0.50');
  const [statusEffFrom, setStatusEffFrom] = useState('');
  const [statusReason, setStatusReason] = useState('');

  // Subgroup form
  const [batchAStart, setBatchAStart] = useState('001');
  const [batchAEnd, setBatchAEnd] = useState('060');
  const [batchBStart, setBatchBStart] = useState('061');
  const [batchBEnd, setBatchBEnd] = useState('120');

  // Delegate grant form
  const [delegateDeptId, setDelegateDeptId] = useState('');
  const [delegateUserId, setDelegateUserId] = useState('');
  const [delegateCaps, setDelegateCaps] = useState<DelegateCapability[]>(['manage_sections']);
  const [delegateFrom, setDelegateFrom] = useState(new Date().toISOString().slice(0, 10));
  const [delegateTo, setDelegateTo] = useState(new Date().toISOString().slice(0, 10));
  const [delegateReason, setDelegateReason] = useState('');

  // Transfer form
  const [transferTargetSectionId, setTransferTargetSectionId] = useState('');
  const [transferRollNo, setTransferRollNo] = useState('');
  const [transferDate, setTransferDate] = useState(new Date().toISOString().slice(0, 10));
  const [transferReason, setTransferReason] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [secRes, deptRes] = await Promise.allSettled([
        apiRequest<SectionDto[]>('/sections'),
        apiRequest<DepartmentDto[]>('/departments'),
      ]);

      if (secRes.status === 'fulfilled') {
        setSections(secRes.value);
        const firstSec = secRes.value[0];
        if (firstSec) {
          setSelectedSectionId((prev) => prev || firstSec.id);
        }
      }
      if (deptRes.status === 'fulfilled') {
        setDepartments(deptRes.value);
        const firstDept = deptRes.value[0];
        if (firstDept) {
          setDelegateDeptId((prev) => prev || firstDept.id);
        }
      }

      if (!isIncharge) {
        const [profRes, stRes, progRes, yrRes] = await Promise.allSettled([
          apiRequest<InstitutionProfileDto>('/institution'),
          apiRequest<StatusDefinitionDto[]>('/attendance-statuses'),
          apiRequest<ProgrammeDto[]>('/programmes'),
          apiRequest<AcademicYearDto[]>('/academic-years'),
        ]);

        if (profRes.status === 'fulfilled') {
          setProfile(profRes.value);
        } else if (profRes.reason instanceof ApiError && profRes.reason.code === 'INSTITUTION_NOT_INITIALISED') {
          setProfile(null);
        }
        if (stRes.status === 'fulfilled') setStatuses(stRes.value);
        if (progRes.status === 'fulfilled') setProgrammes(progRes.value);
        if (yrRes.status === 'fulfilled') setYears(yrRes.value);
      } else {
        const [progRes, yrRes] = await Promise.allSettled([
          apiRequest<ProgrammeDto[]>('/programmes'),
          apiRequest<AcademicYearDto[]>('/academic-years'),
        ]);
        if (progRes.status === 'fulfilled') setProgrammes(progRes.value);
        if (yrRes.status === 'fulfilled') setYears(yrRes.value);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load institution structure data.');
    } finally {
      setLoading(false);
    }
  }, [isIncharge]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadRoster = useCallback(async (secId: string) => {
    if (!secId) {
      setRoster([]);
      return;
    }
    try {
      const rows = await apiRequest<SectionStudentRowDto[]>(`/sections/${secId}/students`);
      setRoster(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load section roster.');
    }
  }, []);

  useEffect(() => {
    if (selectedSectionId) {
      void loadRoster(selectedSectionId);
    }
  }, [selectedSectionId, loadRoster]);

  const handleInitInstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/institution/init', {
        method: 'POST',
        body: {
          institutionName: initName,
          workingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
          periodsPerDay: 8,
          baselineEffectiveFrom: initBaseline,
        },
      });
      setNotice('Institution profile and 7 baseline attendance statuses initialized.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Initialization failed.');
    }
  };

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/departments', {
        method: 'POST',
        body: { code: deptCode, name: deptName },
      });
      setDeptCode('');
      setDeptName('');
      setNotice('Department created.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create department.');
    }
  };

  const handleReplaceStatusVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/attendance-statuses/versions', {
        method: 'POST',
        body: {
          code: statusCode,
          label: statusLabel,
          countsAs: statusCode === 'EXCUSED' ? 'EXCLUDED' : statusCode === 'ABSENT' ? 'ABSENT' : 'ATTENDED',
          weight:
            statusCode === 'EXCUSED' || statusCode === 'ABSENT'
              ? null
              : Number(statusWeight),
          effectiveFrom: statusEffFrom,
          reason: statusReason,
        },
      });
      setNotice(`Created forward version for ${statusCode}.`);
      setStatusReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to replace status version.');
    }
  };

  const handleSaveSubgroups = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSectionId) return;
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/sections/${selectedSectionId}/subgroups`, {
        method: 'PUT',
        body: {
          mode: 'ROLL_RANGE',
          batchAStart,
          batchAEnd,
          batchBStart,
          batchBEnd,
        },
      });
      setNotice('Section subgroup range saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save subgroup range.');
    }
  };

  const handleGrantDelegate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delegateDeptId) return;
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/departments/${delegateDeptId}/delegates`, {
        method: 'POST',
        body: {
          userId: delegateUserId,
          capabilities: delegateCaps,
          validFrom: delegateFrom,
          validTo: delegateTo,
          reason: delegateReason,
        },
      });
      setDelegateUserId('');
      setDelegateReason('');
      setNotice('Overlay delegate granted.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to grant delegate.');
    }
  };

  const handleInspectStudent = async (studentId: string) => {
    setError(null);
    try {
      const detail = await apiRequest<StudentDetailDto>(`/students/${studentId}`);
      setSelectedStudent(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect student.');
    }
  };

  const handleTransferStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/students/${selectedStudent.id}/transfer`, {
        method: 'POST',
        body: {
          targetSectionId: transferTargetSectionId,
          rollNoInSection: transferRollNo,
          effectiveFrom: transferDate,
          reason: transferReason,
        },
      });
      setNotice('Student transfer recorded atomically.');
      setTransferReason('');
      await handleInspectStudent(selectedStudent.id);
      if (selectedSectionId) await loadRoster(selectedSectionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed.');
    }
  };

  const toggleCap = (cap: DelegateCapability) => {
    setDelegateCaps((prev) =>
      prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap],
    );
  };

  return (
    <section aria-label="Institution Structure and Transfers" className="space-y-6">
      <div
        role="tablist"
        aria-label="M2 Structure Sections"
        className="flex flex-wrap gap-2 border-b border-slate-800 pb-3"
      >
        {(
          [
            ['profile', 'Profile & Statuses'],
            ['departments', 'Departments & Delegates'],
            ['hierarchy', 'Hierarchy & Subgroups'],
            ['students', 'Students & Transfers'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-[44px] rounded-md px-4 py-2 text-sm font-semibold ${
              tab === key
                ? 'bg-sky-400 text-slate-950'
                : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-500/60 bg-rose-950/60 p-4 text-sm text-rose-100">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-500/60 bg-emerald-950/60 p-4 text-sm text-emerald-100">
          {notice}
        </div>
      )}

      {loading ? (
        <div role="status" className="rounded-lg border border-slate-800 bg-slate-900 p-6 text-sm text-slate-300">
          Loading institution structure data…
        </div>
      ) : (
        <>
          {tab === 'profile' && (
            <div className="space-y-6">
              {!profile ? (
                isMainAdmin ? (
                  <form
                    onSubmit={(e) => void handleInitInstitution(e)}
                    className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5"
                  >
                    <h2 className="text-lg font-semibold text-white">Initialise Institution Baseline</h2>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label htmlFor="inst-name" className="mb-1 block text-xs font-medium text-slate-300">
                          Institution Name
                        </label>
                        <input
                          id="inst-name"
                          required
                          value={initName}
                          onChange={(e) => setInitName(e.target.value)}
                          className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="inst-baseline" className="mb-1 block text-xs font-medium text-slate-300">
                          Baseline Status Effective From (UTC Date)
                        </label>
                        <input
                          id="inst-baseline"
                          type="date"
                          required
                          value={initBaseline}
                          onChange={(e) => setInitBaseline(e.target.value)}
                          className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="min-h-[44px] rounded-md bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
                    >
                      Initialise Institution &amp; 7 Statuses
                    </button>
                  </form>
                ) : (
                  <p className="rounded-lg border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300">
                    Institution profile has not yet been initialized by Main Admin.
                  </p>
                )
              ) : (
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-lg font-semibold text-white">{profile.institutionName}</h2>
                    <span className="rounded border border-amber-500/40 bg-amber-950/60 px-2.5 py-1 text-xs font-medium text-amber-200">
                      Timezone: {profile.timezone ?? 'Provisional UTC (Q-09 OPEN)'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">
                    Working days: {profile.workingDays.join(', ')} · Periods/day: {profile.periodsPerDay}
                  </p>
                  <div className="rounded border border-slate-700 bg-slate-950/80 p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-200">Institution Logo Upload</p>
                      <p className="text-xs text-slate-400">
                        Disabled — deferred pending owner authorization Q-15 and StoragePort extension.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled
                      aria-disabled="true"
                      className="min-h-[44px] cursor-not-allowed rounded border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-400"
                    >
                      Upload Logo (Deferred Q-15)
                    </button>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4">
                <h3 className="text-base font-semibold text-white">
                  Effective-Dated Attendance Statuses
                </h3>
                {statuses.length === 0 ? (
                  <p className="text-sm text-slate-400">No status definitions loaded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-left text-xs text-slate-200">
                      <thead className="border-b border-slate-800 text-slate-400">
                        <tr>
                          <th className="py-2 pr-4">Code</th>
                          <th className="py-2 pr-4">Ver</th>
                          <th className="py-2 pr-4">Label</th>
                          <th className="py-2 pr-4">Counts As</th>
                          <th className="py-2 pr-4">Weight</th>
                          <th className="py-2 pr-4">Effective Range</th>
                          <th className="py-2 pr-4">Lock</th>
                        </tr>
                      </thead>
                      <tbody>
                        {statuses.map((s) => (
                          <tr key={s.id} className="border-b border-slate-800/60">
                            <td className="py-2 pr-4 font-mono">{s.code}</td>
                            <td className="py-2 pr-4">v{s.versionNo}</td>
                            <td className="py-2 pr-4">{s.label}</td>
                            <td className="py-2 pr-4">{s.countsAs}</td>
                            <td className="py-2 pr-4">{s.weight ?? '—'}</td>
                            <td className="py-2 pr-4 font-mono">
                              [{s.effectiveFrom}, {s.effectiveTo ?? 'OPEN'})
                            </td>
                            <td className="py-2 pr-4">
                              {s.isSystemLocked ? 'System Locked' : 'Versioned'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {isMainAdmin && statuses.length > 0 && (
                  <form
                    onSubmit={(e) => void handleReplaceStatusVersion(e)}
                    className="mt-4 grid gap-3 border-t border-slate-800 pt-4 sm:grid-cols-5"
                  >
                    <div>
                      <label htmlFor="st-code" className="mb-1 block text-xs text-slate-300">Code</label>
                      <select
                        id="st-code"
                        value={statusCode}
                        onChange={(e) => setStatusCode(e.target.value as StatusDefinitionDto['code'])}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                      >
                        <option value="LATE">LATE</option>
                        <option value="LEFT_EARLY">LEFT_EARLY</option>
                        <option value="PRESENT">PRESENT</option>
                        <option value="OD">OD</option>
                        <option value="EXCUSED">EXCUSED</option>
                        <option value="ABSENT">ABSENT</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="st-label" className="mb-1 block text-xs text-slate-300">Label</label>
                      <input
                        id="st-label"
                        required
                        value={statusLabel}
                        onChange={(e) => setStatusLabel(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="st-weight" className="mb-1 block text-xs text-slate-300">Weight (0..1)</label>
                      <input
                        id="st-weight"
                        value={statusWeight}
                        onChange={(e) => setStatusWeight(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="st-date" className="mb-1 block text-xs text-slate-300">Effective From</label>
                      <input
                        id="st-date"
                        type="date"
                        required
                        value={statusEffFrom}
                        onChange={(e) => setStatusEffFrom(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="st-reason" className="mb-1 block text-xs text-slate-300">Reason</label>
                      <input
                        id="st-reason"
                        required
                        value={statusReason}
                        onChange={(e) => setStatusReason(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <button
                        type="submit"
                        className="min-h-[44px] rounded bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                      >
                        Publish New Status Version
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {tab === 'departments' && (
            <div className="space-y-6">
              {isMainAdmin && (
                <form
                  onSubmit={(e) => void handleCreateDepartment(e)}
                  className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900 p-5 sm:grid-cols-3"
                >
                  <div>
                    <label htmlFor="dept-code" className="mb-1 block text-xs text-slate-300">Department Code</label>
                    <input
                      id="dept-code"
                      required
                      value={deptCode}
                      onChange={(e) => setDeptCode(e.target.value)}
                      placeholder="CAC"
                      className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="dept-name" className="mb-1 block text-xs text-slate-300">Department Name</label>
                    <input
                      id="dept-name"
                      required
                      value={deptName}
                      onChange={(e) => setDeptName(e.target.value)}
                      placeholder="Computer Applications & Cloud"
                      className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      className="min-h-[44px] rounded bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
                    >
                      Create Department
                    </button>
                  </div>
                </form>
              )}

              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <h3 className="mb-3 text-base font-semibold text-white">Departments ({departments.length})</h3>
                {departments.length === 0 ? (
                  <p className="text-sm text-slate-400">No departments visible in your current scope.</p>
                ) : (
                  <table className="min-w-full text-left text-xs text-slate-200">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="py-2 pr-4">Code</th>
                        <th className="py-2 pr-4">Name</th>
                        <th className="py-2 pr-4">HOD Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {departments.map((d) => (
                        <tr key={d.id} className="border-b border-slate-800/60">
                          <td className="py-2 pr-4 font-mono">{d.code}</td>
                          <td className="py-2 pr-4">{d.name}</td>
                          <td className="py-2 pr-4">{d.hodPointer?.status ?? 'VACANT'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {(isMainAdmin || isHod) && departments.length > 0 && (
                <form
                  onSubmit={(e) => void handleGrantDelegate(e)}
                  className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5"
                >
                  <h3 className="text-base font-semibold text-white">
                    Grant Overlay Department Delegate (Max 180 Inclusive Days)
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label htmlFor="del-dept" className="mb-1 block text-xs text-slate-300">Department</label>
                      <select
                        id="del-dept"
                        value={delegateDeptId}
                        onChange={(e) => setDelegateDeptId(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
                      >
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.code} — {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="del-user" className="mb-1 block text-xs text-slate-300">Staff User UUID</label>
                      <input
                        id="del-user"
                        required
                        value={delegateUserId}
                        onChange={(e) => setDelegateUserId(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="del-from" className="mb-1 block text-xs text-slate-300">Valid From (UTC)</label>
                      <input
                        id="del-from"
                        type="date"
                        required
                        value={delegateFrom}
                        onChange={(e) => setDelegateFrom(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="del-to" className="mb-1 block text-xs text-slate-300">Valid To (Inclusive UTC)</label>
                      <input
                        id="del-to"
                        type="date"
                        required
                        value={delegateTo}
                        onChange={(e) => setDelegateTo(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
                      />
                    </div>
                  </div>
                  <fieldset>
                    <legend className="mb-2 text-xs font-medium text-slate-300">Allowed Delegate Capabilities</legend>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {ALL_DELEGATE_CAPABILITIES.map((cap) => (
                        <label key={cap} className="flex items-center gap-2 text-xs text-slate-200">
                          <input
                            type="checkbox"
                            checked={delegateCaps.includes(cap)}
                            onChange={() => toggleCap(cap)}
                          />
                          <span>{cap}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div>
                    <label htmlFor="del-reason" className="mb-1 block text-xs text-slate-300">Reason</label>
                    <input
                      id="del-reason"
                      required
                      value={delegateReason}
                      onChange={(e) => setDelegateReason(e.target.value)}
                      className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[44px] rounded bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                  >
                    Grant Overlay Delegate
                  </button>
                </form>
              )}
            </div>
          )}

          {tab === 'hierarchy' && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                  <h3 className="mb-2 text-base font-semibold text-white">Programmes ({programmes.length})</h3>
                  <ul className="space-y-1 text-xs text-slate-300">
                    {programmes.map((p) => (
                      <li key={p.id}>
                        <span className="font-mono text-white">{p.code}</span> — {p.name} ({p.durationSemesters} sems)
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                  <h3 className="mb-2 text-base font-semibold text-white">Academic Years ({years.length})</h3>
                  <ul className="space-y-1 text-xs text-slate-300">
                    {years.map((y) => (
                      <li key={y.id}>
                        <span className="font-mono text-white">{y.code}</span> — {y.name} ({y.semesters.length} semesters)
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-semibold text-white">Sections &amp; Subgroup Configuration</h3>
                  {sections.length > 0 && (
                    <select
                      aria-label="Select active section"
                      value={selectedSectionId}
                      onChange={(e) => setSelectedSectionId(e.target.value)}
                      className="min-h-[44px] rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    >
                      {sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} — {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {sections.length === 0 ? (
                  <p className="text-sm text-slate-400">
                    No sections are bound to your current role scope. Section In-Charges require both an active M1 INCHARGE role and explicit M2 section binding.
                  </p>
                ) : (
                  <form onSubmit={(e) => void handleSaveSubgroups(e)} className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label htmlFor="sg-a-start" className="mb-1 block text-xs text-slate-300">Batch A Start Roll</label>
                      <input
                        id="sg-a-start"
                        value={batchAStart}
                        onChange={(e) => setBatchAStart(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="sg-a-end" className="mb-1 block text-xs text-slate-300">Batch A End Roll</label>
                      <input
                        id="sg-a-end"
                        value={batchAEnd}
                        onChange={(e) => setBatchAEnd(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="sg-b-start" className="mb-1 block text-xs text-slate-300">Batch B Start Roll</label>
                      <input
                        id="sg-b-start"
                        value={batchBStart}
                        onChange={(e) => setBatchBStart(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="sg-b-end" className="mb-1 block text-xs text-slate-300">Batch B End Roll</label>
                      <input
                        id="sg-b-end"
                        value={batchBEnd}
                        onChange={(e) => setBatchBEnd(e.target.value)}
                        className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs font-mono text-white"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <button
                        type="submit"
                        className="min-h-[44px] rounded bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                      >
                        Save Batch A/B Roll Range
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {tab === 'students' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-semibold text-white">Section Roster (Non-PII Summary)</h3>
                  {sections.length > 0 && (
                    <select
                      aria-label="Roster section filter"
                      value={selectedSectionId}
                      onChange={(e) => setSelectedSectionId(e.target.value)}
                      className="min-h-[44px] rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    >
                      {sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} — {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {roster.length === 0 ? (
                  <p className="text-sm text-slate-400">No students enrolled in selected section.</p>
                ) : (
                  <table className="min-w-full text-left text-xs text-slate-200">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="py-2 pr-4">Roll No</th>
                        <th className="py-2 pr-4">Admission No</th>
                        <th className="py-2 pr-4">Full Name</th>
                        <th className="py-2 pr-4">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roster.map((row) => (
                        <tr key={row.id} className="border-b border-slate-800/60">
                          <td className="py-2 pr-4 font-mono">{row.rollNoInSection}</td>
                          <td className="py-2 pr-4 font-mono">{row.student.admissionNo}</td>
                          <td className="py-2 pr-4">{row.student.fullName}</td>
                          <td className="py-2 pr-4">
                            <button
                              type="button"
                              onClick={() => void handleInspectStudent(row.student.id)}
                              className="min-h-[36px] rounded border border-slate-700 px-3 py-1 text-xs font-semibold text-sky-300 hover:bg-slate-800"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {selectedStudent && (
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4">
                  <h4 className="text-base font-semibold text-white">
                    {selectedStudent.fullName} ({selectedStudent.admissionNo})
                  </h4>
                  {selectedStudent.parentContact && (
                    <p className="text-xs text-slate-300">
                      Parent Contact: {selectedStudent.parentContact.parentName ?? '—'} ·{' '}
                      {selectedStudent.parentContact.parentPhone ?? '—'}
                    </p>
                  )}

                  {(isMainAdmin || isHod) && sections.length > 1 && (
                    <form
                      onSubmit={(e) => void handleTransferStudent(e)}
                      className="grid gap-3 border-t border-slate-800 pt-4 sm:grid-cols-4"
                    >
                      <div>
                        <label htmlFor="tr-sec" className="mb-1 block text-xs text-slate-300">Target Section</label>
                        <select
                          id="tr-sec"
                          required
                          value={transferTargetSectionId}
                          onChange={(e) => setTransferTargetSectionId(e.target.value)}
                          className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
                        >
                          <option value="">Choose section…</option>
                          {sections.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.code} — {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="tr-roll" className="mb-1 block text-xs text-slate-300">New Section Roll No</label>
                        <input
                          id="tr-roll"
                          required
                          value={transferRollNo}
                          onChange={(e) => setTransferRollNo(e.target.value)}
                          className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs font-mono text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="tr-date" className="mb-1 block text-xs text-slate-300">Effective From (UTC)</label>
                        <input
                          id="tr-date"
                          type="date"
                          required
                          value={transferDate}
                          onChange={(e) => setTransferDate(e.target.value)}
                          className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="tr-reason" className="mb-1 block text-xs text-slate-300">Transfer Reason</label>
                        <input
                          id="tr-reason"
                          required
                          value={transferReason}
                          onChange={(e) => setTransferReason(e.target.value)}
                          className="min-h-[44px] w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <button
                          type="submit"
                          className="min-h-[44px] rounded bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                        >
                          Execute Atomic Transfer
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
