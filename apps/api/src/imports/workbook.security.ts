import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  neutralizeFormulaCellForExport,
  type ExportedErrorWorkbookRow,
  type RawSheetCell,
  type RawSheetRowInput,
} from '@attendpro/domain';
import { IMPORT_LIMITS } from '@attendpro/shared';

export class WorkbookSecurityError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'WorkbookSecurityError';
  }
}

export interface InspectedSheetMetadata {
  name: string;
  state: 'visible' | 'hidden' | 'veryHidden';
  selectedByDefault: boolean;
  rowCount: number;
}

export interface InspectedWorkbookResult {
  sha256: string;
  sheets: InspectedSheetMetadata[];
  matrixBySheet: Record<string, RawSheetCell[][]>;
}

function readUInt32LE(buf: Buffer, offset: number): number {
  return buf.readUInt32LE(offset);
}

function readUInt16LE(buf: Buffer, offset: number): number {
  return buf.readUInt16LE(offset);
}

/**
 * Inspects ZIP Central Directory headers BEFORE decompressing entries so zip bombs are rejected
 * immediately without allocating massive buffers.
 */
function verifyZipArchiveLimits(zipBuf: Buffer): void {
  if (zipBuf.length > IMPORT_LIMITS.MAX_FILE_BYTES) {
    throw new WorkbookSecurityError(
      'FILE_SIZE_LIMIT_EXCEEDED',
      `Workbook exceeds maximum upload size (${IMPORT_LIMITS.MAX_FILE_BYTES} bytes).`,
    );
  }

  // Encrypted OOXML container starts with OLE2 Compound File signature (D0 CF 11 E0)
  if (
    zipBuf.length >= 8 &&
    zipBuf[0] === 0xd0 &&
    zipBuf[1] === 0xcf &&
    zipBuf[2] === 0x11 &&
    zipBuf[3] === 0xe0
  ) {
    throw new WorkbookSecurityError(
      'PASSWORD_PROTECTED_WORKBOOK',
      'Encrypted or password-protected workbooks are rejected.',
    );
  }

  // Find End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  for (let i = Math.max(0, zipBuf.length - 65_557); i <= zipBuf.length - 22; i += 1) {
    if (
      zipBuf[i] === 0x50 &&
      zipBuf[i + 1] === 0x4b &&
      zipBuf[i + 2] === 0x05 &&
      zipBuf[i + 3] === 0x06
    ) {
      eocdOffset = i;
    }
  }
  if (eocdOffset === -1) {
    throw new WorkbookSecurityError('MALFORMED_WORKBOOK', 'Invalid XLSX zip container.');
  }

  const cdSize = readUInt32LE(zipBuf, eocdOffset + 12);
  const cdOffset = readUInt32LE(zipBuf, eocdOffset + 16);
  const totalEntries = readUInt16LE(zipBuf, eocdOffset + 10);
  if (cdOffset + cdSize > zipBuf.length) {
    throw new WorkbookSecurityError('MALFORMED_WORKBOOK', 'Corrupt XLSX central directory.');
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;
  let totalCompressed = 0;

  for (let entry = 0; entry < totalEntries && cursor + 46 <= cdOffset + cdSize; entry += 1) {
    if (
      zipBuf[cursor] !== 0x50 ||
      zipBuf[cursor + 1] !== 0x4b ||
      zipBuf[cursor + 2] !== 0x01 ||
      zipBuf[cursor + 3] !== 0x02
    ) {
      throw new WorkbookSecurityError('MALFORMED_WORKBOOK', 'Invalid central directory entry header.');
    }
    const compSize = readUInt32LE(zipBuf, cursor + 20);
    const uncompSize = readUInt32LE(zipBuf, cursor + 24);
    const nameLen = readUInt16LE(zipBuf, cursor + 28);
    const extraLen = readUInt16LE(zipBuf, cursor + 30);
    const commentLen = readUInt16LE(zipBuf, cursor + 32);
    cursor += 46 + nameLen + extraLen + commentLen;

    totalCompressed += compSize;
    totalUncompressed += uncompSize;
    if (totalUncompressed > IMPORT_LIMITS.MAX_UNCOMPRESSED_ZIP_BYTES) {
      throw new WorkbookSecurityError(
        'ARCHIVE_BOMB_REJECTED',
        `Uncompressed workbook size exceeds ${IMPORT_LIMITS.MAX_UNCOMPRESSED_ZIP_BYTES} bytes.`,
      );
    }
  }

  const effectiveCompressed = Math.max(1, totalCompressed, zipBuf.length);
  if (totalUncompressed / effectiveCompressed > IMPORT_LIMITS.MAX_ZIP_COMPRESSION_RATIO) {
    throw new WorkbookSecurityError(
      'ARCHIVE_BOMB_REJECTED',
      `Workbook compression ratio exceeds ${IMPORT_LIMITS.MAX_ZIP_COMPRESSION_RATIO}:1 safety ceiling.`,
    );
  }
}

