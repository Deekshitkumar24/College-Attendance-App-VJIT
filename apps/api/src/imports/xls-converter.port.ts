import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export class XlsConverterUnavailableError extends Error {
  readonly code = 'XLS_CONVERTER_UNAVAILABLE';
  constructor(message: string) {
    super(message);
    this.name = 'XlsConverterUnavailableError';
  }
}

export interface XlsConversionResult {
  xlsxBuffer: Buffer;
  sha256: string;
}

export interface XlsConverterPort {
  isAvailable(): boolean;
  convertXlsToXlsx(xlsBuffer: Buffer, originalFilename: string): Promise<XlsConversionResult>;
}

export const XLS_CONVERTER_PORT = Symbol('XLS_CONVERTER_PORT');

/**
 * Strict headless LibreOffice `.xls -> .xlsx` converter configured via `XLS_CONVERTER_PATH`.
 * Throws `XlsConverterUnavailableError` (mapped to HTTP 501) when unavailable; never uses a JS fallback.
 */
export class LibreOfficeXlsConverterAdapter implements XlsConverterPort {
  private readonly converterPath: string;
  private readonly timeoutMs: number;

  constructor(converterPath?: string, timeoutMs = 45_000) {
    this.converterPath = converterPath?.trim() || (process.env.XLS_CONVERTER_PATH || '').trim();
    this.timeoutMs = timeoutMs;
  }

  isAvailable(): boolean {
    return Boolean(this.converterPath) && fsSync.existsSync(this.converterPath);
  }

  async convertXlsToXlsx(xlsBuffer: Buffer, originalFilename: string): Promise<XlsConversionResult> {
    if (!this.isAvailable()) {
      throw new XlsConverterUnavailableError(
        'Legacy .xls conversion unavailable: configure XLS_CONVERTER_PATH pointing to LibreOffice soffice executable.',
      );
    }

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'attendpro-xls-'));
    const profileDir = path.join(workDir, 'lo-profile');
    const inFile = path.join(
      workDir,
      (path.basename(originalFilename, path.extname(originalFilename)).replace(/[^a-zA-Z0-9_-]/g, '_') ||
        'upload') + '.xls',
    );
    const outFile = path.join(workDir, `${path.basename(inFile, '.xls')}.xlsx`);

    try {
      await fs.mkdir(profileDir, { recursive: true });
      await fs.writeFile(inFile, xlsBuffer);

      await execFileAsync(
        this.converterPath,
        [
          `--env:UserInstallation=${pathToFileURL(profileDir).href}`,
          '--headless',
          '--norestore',
          '--invisible',
          '--nolockcheck',
          '--convert-to',
          'xlsx',
          '--outdir',
          workDir,
          inFile,
        ],
        {
          timeout: this.timeoutMs,
          windowsHide: true,
        },
      );

      const xlsxBuffer = await fs.readFile(outFile);
      const sha256 = crypto.createHash('sha256').update(xlsxBuffer).digest('hex');
      return { xlsxBuffer, sha256 };
    } catch (error) {
      if (error instanceof XlsConverterUnavailableError) {
        throw error;
      }
      throw new Error(
        `XLS_CONVERSION_FAILED: ${error instanceof Error ? error.message : 'LibreOffice conversion failed'}`,
        { cause: error },
      );
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
