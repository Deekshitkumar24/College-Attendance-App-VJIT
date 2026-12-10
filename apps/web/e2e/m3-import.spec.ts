import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const ROOT_DIR = path.resolve(process.cwd(), '../..');

function decodeBase32(base32: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = base32.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotp(secretBase32: string): string {
  const key = decodeBase32(secretBase32);
  const step = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 0x1_0000_0000), 0);
  buf.writeUInt32BE(step >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binCode =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(binCode % 1_000_000).padStart(6, '0');
}

interface E2eCreds {
  admin: { institutionalId: string; password: string; totpSecret: string };
  dual: { institutionalId: string; password: string };
}

test.describe('AttendPro M3 Student Roster Import Centre & WCAG 2.2 AA', () => {
  let creds: E2eCreds;

  test.beforeAll(() => {
    const raw = execFileSync('node', ['infra/seed/src/e2e-m1-setup.mjs'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    const lastLine = raw.trim().split(/\r?\n/).pop()!;
    creds = JSON.parse(lastLine) as E2eCreds;
  });

  test('renders Import Centre for MAIN_ADMIN, uploads fail-closed/live-scanned CSV cleanly, and passes WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Institutional ID or Email').fill(creds.admin.institutionalId);
    await page.getByLabel('Password').fill(creds.admin.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page.getByLabel('Authenticator or Recovery Code')).toBeVisible();
    await page.getByLabel('Authenticator or Recovery Code').fill(generateTotp(creds.admin.totpSecret));
    await page.getByRole('button', { name: 'Verify & Continue' }).click();
    await expect(page).toHaveURL('/admin');

    await page.getByRole('button', { name: 'Import Centre' }).click();
    await expect(
      page.getByRole('heading', { name: 'Upload Student Roster (.xlsx, .xls, .csv)' }),
    ).toBeVisible();

    // Check WCAG 2.2 AA accessibility on Import Centre screen
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Upload a CSV roster file (when Q-07 scanner is unconfigured, server deterministically
    // stores the file and fails closed at SCAN_UNAVAILABLE_RETRYABLE without fabricating SCAN_PASSED)
    await page.locator('#m3-file-input').setInputFiles({
      name: 'e2e-roster.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Admission No,Roll No,Student Name,Dept,Programme,Year,Sem,Section\nE2E001,001,Aarav Test,CAC,BTECH-CS,2026-27,1,CAC-A\n',
        'utf8',
      ),
    });

    await page.getByRole('button', { name: 'Upload & Run Malware Scan' }).click();
    await expect(page.getByText(/Active Import: e2e-roster\.csv/i)).toBeVisible();
    await expect(page.getByText(/Auto scans used:/i)).toBeVisible();

    // Re-check accessibility after active job state is displayed
    const axeAfter = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axeAfter.violations).toEqual([]);
  });

  test('hides MAIN_ADMIN-only invite controls from INCHARGE Import Centre and passes WCAG 2.2 AA', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Institutional ID or Email').fill(creds.dual.institutionalId);
    await page.getByLabel('Password').fill(creds.dual.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page).toHaveURL('/incharge');
    await page.getByRole('button', { name: 'Import Centre' }).click();
    await expect(
      page.getByRole('heading', { name: 'Upload Student Roster (.xlsx, .xls, .csv)' }),
    ).toBeVisible();
    await expect(page.getByText('Student Activation Invitations (Main Admin Only)')).toBeHidden();

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
  });
});