export function verifySha256OrThrow(buf: Buffer, expectedSha256: string, errorCode: string): string {
  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new WorkbookSecurityError(
      errorCode,
      `Workbook integrity hash mismatch (expected ${expectedSha256.slice(0, 12)}..., got ${actual.slice(0, 12)}...).`,
    );
  }
  return actual;
}

function cellValueToRaw(cell: ExcelJS.Cell): RawSheetCell {
  const val = cell.value;
  if (val === null || val === undefined) {
    return { rawValue: '' };
  }
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return { rawValue: String(val) };
  }
  if (val instanceof Date) {
    return { rawValue: val.toISOString().slice(0, 10) };
  }
  if (typeof val === 'object') {
    if ('formula' in val || 'sharedFormula' in val) {
      const fVal = val as { result?: unknown };
      if (fVal.result === undefined || fVal.result === null) {
        return { rawValue: '', missingFormulaCache: true };
      }
      if (typeof fVal.result === 'object' && 'error' in (fVal.result as Record<string, unknown>)) {
        return { rawValue: '', missingFormulaCache: true };
      }
      if (fVal.result instanceof Date) {
        return { rawValue: fVal.result.toISOString().slice(0, 10) };
      }
      return { rawValue: String(fVal.result) };
    }
    if ('richText' in val && Array.isArray((val as { richText: Array<{ text?: string }> }).richText)) {
      return {
        rawValue: (val as { richText: Array<{ text?: string }> }).richText
          .map((t) => t.text ?? '')
          .join(''),
      };
    }
    if ('text' in val && typeof (val as { text?: unknown }).text === 'string') {
      return { rawValue: (val as { text: string }).text };
    }
    if ('hyperlink' in val && typeof (val as { text?: unknown }).text === 'string') {
      return { rawValue: (val as { text: string }).text };
    }
  }
  return { rawValue: cell.text || '' };
}

/**
 * Hardened XLSX security inspector + ExcelJS reader:
 * 1) Optional expected SHA-256 verification (mandatory for LibreOffice converted output)
 * 2) Central directory zip-bomb & encryption rejection pre-decompression
 * 3) Macro (`vbaProject.bin`), external-link, and XML DOCTYPE/ENTITY rejection via JSZip
 * 4) ExcelJS sheet cap (`<= 40`), row cap (`<= 20,000`), hidden sheet flag & cached formula handling
 */
