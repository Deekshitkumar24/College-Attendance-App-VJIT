import { IMPORT_LIMITS } from '@attendpro/shared';

export type CsvEncoding = 'utf-8' | 'windows-1252';

export interface DecodedCsvResult {
  encoding: CsvEncoding;
  text: string;
}

const CP1252_80_TO_9F: readonly number[] = [
  0x20ac, 0xfffd, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0xfffd, 0x017d, 0xfffd,
  0xfffd, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0xfffd, 0x017e, 0x0178,
];

function tryDecodeUtf8Strict(bytes: Uint8Array): string | null {
  const chunks: string[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i]!;
    if (b0 <= 0x7f) {
      chunks.push(String.fromCharCode(b0));
      i += 1;
      continue;
    }
    if ((b0 & 0xe0) === 0xc0) {
      if (i + 1 >= bytes.length) return null;
      const b1 = bytes[i + 1]!;
      if ((b1 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      if (cp < 0x80) return null;
      chunks.push(String.fromCodePoint(cp));
      i += 2;
      continue;
    }
    if ((b0 & 0xf0) === 0xe0) {
      if (i + 2 >= bytes.length) return null;
      const b1 = bytes[i + 1]!;
      const b2 = bytes[i + 2]!;
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) return null;
      chunks.push(String.fromCodePoint(cp));
      i += 3;
      continue;
    }
    if ((b0 & 0xf8) === 0xf0) {
      if (i + 3 >= bytes.length) return null;
      const b1 = bytes[i + 1]!;
      const b2 = bytes[i + 2]!;
      const b3 = bytes[i + 3]!;
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (cp < 0x10000 || cp > 0x10ffff) return null;
      chunks.push(String.fromCodePoint(cp));
      i += 4;
      continue;
    }
    return null;
  }
  return chunks.join('');
}

function decodeWindows1252(bytes: Uint8Array): string {
  const chars: string[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i]!;
    if (b >= 0x80 && b <= 0x9f) {
      chars.push(String.fromCharCode(CP1252_80_TO_9F[b - 0x80]!));
    } else {
      chars.push(String.fromCharCode(b));
    }
  }
  return chars.join('');
}

export function decodeCsvBytes(bytes: Uint8Array): DecodedCsvResult {
  const hasBom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const slice = hasBom ? bytes.subarray(3) : bytes;
  const utf8Text = tryDecodeUtf8Strict(slice);
  if (utf8Text !== null) {
    return {
      encoding: 'utf-8',
      text: utf8Text,
    };
  }
  return {
    encoding: 'windows-1252',
    text: decodeWindows1252(bytes),
  };
}

export interface ParsedCsvMatrix {
  rows: string[][];
  totalRawRows: number;
}

export function parseCsvMatrix(
  text: string,
  maxRows: number = IMPORT_LIMITS.MAX_ROWS + IMPORT_LIMITS.HEADER_SCAN_MAX_ROWS,
): ParsedCsvMatrix {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField);
      currentField = '';
      if (currentRow.some((cell) => cell.trim() !== '')) {
        rows.push(currentRow);
        if (rows.length > maxRows) {
          throw new Error(`CSV_ROW_LIMIT_EXCEEDED:${maxRows}`);
        }
      }
      currentRow = [];
    } else if (ch === '\n') {
      currentRow.push(currentField);
      currentField = '';
      if (currentRow.some((cell) => cell.trim() !== '')) {
        rows.push(currentRow);
        if (rows.length > maxRows) {
          throw new Error(`CSV_ROW_LIMIT_EXCEEDED:${maxRows}`);
        }
      }
      currentRow = [];
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new Error('CSV_UNTERMINATED_QUOTE');
  }

  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim() !== '')) {
      rows.push(currentRow);
      if (rows.length > maxRows) {
        throw new Error(`CSV_ROW_LIMIT_EXCEEDED:${maxRows}`);
      }
    }
  }

  return { rows, totalRawRows: rows.length };
}
