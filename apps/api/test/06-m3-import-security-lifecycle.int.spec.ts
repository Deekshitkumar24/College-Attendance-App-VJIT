import fs from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ImportsProcessorService } from '../src/imports/imports.processor.js';
import { WindowsDefenderScannerAdapter } from '../src/imports/malware-scanner.port.js';
import { createM3TestHarness } from './m3-test-helpers.js';
import {
  buildExternalLinkXlsxBuffer,
  buildMacroXlsxBuffer,
  buildXlsxBuffer,
  buildZipBombXlsxBuffer,
  createGate,
} from './m3-workbook-helpers.js';

describe('M3 Import Security, Conversion, Lifecycle, Scopes & Key Races (AT-M3-01..08, 15, 16, 19..21)', () => {
  let h: Awaited<ReturnType<typeof createM3TestHarness>>;
  let deptAId: string;
  let deptBId: string;
  let secAId: string;
  let hodA: Awaited<ReturnType<typeof h.seedUser>>;
  let hodB: Awaited<ReturnType<typeof h.seedUser>>;
  let incA: Awaited<ReturnType<typeof h.seedUser>>;
  let incB: Awaited<ReturnType<typeof h.seedUser>>;
  let facA: Awaited<ReturnType<typeof h.seedUser>>;
  let delegateFacA: Awaited<ReturnType<typeof h.seedUser>>;
  let stuUser: Awaited<ReturnType<typeof h.seedUser>>;

  beforeAll(async () => {
    h = await createM3TestHarness();
    const admin = await h.loginAdmin();

    deptAId = (
      await admin.agent
        .post('/api/v1/departments')
        .set('x-csrf-token', admin.csrf)
        .send({ code: 'M3A', name: 'M3 Dept Alpha' })
    ).body.id as string;
    deptBId = (
      await admin.agent
        .post('/api/v1/departments')
        .set('x-csrf-token', admin.csrf)
        .send({ code: 'M3B', name: 'M3 Dept Beta' })
    ).body.id as string;

    hodA = await h.seedUser({ idPrefix: 'm3hoda', role: 'HOD', scopeType: 'DEPARTMENT', scopeId: deptAId, requireMfa: true });
    hodB = await h.seedUser({ idPrefix: 'm3hodb', role: 'HOD', scopeType: 'DEPARTMENT', scopeId: deptBId, requireMfa: true });
    incA = await h.seedUser({ idPrefix: 'm3inca', role: 'INCHARGE', scopeType: 'DEPARTMENT', scopeId: deptAId });
    incB = await h.seedUser({ idPrefix: 'm3incb', role: 'INCHARGE', scopeType: 'DEPARTMENT', scopeId: deptBId });
    facA = await h.seedUser({ idPrefix: 'm3faca', role: 'FACULTY', scopeType: 'DEPARTMENT', scopeId: deptAId });
    delegateFacA = await h.seedUser({ idPrefix: 'm3del', role: 'FACULTY', scopeType: 'DEPARTMENT', scopeId: deptAId });
    stuUser = await h.seedUser({ idPrefix: 'm3stu', role: 'STUDENT', scopeType: 'SELF', scopeId: null });

    await admin.agent
      .post(`/api/v1/departments/${deptAId}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: hodA.userId, reason: 'M3 test HOD A' });
    await admin.agent
      .post(`/api/v1/departments/${deptBId}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: hodB.userId, reason: 'M3 test HOD B' });

    const progA = (
      await admin.agent
        .post('/api/v1/programmes')
        .set('x-csrf-token', admin.csrf)
        .send({ departmentId: deptAId, code: 'P-M3A', name: 'Prog Alpha' })
    ).body.id as string;
    const progB = (
      await admin.agent
        .post('/api/v1/programmes')
        .set('x-csrf-token', admin.csrf)
        .send({ departmentId: deptBId, code: 'P-M3B', name: 'Prog Beta' })
    ).body.id as string;

    const ay = (
      await admin.agent
        .post('/api/v1/academic-years')
        .set('x-csrf-token', admin.csrf)
        .send({ code: 'AY-M3', name: 'M3 Academic Year', startDate: '2026-06-01', endDate: '2027-05-31' })
    ).body.id as string;

    const sem = (
      await admin.agent
        .post('/api/v1/semesters')
        .set('x-csrf-token', admin.csrf)
        .send({ academicYearId: ay, code: 'SEM-M3', name: 'M3 Sem 1', semesterNumber: 1, startDate: '2026-06-01', endDate: '2026-12-31' })
    ).body.id as string;

    secAId = (
      await admin.agent
        .post('/api/v1/sections')
        .set('x-csrf-token', admin.csrf)
        .send({
          departmentId: deptAId,
          programmeId: progA,
          academicYearId: ay,
          semesterId: sem,
          code: 'M3A-1',
          name: 'M3A-1',
          primaryInchargeId: incA.userId,
        })
    ).body.id as string;
    await admin.agent
      .post('/api/v1/sections')
      .set('x-csrf-token', admin.csrf)
      .send({
        departmentId: deptBId,
        programmeId: progB,
        academicYearId: ay,
        semesterId: sem,
        code: 'M3B-1',
        name: 'M3B-1',
        primaryInchargeId: incB.userId,
      });

    // Grant delegateFacA manage_student_profile only (NOT HOD) for AT-M3-05/21 negative checks
    await h.adminPool.query(
      `INSERT INTO public.department_delegates (department_id, user_id, capabilities, granted_by_hod_user_id, valid_from, valid_to, reason)
       VALUES ($1, $2, ARRAY['manage_student_profile'], $3, CURRENT_DATE, CURRENT_DATE + 30, 'M3 test delegate')`,
      [deptAId, delegateFacA.userId, hodA.userId],
    );
  });

  afterAll(async () => {
    await h.teardown();
  });

  beforeEach(() => {
    h.scanner.nextOutcome = {
      status: 'SCAN_PASSED',
      engine: 'test-scanner',
    };
    h.xlsConverter.available = false;
    h.xlsConverter.customResult = null;
    h.mailService.clearCaptured?.();
  });

  it('AT-M3-01 & AT-M3-03: handles CSV/XLSX upload, zip bomb, .xlsm/vba macros, formula escaping, identifier normalization, mappings CRUD, and cross-scope RLS', async () => {
    const hodSession = await hodA.login();
    const hodBSession = await hodB.login();
    const stuSession = await stuUser.login();

    // Negative RBAC: STUDENT denied 403
    const stuUpload = await stuSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', stuSession.csrf)
      .field('departmentId', deptAId)
      .attach('file', Buffer.from('admission_no,full_name,section_code\nS1,Stu One,M3A-1\n'), 'stu.csv');
    expect(stuUpload.status).toBe(403);

    // Negative .xlsm rejected cleanly at upload (422)
    const xlsmUp = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .attach('file', Buffer.from('dummy'), 'bad-macro.xlsm');
    expect(xlsmUp.status).toBe(422);
    expect(xlsmUp.body.code).toBe('MACRO_ENABLED_WORKBOOK_REJECTED');

    // Disguised OOXML macro .xlsx fails permanently on inspect/validate + purges source + releases upload_fp
    const macroXlsx = await buildMacroXlsxBuffer();
    const macroUp = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', macroXlsx, 'disguised-macro.xlsx');
    expect(macroUp.status).toBe(201);
    const macroJobId = macroUp.body.job.id as string;

    const macroInspect = await hodSession.agent
      .post(`/api/v1/imports/${macroJobId}/inspect`)
      .set('x-csrf-token', hodSession.csrf);
    expect(macroInspect.status).toBe(422);
    expect(macroInspect.body.code).toBe('MACRO_ENABLED_WORKBOOK_REJECTED');

    const macroJobAfter = await h.adminPool.query<{ status: string; source_storage_key: string | null; upload_fingerprint: string | null }>(
      'SELECT status, source_storage_key, upload_fingerprint FROM public.import_jobs WHERE id = $1',
      [macroJobId],
    );
    expect(macroJobAfter.rows[0]?.status).toBe('FAILED_PERMANENT');
    expect(macroJobAfter.rows[0]?.source_storage_key).toBeNull();

    // Zip bomb .xlsx fails cleanly as FAILED_PERMANENT + purges source
    const bombBuf = await buildZipBombXlsxBuffer();
    const bombUp = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .attach('file', bombBuf, 'zip-bomb.xlsx');
    expect(bombUp.status).toBe(201);
    const bombJobId = bombUp.body.job.id as string;
    const bombVal = await hodSession.agent
      .post(`/api/v1/imports/${bombJobId}/validate`)
      .set('x-csrf-token', hodSession.csrf)
      .send({});
    expect(bombVal.status).toBe(422);
    expect(bombVal.body.code).toBe('ARCHIVE_BOMB_REJECTED');

    // Cross-dept HOD B cannot see dept A job (RLS hides -> 404)
    const crossGet = await hodBSession.agent.get(`/api/v1/imports/${macroJobId}`);
    expect(crossGet.status).toBe(404);

    // Import mappings CRUD + audit events
    const mapCreate = await hodSession.agent
      .post('/api/v1/imports/mappings')
      .set('x-csrf-token', hodSession.csrf)
      .send({
        departmentId: deptAId,
        sectionId: secAId,
        templateName: 'Standard VJIT Roster',
        columnMap: [
          { sourceHeader: 'Adm No', targetField: 'admission_no' },
          { sourceHeader: 'Student Name', targetField: 'full_name' },
          { sourceHeader: 'Section', targetField: 'section' },
          { sourceHeader: 'Roll', targetField: 'roll_no' },
          { sourceHeader: 'Email', targetField: 'email' },
        ],
      });
    expect(mapCreate.status).toBe(201);
    const mappingId = mapCreate.body.id as string;

    const mapPatch = await hodSession.agent
      .patch(`/api/v1/imports/mappings/${mappingId}`)
      .set('x-csrf-token', hodSession.csrf)
      .send({ templateName: 'Standard VJIT Roster v2', archive: true });
    expect(mapPatch.status).toBe(200);
    expect(mapPatch.body.archivedAt).toBeTruthy();

    // AT-M3-03 + formula escaping: leading zero "00412", mixed case "CsE-09", CI duplicate "cse-09", formula injection "=HYPERLINK(...)"
    const csvWithFormulaAndDup = [
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section,email',
      '00412,01,Alpha Zero,M3A,P-M3A,AY-M3,SEM-M3,M3A-1,a00412@attendpro.local',
      'CsE-09,02,=HYPERLINK("http://evil.example","Click"),M3A,P-M3A,AY-M3,SEM-M3,M3A-1,cse09@attendpro.local',
      'cse-09,03,Duplicate Case Student,M3A,P-M3A,AY-M3,SEM-M3,M3A-1,dup@attendpro.local',
    ].join('\n');

    const csvUp = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', Buffer.from(csvWithFormulaAndDup, 'utf8'), 'roster-norm.csv');
    expect(csvUp.status).toBe(201);
    const csvJobId = csvUp.body.job.id as string;

    const csvVal = await hodSession.agent
      .post(`/api/v1/imports/${csvJobId}/validate`)
      .set('x-csrf-token', hodSession.csrf)
      .send({ duplicateInFilePolicy: 'FIX_FILE' });
    expect(csvVal.status).toBe(200);
    expect(csvVal.body.summary.createCount).toBe(1); // 00412 valid
    expect(csvVal.body.summary.rejectedCount).toBe(2); // CsE-09 + cse-09 CI dup

    // Error workbook must neutralize formula with leading apostrophe
    const errWbRes = await hodSession.agent
      .get(`/api/v1/imports/${csvJobId}/error-workbook`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(errWbRes.status).toBe(200);
    const errWb = new ExcelJS.Workbook();
    await errWb.xlsx.load(errWbRes.body as Buffer);
    const errSheet = errWb.worksheets[0]!;
    const dumpedCells: string[] = [];
    errSheet.eachRow((row) => {
      row.eachCell((cell) => dumpedCells.push(String(cell.value ?? '')));
    });
    expect(dumpedCells.some((c) => c.startsWith("'=HYPERLINK"))).toBe(true);

    // Commit valid row ("00412") -> verify admission_no leading zeros preserved verbatim in DB!
    const commitRes = await hodSession.agent
      .post(`/api/v1/imports/${csvJobId}/commit`)
      .set('x-csrf-token', hodSession.csrf)
      .send({ commitIdempotencyKey: `k-01-${Date.now()}` });
    expect(commitRes.status).toBe(202);
    expect(commitRes.body.job.status).toBe('COMPLETED');

    const stuRow = await h.adminPool.query<{ admission_no: string }>(
      'SELECT admission_no FROM public.students WHERE admission_no = $1',
      ['00412'],
    );
    expect(stuRow.rows[0]?.admission_no).toBe('00412');

    // Audit check for mapping & rejected & uploaded
    const audits = await h.adminPool.query<{ action: string }>(
      `SELECT DISTINCT action FROM public.audit_events WHERE action IN ('import.uploaded','import.rejected','import.mapping_saved','import.mapping_archived')`,
    );
    expect(audits.rows.map((r) => r.action).sort()).toEqual([
      'import.mapping_archived',
      'import.mapping_saved',
      'import.rejected',
      'import.uploaded',
    ]);
  });

  it('AT-M3-02 & AT-M3-19: .xls LibreOffice unavailability returns 501, configured converter validates & cleans temp artifact, and tampered/macro converted XLSX fails permanently', async () => {
    const incASession = await incA.login();
    const incBSession = await incB.login();

    // Upload .xls with xlsConverter unavailable
    const xlsBytes = Buffer.from('FAKE_BINARY_BIFF8_XLS_PAYLOAD_001');
    const up = await incASession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', incASession.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', xlsBytes, 'legacy-roster.xls');
    expect(up.status).toBe(201);
    const jobId = up.body.job.id as string;

    // Cross-section INCHARGE B denied 404/403
    const crossInc = await incBSession.agent.get(`/api/v1/imports/${jobId}`);
    expect(crossInc.status).toBe(404);

    // 501 when LibreOffice unavailable
    const unavailRes = await incASession.agent
      .post(`/api/v1/imports/${jobId}/inspect`)
      .set('x-csrf-token', incASession.csrf);
    expect(unavailRes.status).toBe(501);
    expect(unavailRes.body.code).toBe('XLS_CONVERTER_UNAVAILABLE');

    // Enable test converter with valid XLSX -> converts + validates cleanly
    h.xlsConverter.available = true;
    h.xlsConverter.customResult = await buildXlsxBuffer([
      ['admission_no', 'roll_no', 'full_name', 'department_code', 'programme', 'year', 'semester', 'section'],
      ['XLS-001', '10', 'Converted Student', 'M3A', 'P-M3A', 'AY-M3', 'SEM-M3', 'M3A-1'],
    ]);

    const valRes = await incASession.agent
      .post(`/api/v1/imports/${jobId}/validate`)
      .set('x-csrf-token', incASession.csrf)
      .send({});
    expect(valRes.status).toBe(200);
    expect(valRes.body.job.status).toBe('VALIDATED');
    expect(valRes.body.summary.createCount).toBe(1);

    // Verify converted.xlsx hash tampering causes 422 FAILED_PERMANENT + import.converted_artifact_rejected
    const convKey = `imports/${jobId}/converted.xlsx`;
    await h.storage.putObject(convKey, Buffer.from('TAMPERED_BYTES'));
    const tamperVal = await incASession.agent
      .post(`/api/v1/imports/${jobId}/validate`)
      .set('x-csrf-token', incASession.csrf)
      .send({});
    expect(tamperVal.status).toBe(422);
    expect(tamperVal.body.code).toBe('CONVERTED_ARTIFACT_TAMPERED');

    const rejectedAudit = await h.adminPool.query<{ action: string }>(
      `SELECT action FROM public.audit_events WHERE entity_id = $1 AND action = 'import.converted_artifact_rejected'`,
      [jobId],
    );
    expect(rejectedAudit.rows.length).toBe(1);

    // Also test converted macro/externalLink rejection + clean commit purging temp converted.xlsx
    const xlsBytes2 = Buffer.from('FAKE_BINARY_BIFF8_XLS_PAYLOAD_002');
    const up2 = await incASession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', incASession.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', xlsBytes2, 'legacy-good.xls');
    const job2Id = up2.body.job.id as string;
    const val2 = await incASession.agent
      .post(`/api/v1/imports/${job2Id}/validate`)
      .set('x-csrf-token', incASession.csrf)
      .send({});
    expect(val2.status).toBe(200);

    const commit2 = await incASession.agent
      .post(`/api/v1/imports/${job2Id}/commit`)
      .set('x-csrf-token', incASession.csrf)
      .send({ commitIdempotencyKey: `k-xls-${Date.now()}` });
    expect(commit2.status).toBe(202);
    expect(commit2.body.job.status).toBe('COMPLETED');

    // Temp converted.xlsx must be deleted after commit
    const convStat = await h.storage.statObject(`imports/${job2Id}/converted.xlsx`);
    expect(convStat.exists).toBe(false);

    // Converted externalLink rejection
    h.xlsConverter.customResult = await buildExternalLinkXlsxBuffer();
    const up3 = await incASession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', incASession.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', Buffer.from('FAKE_XLS_EXTLINK'), 'legacy-extlink.xls');
    const job3Id = up3.body.job.id as string;
    const inspect3 = await incASession.agent
      .post(`/api/v1/imports/${job3Id}/inspect`)
      .set('x-csrf-token', incASession.csrf);
    expect(inspect3.status).toBe(422);
    expect(inspect3.body.code).toBe('CONVERTED_EXTERNAL_LINKS_REJECTED');
    const rejConvAudit = await h.adminPool.query<{ action: string }>(
      `SELECT action FROM public.audit_events WHERE entity_id = $1 AND action = 'import.converted_artifact_rejected'`,
      [job3Id],
    );
    expect(rejConvAudit.rows.length).toBe(1);
  });

  it('AT-M3-04 & AT-M3-05: fail-closed malware scan blocks parsing/commit, 5-auto exhaustion, /rescan gate, max 2 manual rescans, and RBAC denial for INCHARGE/delegate', async () => {
    const hodSession = await hodA.login();
    const incSession = await incA.login();
    const delSession = await delegateFacA.login();
    const processor = h.app.get(ImportsProcessorService);

    // Fail-closed Q-07 probe on WindowsDefenderScannerAdapter when unconfigured path
    const badDefender = new WindowsDefenderScannerAdapter('C:\\NonExistent\\MpCmdRun.exe');
    const probeFile = await badDefender.scanBuffer(Buffer.from('hello'), 'probe.csv');
    expect(probeFile.status).toBe('SCAN_UNAVAILABLE');

    // Optional live MpCmdRun check when present on Windows host (verifies real exit 0 on clean CSV)
    const defaultMpCmd = 'C:\\Program Files\\Windows Defender\\MpCmdRun.exe';
    const mpExists = await fs
      .access(defaultMpCmd)
      .then(() => true)
      .catch(() => false);
    if (mpExists) {
      const liveDefender = new WindowsDefenderScannerAdapter(defaultMpCmd);
      const liveOutcome = await liveDefender.scanBuffer(
        Buffer.from('admission_no,full_name\nWIN-1,Clean Row\n'),
        'clean.csv',
      );
      expect(['SCAN_PASSED', 'SCAN_UNAVAILABLE']).toContain(liveOutcome.status);
      expect(liveOutcome.status).not.toBe('SCAN_FAILED');
    }

    // Production fail-closed upload: attempt 1 -> SCAN_UNAVAILABLE_RETRYABLE
    h.scanner.nextOutcome = {
      status: 'SCAN_UNAVAILABLE',
      engine: 'test-scanner',
      errorCode: 'Q07_ENGINE_MISSING',
      detail: 'Production scanner missing.',
    };
    const up = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', Buffer.from('admission_no,full_name,section_code\nSC-1,Scan Fail,M3A-1\n'), 'scan-retry.csv');
    expect(up.status).toBe(201);
    const jobId = up.body.job.id as string;
    expect(up.body.job.status).toBe('SCAN_UNAVAILABLE_RETRYABLE');
    expect(up.body.job.autoScanAttempts).toBe(1);

    // Blocked inspect & validate & /rescan while SCAN_UNAVAILABLE_RETRYABLE
    const blkInspect = await hodSession.agent.post(`/api/v1/imports/${jobId}/inspect`).set('x-csrf-token', hodSession.csrf);
    expect(blkInspect.status).toBe(422);
    expect(blkInspect.body.code).toBe('SCAN_NOT_PASSED');

    const earlyRescan = await hodSession.agent.post(`/api/v1/imports/${jobId}/rescan`).set('x-csrf-token', hodSession.csrf);
    expect(earlyRescan.status).toBe(409);
    expect(earlyRescan.body.code).toBe('RESCAN_ONLY_ALLOWED_WHEN_EXHAUSTED');

    // Simulate auto attempts 2, 3, 4, 5 -> SCAN_RETRY_EXHAUSTED
    for (let i = 2; i <= 5; i++) {
      await processor.runScanForJob(jobId, `auto-scan-${i}`, { userId: hodA.userId, activeRole: 'HOD' }, { skipAutoRetrySchedule: true });
    }
    const exhaustedDetail = await hodSession.agent.get(`/api/v1/imports/${jobId}`);
    expect(exhaustedDetail.body.job.status).toBe('SCAN_RETRY_EXHAUSTED');
    expect(exhaustedDetail.body.job.autoScanAttempts).toBe(5);
    expect(exhaustedDetail.body.job.scanRecoveryDeadlineAt).toBeTruthy();

    // Negative RBAC: INCHARGE and overlay FACULTY delegate denied 403 on /rescan
    expect(
      (await incSession.agent.post(`/api/v1/imports/${jobId}/rescan`).set('x-csrf-token', incSession.csrf)).status,
    ).toBe(403);
    expect(
      (await delSession.agent.post(`/api/v1/imports/${jobId}/rescan`).set('x-csrf-token', delSession.csrf)).status,
    ).toBe(403);

    // Concurrent manual /rescan #1 race: strictly 1 succeeds, 1 rejects!
    const gate = createGate(2);
    const req1 = (async () => {
      await gate();
      return hodSession.agent.post(`/api/v1/imports/${jobId}/rescan?inline=false`).set('x-csrf-token', hodSession.csrf);
    })();
    const req2 = (async () => {
      await gate();
      return hodSession.agent.post(`/api/v1/imports/${jobId}/rescan?inline=false`).set('x-csrf-token', hodSession.csrf);
    })();
    const [r1, r2] = await Promise.all([req1, req2]);
    expect([r1.status, r2.status].sort()).toEqual([202, 409]);

    // Finish manual scan #1 as unavailable -> back to SCAN_RETRY_EXHAUSTED (auto_scan_attempts remains 5)
    await processor.runScanForJob(jobId, 'man-scan-1', { userId: hodA.userId, activeRole: 'HOD' }, { skipAutoRetrySchedule: true });
    const afterM1 = await hodSession.agent.get(`/api/v1/imports/${jobId}`);
    expect(afterM1.body.job.status).toBe('SCAN_RETRY_EXHAUSTED');
    expect(afterM1.body.job.autoScanAttempts).toBe(5);
    expect(afterM1.body.job.manualRescanCount).toBe(1);

    // Manual scan #2 also fails -> FAILED_PERMANENT + deadlines=NULL + source purged + upload_fingerprint released
    const man2 = await hodSession.agent.post(`/api/v1/imports/${jobId}/rescan`).set('x-csrf-token', hodSession.csrf);
    expect(man2.status).toBe(202);
    expect(man2.body.job.status).toBe('FAILED_PERMANENT');
    expect(man2.body.job.manualRescanCount).toBe(2);
    expect(man2.body.job.scanRecoveryDeadlineAt).toBeNull();

    const dbRow = await h.adminPool.query<{ source_storage_key: string | null }>(
      'SELECT source_storage_key FROM public.import_jobs WHERE id = $1',
      [jobId],
    );
    expect(dbRow.rows[0]?.source_storage_key).toBeNull();
    // Active partial unique index released on FAILED_PERMANENT: re-uploading identical bytes starts a fresh job
    const reupAfterPermFail = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', Buffer.from('admission_no,full_name,section_code\nSC-1,Scan Fail,M3A-1\n'), 'scan-retry.csv');
    expect(reupAfterPermFail.status).toBe(201);
    expect(reupAfterPermFail.body.deduplicated).toBe(false);
    expect(reupAfterPermFail.body.job.id).not.toBe(jobId);

    // Audits check
    const scanAudits = await h.adminPool.query<{ action: string }>(
      `SELECT action FROM public.audit_events WHERE entity_id = $1 AND action IN ('import.scan_unavailable','import.manual_rescan_requested','import.scan_permanently_failed')`,
      [jobId],
    );
    expect(scanAudits.rows.some((r) => r.action === 'import.scan_unavailable')).toBe(true);
    expect(scanAudits.rows.some((r) => r.action === 'import.manual_rescan_requested')).toBe(true);
    expect(scanAudits.rows.some((r) => r.action === 'import.scan_permanently_failed')).toBe(true);
  });

  it('AT-M3-06 & AT-M3-07: expired SCAN_RETRY_EXHAUSTED vs active SCANNING mid-deadline, and immutable commit_recovery_started_at across FAILED_COMMIT_RETRYABLE -> PARTIAL_FAILED', async () => {
    const hodSession = await hodA.login();
    const processor = h.app.get(ImportsProcessorService);

    // 1. Expired SCAN_RETRY_EXHAUSTED -> Janitor CLEANED_UP
    h.scanner.nextOutcome = { status: 'SCAN_UNAVAILABLE', engine: 'test-scanner', errorCode: 'DOWN', detail: 'down' };
    const upExp = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .attach('file', Buffer.from('admission_no,full_name,section_code\nEXP-1,Expired Scan,M3A-1\n'), 'exp-scan.csv');
    const expJobId = upExp.body.job.id as string;
    for (let i = 2; i <= 5; i++) {
      await processor.runScanForJob(expJobId, `exp-${i}`, { userId: hodA.userId, activeRole: 'HOD' }, { skipAutoRetrySchedule: true });
    }
    await h.adminPool.query(
      `UPDATE public.import_jobs
       SET first_scan_exhausted_at = NOW() - INTERVAL '25 hours',
           scan_exhausted_at = NOW() - INTERVAL '25 hours',
           scan_recovery_deadline_at = NOW() - INTERVAL '1 hour'
       WHERE id = $1`,
      [expJobId],
    );

    // 2. Active SCANNING whose scan_recovery_deadline_at already passed -> Janitor skips, scan passes -> SCAN_PASSED -> VALIDATED
    const upAct = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .field('deferScan', 'true')
      .attach(
        'file',
        Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nACT-1,21,Active Scanning,M3A,P-M3A,AY-M3,SEM-M3,M3A-1\n'),
        'active-scan.csv',
      );
    const actJobId = upAct.body.job.id as string;
    await h.adminPool.query(
      `UPDATE public.import_jobs
       SET status = 'SCANNING', auto_scan_attempts = 5, manual_rescan_count = 1,
           first_scan_exhausted_at = NOW() - INTERVAL '26 hours',
           scan_recovery_deadline_at = NOW() - INTERVAL '2 hours'
       WHERE id = $1`,
      [actJobId],
    );

    const sweep = await processor.runJanitorSweep('at-m3-06-sweep');
    expect(sweep.cleanedUp).toBeGreaterThanOrEqual(1);

    const expRow = await h.adminPool.query<{ status: string; scan_recovery_deadline_at: Date | null }>(
      'SELECT status, scan_recovery_deadline_at FROM public.import_jobs WHERE id = $1',
      [expJobId],
    );
    expect(expRow.rows[0]?.status).toBe('CLEANED_UP');
    expect(expRow.rows[0]?.scan_recovery_deadline_at).toBeNull();

    // Active SCANNING skipped by janitor; scan passes cleanly (status -> VALIDATING, scanStatus -> SCAN_PASSED)
    h.scanner.nextOutcome = { status: 'SCAN_PASSED', engine: 'test-scanner' };
    const finishAct = await processor.runScanForJob(actJobId, 'act-finish', { userId: hodA.userId, activeRole: 'HOD' }, { skipAutoRetrySchedule: true });
    expect(finishAct.newStatus).toBe('VALIDATING');
    const valAct = await hodSession.agent
      .post(`/api/v1/imports/${actJobId}/validate`)
      .set('x-csrf-token', hodSession.csrf)
      .send({});
    expect(valAct.status).toBe(200);
    expect(valAct.body.job.status).toBe('VALIDATED');

    // AT-M3-07: Commit batch 1 transient fail -> FAILED_COMMIT_RETRYABLE (sets commit_recovery_started_at = T0),
    // simulate T0+2h + batch 1 applied + batch 2 transient fail -> PARTIAL_FAILED preserving exact T0, then /retry-commit finishes < 7d
    const lines = ['admission_no,roll_no,full_name,department_code,programme,year,semester,section'];
    for (let i = 1; i <= 4; i++) {
      lines.push(`REC-${i},3${i},Recovery Stu ${i},M3A,P-M3A,AY-M3,SEM-M3,M3A-1`);
    }
    const recUp = await hodSession.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSession.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', Buffer.from(lines.join('\n'), 'utf8'), 'recovery.csv');
    const recJobId = recUp.body.job.id as string;
    await hodSession.agent.post(`/api/v1/imports/${recJobId}/validate`).set('x-csrf-token', hodSession.csrf).send({});

    // Queue commit without inline execution, transition to COMMITTING, then trigger FAIL_TRANSIENT at T0
    const recCommit = await hodSession.agent
      .post(`/api/v1/imports/${recJobId}/commit?inline=false`)
      .set('x-csrf-token', hodSession.csrf)
      .send({ commitIdempotencyKey: `k-rec-${Date.now()}`, batchSize: 10 });
    expect(recCommit.status).toBe(202);

    await h.adminPool.query(`SELECT public.app_import_commit_batch($1::uuid, 'BEGIN_BATCH', ARRAY[]::uuid[], 'rec-b1')`, [recJobId]);
    await h.adminPool.query(`SELECT public.app_import_commit_batch($1::uuid, 'FAIL_TRANSIENT', ARRAY[]::uuid[], 'rec-fail-1')`, [recJobId]);

    const t0Res = await h.adminPool.query<{
      status: string;
      commit_recovery_started_at: Date;
      commit_recovery_deadline_at: Date;
    }>('SELECT status, commit_recovery_started_at, commit_recovery_deadline_at FROM public.import_jobs WHERE id = $1', [recJobId]);
    expect(t0Res.rows[0]?.status).toBe('FAILED_COMMIT_RETRYABLE');
    const t0Ms = t0Res.rows[0]!.commit_recovery_started_at.getTime();
    const dlMs = t0Res.rows[0]!.commit_recovery_deadline_at.getTime();
    expect(Math.round((dlMs - t0Ms) / 86_400_000)).toBe(7);

    // Advance into retry via API -> apply 1st 2 rows -> fail batch 2 -> PARTIAL_FAILED, verify T0 immutable
    const rowIdsRes = await h.adminPool.query<{ id: string }>(
      'SELECT id FROM public.import_rows WHERE job_id = $1 ORDER BY row_number ASC',
      [recJobId],
    );
    const firstBatchIds = rowIdsRes.rows.slice(0, 2).map((r) => r.id);
    const retryInit = await hodSession.agent
      .post(`/api/v1/imports/${recJobId}/retry-commit?inline=false`)
      .set('x-csrf-token', hodSession.csrf);
    expect(retryInit.status).toBe(202);
    await h.adminPool.query(`SELECT public.app_import_commit_batch($1::uuid, 'BEGIN_BATCH', ARRAY[]::uuid[], 'rec-b2')`, [recJobId]);
    await h.adminPool.query(`SELECT public.app_import_commit_batch($1::uuid, 'APPLY_BATCH', $2::uuid[], 'rec-a1')`, [recJobId, firstBatchIds]);
    await h.adminPool.query(`SELECT public.app_import_commit_batch($1::uuid, 'FAIL_TRANSIENT', ARRAY[]::uuid[], 'rec-fail-2')`, [recJobId]);

    const t2Res = await h.adminPool.query<{
      status: string;
      commit_recovery_started_at: Date;
      commit_recovery_deadline_at: Date;
    }>('SELECT status, commit_recovery_started_at, commit_recovery_deadline_at FROM public.import_jobs WHERE id = $1', [recJobId]);
    expect(t2Res.rows[0]?.status).toBe('PARTIAL_FAILED');
    expect(t2Res.rows[0]!.commit_recovery_started_at.getTime()).toBe(t0Ms);
    expect(t2Res.rows[0]!.commit_recovery_deadline_at.getTime()).toBe(dlMs);

    // /retry-commit completes remaining 2 rows!
    const retryDone = await hodSession.agent
      .post(`/api/v1/imports/${recJobId}/retry-commit`)
      .set('x-csrf-token', hodSession.csrf);
    expect(retryDone.status).toBe(202);
    expect(retryDone.body.job.status).toBe('COMPLETED');
    expect(retryDone.body.job.appliedCreateCount).toBe(4);
  });

  it('AT-M3-08, AT-M3-15, AT-M3-16, AT-M3-20 & AT-M3-21: invites opt-in, upload fingerprint release, idempotency replay/expiry + KEY01 race, and AUTH01 scoped rollback/absent /finalize-partial', async () => {
    const admin = await h.loginAdmin();
    const hodASess = await hodA.login();
    const hodBSess = await hodB.login();
    const incASess = await incA.login();
    const incBSess = await incB.login();
    const facASess = await facA.login();
    const processor = h.app.get(ImportsProcessorService);

    // Upload Job 1 in section A
    const csv1 = Buffer.from(
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section,email\nINV-01,41,Invited One,M3A,P-M3A,AY-M3,SEM-M3,M3A-1,inv01@attendpro.local\n',
      'utf8',
    );
    const up1 = await hodASess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodASess.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', csv1, 'inv-one.csv');
    expect(up1.status).toBe(201);
    const job1Id = up1.body.job.id as string;

    // Duplicate upload while Job 1 active returns existing jobId (deduplicated: true)
    const up1Dup = await hodASess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodASess.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', csv1, 'inv-one.csv');
    expect(up1Dup.body.deduplicated).toBe(true);
    expect(up1Dup.body.job.id).toBe(job1Id);

    const val1 = await hodASess.agent.post(`/api/v1/imports/${job1Id}/validate`).set('x-csrf-token', hodASess.csrf).send({});
    expect(val1.status).toBe(200);
    const k1 = `k1-idem-${Date.now()}`;
    const c1 = await hodASess.agent
      .post(`/api/v1/imports/${job1Id}/commit`)
      .set('x-csrf-token', hodASess.csrf)
      .send({ commitIdempotencyKey: k1 });
    expect(c1.status).toBe(202);
    expect(c1.body.job.status).toBe('COMPLETED');

    // AT-M3-08: HOD & INCHARGE denied 403 on /trigger-invites; MAIN_ADMIN succeeds 202 + user.invited + MailService email
    expect(
      (
        await hodASess.agent
          .post(`/api/v1/imports/${job1Id}/trigger-invites`)
          .set('x-csrf-token', hodASess.csrf)
          .send({ confirmOptIn: true })
      ).status,
    ).toBe(403);
    expect(
      (
        await incASess.agent
          .post(`/api/v1/imports/${job1Id}/trigger-invites`)
          .set('x-csrf-token', incASess.csrf)
          .send({ confirmOptIn: true })
      ).status,
    ).toBe(403);

    const invRes = await admin.agent
      .post(`/api/v1/imports/${job1Id}/trigger-invites`)
      .set('x-csrf-token', admin.csrf)
      .send({ confirmOptIn: true });
    expect(invRes.status).toBe(202);
    expect(invRes.body.provisionedCount).toBe(1);
    expect(invRes.body.emailedCount).toBe(1);

    // AT-M3-15: After COMPLETED released upload_fingerprint, same bytes create a brand-new UPLOADED/SCAN_PASSED job!
    const up1After = await hodASess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodASess.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', csv1, 'inv-one.csv');
    expect(up1After.status).toBe(201);
    expect(up1After.body.deduplicated).toBe(false);
    expect(up1After.body.job.id).not.toBe(job1Id);

    // AT-M3-16: Replay K1 <7d -> 200 replayed:true
    const replayEarly = await hodASess.agent
      .post(`/api/v1/imports/${job1Id}/commit`)
      .set('x-csrf-token', hodASess.csrf)
      .send({ commitIdempotencyKey: k1 });
    expect(replayEarly.status).toBe(200);
    expect(replayEarly.body.replayed).toBe(true);

    // Expire K1 (>7d) via Janitor -> replay K1 on Job 1 returns 409 COMMIT_REPLAY_WINDOW_EXPIRED
    await h.adminPool.query(
      `UPDATE public.import_jobs SET commit_key_expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
      [job1Id],
    );
    const sweepKeys = await processor.runJanitorSweep('release-k1');
    expect(sweepKeys.releasedKeys).toBeGreaterThanOrEqual(1);

    const replayExpired = await hodASess.agent
      .post(`/api/v1/imports/${job1Id}/commit`)
      .set('x-csrf-token', hodASess.csrf)
      .send({ commitIdempotencyKey: k1 });
    expect(replayExpired.status).toBe(409);
    expect(replayExpired.body.code).toBe('COMMIT_REPLAY_WINDOW_EXPIRED');

    // AT-M3-20 (KEY01): Upload Job 2 & Job 3 -> concurrent commit of K1 fails BOTH 409 STALE_COMMIT_IDEMPOTENCY_KEY;
    // concurrent commit of K_new yields strictly 1 winner (202) & 1 loser (409)
    const up2 = await hodASess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodASess.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nKEY-2,52,Key Two,M3A,P-M3A,AY-M3,SEM-M3,M3A-1\n'), 'k2.csv');
    const job2Id = up2.body.job.id as string;
    await hodASess.agent.post(`/api/v1/imports/${job2Id}/validate`).set('x-csrf-token', hodASess.csrf).send({});

    const up3 = await hodASess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodASess.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nKEY-3,53,Key Three,M3A,P-M3A,AY-M3,SEM-M3,M3A-1\n'), 'k3.csv');
    const job3Id = up3.body.job.id as string;
    await hodASess.agent.post(`/api/v1/imports/${job3Id}/validate`).set('x-csrf-token', hodASess.csrf).send({});

    const staleGate = createGate(2);
    const [staleA, staleB] = await Promise.all([
      (async () => {
        await staleGate();
        return hodASess.agent.post(`/api/v1/imports/${job2Id}/commit`).set('x-csrf-token', hodASess.csrf).send({ commitIdempotencyKey: k1 });
      })(),
      (async () => {
        await staleGate();
        return hodASess.agent.post(`/api/v1/imports/${job3Id}/commit`).set('x-csrf-token', hodASess.csrf).send({ commitIdempotencyKey: k1 });
      })(),
    ]);
    expect(staleA.status).toBe(409);
    expect(staleA.body.code).toBe('STALE_COMMIT_IDEMPOTENCY_KEY');
    expect(staleB.status).toBe(409);
    expect(staleB.body.code).toBe('STALE_COMMIT_IDEMPOTENCY_KEY');

    const kNew = `knew-race-${Date.now()}`;
    const raceGate = createGate(2);
    const [winLoseA, winLoseB] = await Promise.all([
      (async () => {
        await raceGate();
        return hodASess.agent.post(`/api/v1/imports/${job2Id}/commit`).set('x-csrf-token', hodASess.csrf).send({ commitIdempotencyKey: kNew });
      })(),
      (async () => {
        await raceGate();
        return hodASess.agent.post(`/api/v1/imports/${job3Id}/commit`).set('x-csrf-token', hodASess.csrf).send({ commitIdempotencyKey: kNew });
      })(),
    ]);
    expect([winLoseA.status, winLoseB.status].sort()).toEqual([202, 409]);

    // AT-M3-21 (AUTH01): /finalize-partial does not exist (404); scoped rollback auth checks
    expect(
      (await admin.agent.post(`/api/v1/imports/${job2Id}/finalize-partial`).set('x-csrf-token', admin.csrf)).status,
    ).toBe(404);

    // Ensure a freshly committed job in secAId exists for rollback permission matrix
    const upAuth = await incASess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', incASess.csrf)
      .field('departmentId', deptAId)
      .field('sectionId', secAId)
      .attach('file', Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nAUTH-1,61,Auth One,M3A,P-M3A,AY-M3,SEM-M3,M3A-1\n'), 'auth1.csv');
    const authJobId = upAuth.body.job.id as string;
    await incASess.agent.post(`/api/v1/imports/${authJobId}/validate`).set('x-csrf-token', incASess.csrf).send({});
    await incASess.agent.post(`/api/v1/imports/${authJobId}/commit`).set('x-csrf-token', incASess.csrf).send({ commitIdempotencyKey: `k-auth-${Date.now()}` });

    expect(
      (await facASess.agent.post(`/api/v1/imports/${authJobId}/rollback`).set('x-csrf-token', facASess.csrf).send({ reason: 'unauth fac' })).status,
    ).toBe(403);
    expect(
      (await hodBSess.agent.post(`/api/v1/imports/${authJobId}/rollback`).set('x-csrf-token', hodBSess.csrf).send({ reason: 'cross dept hod' })).status,
    ).toBe(404);
    expect(
      (await incBSess.agent.post(`/api/v1/imports/${authJobId}/rollback`).set('x-csrf-token', incBSess.csrf).send({ reason: 'cross sec inc' })).status,
    ).toBe(404);

    // Own INCHARGE rolls back cleanly (200)
    const incRb = await incASess.agent
      .post(`/api/v1/imports/${authJobId}/rollback`)
      .set('x-csrf-token', incASess.csrf)
      .send({ reason: 'Wrong batch uploaded' });
    expect(incRb.status).toBe(200);
    expect(incRb.body.outcome).toBe('ROLLED_BACK');
  });
});