export async function inspectAndParseXlsxBuffer(
  buf: Buffer,
  options?: { expectedSha256?: string; hashMismatchCode?: string },
): Promise<InspectedWorkbookResult> {
  const sha256 = options?.expectedSha256
    ? verifySha256OrThrow(
        buf,
        options.expectedSha256,
        options.hashMismatchCode ?? 'CONVERTED_ARTIFACT_TAMPERED',
      )
    : crypto.createHash('sha256').update(buf).digest('hex');

  verifyZipArchiveLimits(buf);

  const zip = await JSZip.loadAsync(buf);
  let cumulativeUncompressedXmlBytes = 0;

  for (const [entryPath, zipObj] of Object.entries(zip.files)) {
    const lower = entryPath.toLowerCase();
    if (lower.includes('vbaproject.bin') || lower.includes('vbadata.xml') || lower.endsWith('.bin')) {
      throw new WorkbookSecurityError(
        'MACRO_ENABLED_WORKBOOK_REJECTED',
        `Macro binary entry "${entryPath}" is strictly prohibited.`,
      );
    }
    if (lower.includes('externallinks/') || lower.includes('externallink')) {
      throw new WorkbookSecurityError(
        'EXTERNAL_LINKS_REJECTED',
        `External workbook link entry "${entryPath}" is strictly prohibited.`,
      );
    }
    if (lower.endsWith('encryptioninfo') || lower.endsWith('encryptedpackage')) {
      throw new WorkbookSecurityError(
        'PASSWORD_PROTECTED_WORKBOOK',
        'Password-protected workbooks are rejected.',
      );
    }

    if (!zipObj.dir && (lower.endsWith('.xml') || lower.endsWith('.rels'))) {
      const xmlBytes = await zipObj.async('nodebuffer');
      cumulativeUncompressedXmlBytes += xmlBytes.length;
      if (cumulativeUncompressedXmlBytes > IMPORT_LIMITS.MAX_UNCOMPRESSED_ZIP_BYTES) {
        throw new WorkbookSecurityError(
          'ARCHIVE_BOMB_REJECTED',
          'Decompressed XML payload exceeds safety threshold.',
        );
      }
      const xmlText = xmlBytes.toString('utf8');
      if (
        xmlText.includes('<!DOCTYPE') ||
        xmlText.includes('<!ENTITY') ||
        xmlText.includes('TargetMode="External"') ||
        xmlText.includes('application/vnd.ms-office.vbaProject')
      ) {
        if (xmlText.includes('TargetMode="External"')) {
          throw new WorkbookSecurityError(
            'EXTERNAL_LINKS_REJECTED',
            `External relationship detected inside "${entryPath}".`,
          );
        }
        if (xmlText.includes('application/vnd.ms-office.vbaProject')) {
          throw new WorkbookSecurityError(
            'MACRO_ENABLED_WORKBOOK_REJECTED',
            `Macro content type detected inside "${entryPath}".`,
          );
        }
        throw new WorkbookSecurityError(
          'XXE_ENTITY_REJECTED',
          `Prohibited XML DTD/ENTITY declaration in "${entryPath}".`,
        );
      }
    }
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buf as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]);

  if (workbook.worksheets.length === 0) {
    throw new WorkbookSecurityError('MALFORMED_WORKBOOK', 'Workbook contains zero worksheets.');
  }
  if (workbook.worksheets.length > IMPORT_LIMITS.MAX_SHEETS) {
    throw new WorkbookSecurityError(
      'WORKBOOK_SHEET_LIMIT_EXCEEDED',
      `Workbook contains ${workbook.worksheets.length} sheets (maximum allowed: ${IMPORT_LIMITS.MAX_SHEETS}).`,
    );
  }

  const sheets: InspectedSheetMetadata[] = [];
  const matrixBySheet: Record<string, RawSheetCell[][]> = {};

  for (const ws of workbook.worksheets) {
    if (ws.rowCount > IMPORT_LIMITS.MAX_ROWS + IMPORT_LIMITS.HEADER_SCAN_MAX_ROWS) {
      throw new WorkbookSecurityError(
        'WORKBOOK_ROW_LIMIT_EXCEEDED',
        `Sheet "${ws.name}" has ${ws.rowCount} rows (limit ${IMPORT_LIMITS.MAX_ROWS}).`,
      );
    }

    const state =
      ws.state === 'hidden' || ws.state === 'veryHidden' ? ws.state : ('visible' as const);
    const matrix: RawSheetCell[][] = [];

    ws.eachRow({ includeEmpty: false }, (row) => {
      const rowCells: RawSheetCell[] = [];
      const colMax = row.cellCount;
      for (let c = 1; c <= colMax; c += 1) {
        rowCells.push(cellValueToRaw(row.getCell(c)));
      }
      matrix.push(rowCells);
    });

    if (matrix.length > IMPORT_LIMITS.MAX_ROWS + IMPORT_LIMITS.HEADER_SCAN_MAX_ROWS) {
      throw new WorkbookSecurityError(
        'WORKBOOK_ROW_LIMIT_EXCEEDED',
        `Sheet "${ws.name}" exceeds maximum ${IMPORT_LIMITS.MAX_ROWS} data rows.`,
      );
    }

    sheets.push({
      name: ws.name,
      state,
      selectedByDefault: state === 'visible',
      rowCount: matrix.length,
    });
    matrixBySheet[ws.name] = matrix;
  }

  return { sha256, sheets, matrixBySheet };
}

export function extractMappedRowsFromMatrix(
  matrix: readonly RawSheetCell[][],
  headerRowIndex: number,
  headers: readonly string[],
): RawSheetRowInput[] {
  const rows: RawSheetRowInput[] = [];
  for (let r = headerRowIndex + 1; r < matrix.length; r += 1) {
    const rawCells = matrix[r] ?? [];
    if (rawCells.every((c) => c.rawValue.trim() === '' && !c.missingFormulaCache)) {
      continue;
    }
    const cells: Record<string, RawSheetCell> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const h = headers[c];
      if (!h) continue;
      cells[h] = rawCells[c] ?? { rawValue: '' };
    }
    rows.push({ rowNumber: r + 1, cells });
  }
  return rows;
}

/**
 * Generates an ExcelJS error workbook containing exact BUILD_PLAN §7 columns with
 * formula-injection neutralization (`=`, `+`, `-`, `@` stored strictly as text).
 */
export async function buildErrorWorkbookBuffer(
  rows: readonly ExportedErrorWorkbookRow[],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Import Errors');

  ws.columns = [
    { header: 'Sheet', key: 'sheet', width: 20 },
    { header: 'Row', key: 'row', width: 10 },
    { header: 'Column', key: 'column', width: 22 },
    { header: 'Value', key: 'value', width: 28 },
    { header: 'Problem', key: 'problem', width: 44 },
    { header: 'Suggested fix', key: 'suggestedFix', width: 44 },
    { header: 'Original row data', key: 'originalRowData', width: 64 },
  ];

  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    ws.addRow({
      sheet: neutralizeFormulaCellForExport(r.sheet),
      row: r.row,
      column: neutralizeFormulaCellForExport(r.column),
      value: neutralizeFormulaCellForExport(r.value),
      problem: neutralizeFormulaCellForExport(r.problem),
      suggestedFix: neutralizeFormulaCellForExport(r.suggestedFix),
      originalRowData: neutralizeFormulaCellForExport(r.originalRowData),
    });
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}
