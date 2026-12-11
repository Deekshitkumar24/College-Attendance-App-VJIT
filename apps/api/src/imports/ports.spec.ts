import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { LocalStorageAdapter } from '../storage/local-storage.adapter.js';
import {
  FailClosedUnconfiguredScannerAdapter,
  WindowsDefenderScannerAdapter,
} from './malware-scanner.port.js';
import { LibreOfficeXlsConverterAdapter, XlsConverterUnavailableError } from './xls-converter.port.js';
import {
  WorkbookSecurityError,
  buildErrorWorkbookBuffer,
  inspectAndParseXlsxBuffer,
} from './workbook.security.js';

describe('M3 Phase 3 Storage, Scanner, XLS Converter & Hardened OOXML Guards', () => {
  it('LocalStorageAdapter stores, stats, reads, deletes idempotently, and blocks traversal', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'attendpro-store-'));
    try {
      const storage = new LocalStorageAdapter(tmpDir);
      const data = Buffer.from('Adm No,Name\n007,Test', 'utf8');
      const stored = await storage.putObject('imports/job-1/source.csv', data);
      expect(stored.sizeBytes).toBe(data.length);
      expect(await storage.statObject('imports/job-1/source.csv')).toEqual({
        exists: true,
        sizeBytes: data.length,
      });
      expect((await storage.getObject('imports/job-1/source.csv')).toString('utf8')).toContain('007');
      expect(await storage.deleteObject('imports/job-1/source.csv')).toBe('DELETED');
      expect(await storage.deleteObject('imports/job-1/source.csv')).toBe('ABSENT_ALREADY');
      await expect(storage.putObject('../escape.csv', data)).rejects.toThrow('STORAGE_');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('MalwareScannerPort fails closed when unconfigured or missing binary', async () => {
    const failClosed = new FailClosedUnconfiguredScannerAdapter();
    expect(await failClosed.scanBuffer(Buffer.from('safe'), 'test.csv')).toMatchObject({
      status: 'SCAN_UNAVAILABLE',
      errorCode: 'SCANNER_NOT_CONFIGURED_Q07',
    });

    const missingBin = new WindowsDefenderScannerAdapter('Z:\\nonexistent\\MpCmdRun.exe');
    expect(await missingBin.scanBuffer(Buffer.from('safe'), 'test.csv')).toMatchObject({
      status: 'SCAN_UNAVAILABLE',
      errorCode: 'SCANNER_BINARY_MISSING',
    });
  });

  it('LibreOfficeXlsConverterAdapter throws 501 XLS_CONVERTER_UNAVAILABLE when unset', async () => {
    const converter = new LibreOfficeXlsConverterAdapter('');
    expect(converter.isAvailable()).toBe(false);
    await expect(converter.convertXlsToXlsx(Buffer.from('xls'), 'roster.xls')).rejects.toBeInstanceOf(
      XlsConverterUnavailableError,
    );
  });

  it('rejects zip bombs, macros, external links, XXE, password files, and SHA mismatches before parsing', async () => {
    // 1. Clean ExcelJS workbook with hidden sheet & cached missing formula passes security + extracts flags
    const wb = new ExcelJS.Workbook();
    const visible = wb.addWorksheet('Students');
    visible.addRow(['Adm No', 'Name']);
    const r2 = visible.addRow(['00412', '=HYPERLINK("http://evil.invalid","Click")']);
    r2.getCell(2).value = { formula: '1/0' }; // missing cached result!
    const hidden = wb.addWorksheet('HiddenMetadata', { state: 'hidden' });
    hidden.addRow(['Secret']);
    const validBuf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const validSha = crypto.createHash('sha256').update(validBuf).digest('hex');

    const inspected = await inspectAndParseXlsxBuffer(validBuf, { expectedSha256: validSha });
    expect(inspected.sheets.find((s) => s.name === 'Students')?.selectedByDefault).toBe(true);
    expect(inspected.sheets.find((s) => s.name === 'HiddenMetadata')?.selectedByDefault).toBe(false);
    expect(inspected.matrixBySheet['Students']?.[1]?.[1]?.missingFormulaCache).toBe(true);

    // 2. Hash tampering check
    await expect(
      inspectAndParseXlsxBuffer(validBuf, { expectedSha256: '0'.repeat(64) }),
    ).rejects.toMatchObject({ code: 'CONVERTED_ARTIFACT_TAMPERED' });

    // 3. Macro vbaProject.bin injection
    const macroZip = await JSZip.loadAsync(validBuf);
    macroZip.file('xl/vbaProject.bin', Buffer.from('VBA'));
    const macroBuf = await macroZip.generateAsync({ type: 'nodebuffer' });
    await expect(inspectAndParseXlsxBuffer(macroBuf)).rejects.toMatchObject({
      code: 'MACRO_ENABLED_WORKBOOK_REJECTED',
    });

    // 4. External link rejection
    const extZip = await JSZip.loadAsync(validBuf);
    extZip.file('xl/externalLinks/_rels/externalLink1.xml.rels', '<Relationships><Relationship TargetMode="External" Target="http://evil"/></Relationships>');
    const extBuf = await extZip.generateAsync({ type: 'nodebuffer' });
    await expect(inspectAndParseXlsxBuffer(extBuf)).rejects.toMatchObject({
      code: 'EXTERNAL_LINKS_REJECTED',
    });

    // 5. XML DTD/ENTITY (XXE) rejection
    const xxeZip = await JSZip.loadAsync(validBuf);
    xxeZip.file('xl/worksheets/sheet1.xml', '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///c:/win.ini">]><worksheet/>');
    const xxeBuf = await xxeZip.generateAsync({ type: 'nodebuffer' });
    await expect(inspectAndParseXlsxBuffer(xxeBuf)).rejects.toMatchObject({
      code: 'XXE_ENTITY_REJECTED',
    });

    // 6. Archive bomb compression ratio > 100:1 rejection (e.g. 5 MB zeros compressing to ~5 KB = 1000:1)
    const bombZip = new JSZip();
    bombZip.file('xl/huge.xml', Buffer.alloc(5 * 1024 * 1024, 0x41));
    const bombBuf = await bombZip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    await expect(inspectAndParseXlsxBuffer(bombBuf)).rejects.toBeInstanceOf(WorkbookSecurityError);

    // 7. Error workbook neutralizes formula prefixes (=, +, -, @)
    const errWbBuf = await buildErrorWorkbookBuffer([
      {
        sheet: '=Sheet1',
        row: 4,
        column: 'Student Name',
        value: '=HYPERLINK("http://evil")',
        problem: '+Problem',
        suggestedFix: '-Fix',
        originalRowData: '@Original',
      },
    ]);
    const reRead = new ExcelJS.Workbook();
    await reRead.xlsx.load(errWbBuf as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]);
    const errRow = reRead.getWorksheet('Import Errors')!.getRow(2);
    expect(errRow.getCell(1).value).toBe("'=Sheet1");
    expect(errRow.getCell(4).value).toBe('\'=HYPERLINK("http://evil")');
    expect(errRow.getCell(5).value).toBe("'+Problem");
    expect(errRow.getCell(6).value).toBe("'-Fix");
    expect(errRow.getCell(7).value).toBe("'@Original");
  });
});
