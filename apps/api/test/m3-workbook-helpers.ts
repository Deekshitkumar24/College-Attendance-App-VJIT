import ExcelJS from 'exceljs';
import JSZip from 'jszip';

export async function buildXlsxBuffer(rows: Array<Array<string | number>>, sheetName = 'Roster'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  for (const r of rows) {
    ws.addRow(r);
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}

export async function buildMacroXlsxBuffer(): Promise<Buffer> {
  const base = await buildXlsxBuffer([
    ['admission_no', 'roll_no', 'full_name', 'department_code', 'programme', 'year', 'semester', 'section'],
    ['A1', '01', 'Stu A', 'M3A', 'P-M3A', 'AY-M3', 'SEM-M3', 'M3A-1'],
  ]);
  const zip = await JSZip.loadAsync(base);
  zip.file('xl/vbaProject.bin', Buffer.from('FAKE_VBA_MACRO'));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function buildExternalLinkXlsxBuffer(): Promise<Buffer> {
  const base = await buildXlsxBuffer([
    ['admission_no', 'roll_no', 'full_name', 'department_code', 'programme', 'year', 'semester', 'section'],
    ['A1', '01', 'Stu A', 'M3A', 'P-M3A', 'AY-M3', 'SEM-M3', 'M3A-1'],
  ]);
  const zip = await JSZip.loadAsync(base);
  zip.file(
    'xl/externalLinks/externalLink1.xml',
    '<?xml version="1.0"?><externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>',
  );
  zip.file(
    'xl/externalLinks/_rels/externalLink1.xml.rels',
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLinkPath" Target="https://evil.example/payload.xlsx" TargetMode="External"/></Relationships>',
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function buildZipBombXlsxBuffer(): Promise<Buffer> {
  const base = await buildXlsxBuffer([
    ['admission_no', 'roll_no', 'full_name', 'department_code', 'programme', 'year', 'semester', 'section'],
    ['A1', '01', 'Stu A', 'M3A', 'P-M3A', 'AY-M3', 'SEM-M3', 'M3A-1'],
  ]);
  const zip = await JSZip.loadAsync(base);
  zip.file('xl/media/bomb.bin', Buffer.alloc(3 * 1024 * 1024, 0));
  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
}

export function createGate(count: number) {
  let arrived = 0;
  let releaseAll!: () => void;
  const barrierPromise = new Promise<void>((resolve) => {
    releaseAll = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived >= count) {
      releaseAll();
    }
    await barrierPromise;
  };
}
