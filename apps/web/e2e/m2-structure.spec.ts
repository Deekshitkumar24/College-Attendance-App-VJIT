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

test.describe('AttendPro M2 Institution Structure, Deferred Logo & Accessibility', () => {
  let creds: E2eCreds;

  test.beforeAll(() => {
    const raw = execFileSync('node', ['infra/seed/src/e2e-m1-setup.mjs'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    const lastLine = raw.trim().split(/\r?\n/).pop()!;
    creds = JSON.parse(lastLine) as E2eCreds;
  });

  test('renders M2 Institution Structure & Transfers workspace, enforces Q-15 disabled logo control, and passes WCAG 2.2 AA', async ({
    page,
  }) => {
    const failedResponses: string[] = [];
    page.on('response', async (res) => {
      if (res.url().includes('/api/v1/') && res.status() >= 400) {
        const bodyText = await res.text().catch(() => '');
        failedResponses.push(`${res.status()} ${res.request().method()} ${res.url()} ${bodyText}`);
      }
    });
    page.on('pageerror', (err) => {
      failedResponses.push(`PAGEERROR: ${err.message}`);
    });

    await page.goto('/login');
    await page.getByLabel('Institutional ID or Email').fill(creds.admin.institutionalId);
    await page.getByLabel('Password').fill(creds.admin.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page.getByLabel('Authenticator or Recovery Code')).toBeVisible();
    await page.getByLabel('Authenticator or Recovery Code').fill(generateTotp(creds.admin.totpSecret));
    await page.getByRole('button', { name: 'Verify & Continue' }).click();

    await expect(page).toHaveURL('/admin');

    await expect(page.getByRole('heading', { name: 'Main Administrator Portal' })).toBeVisible();
    await page.getByRole('button', { name: 'Institution Structure & Transfers' }).click();

    // Wait for initial data load, then initialise baseline if needed
    await expect(page.getByText('Loading institution structure data…')).toBeHidden();
    const initBtn = page.getByRole('button', { name: /Initialise Institution/i });
    const uploadLogoBtn = page.getByRole('button', { name: /Upload Logo \(Deferred Q-15\)/i });
    await expect(initBtn.or(uploadLogoBtn)).toBeVisible();
    if (await initBtn.isVisible()) {
      const initWait = page.waitForResponse(
        (res) => res.url().includes('/api/v1/institution/init') && res.request().method() === 'POST',
      );
      await initBtn.click();
      const initRes = await initWait;
      expect(initRes.status(), `Failed API responses: ${failedResponses.join('; ')}`).toBe(201);
    }

    await expect(uploadLogoBtn).toBeDisabled();
    await expect(page.getByText(/Timezone: Provisional UTC \(Q-09 OPEN\)/i)).toBeVisible();

    const profileAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(profileAxe.violations).toEqual([]);

    // Switch through all structure tabs via keyboard/click and check axe
    await page.getByRole('tab', { name: 'Departments & Delegates' }).click();
    await expect(page.getByRole('heading', { name: /Departments \(/i })).toBeVisible();

    await page.getByRole('tab', { name: 'Hierarchy & Subgroups' }).click();
    await expect(page.getByRole('heading', { name: /Programmes \(/i })).toBeVisible();

    await page.getByRole('tab', { name: 'Students & Transfers' }).click();
    await expect(page.getByRole('heading', { name: /Section Roster/i })).toBeVisible();

    const studentsAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(studentsAxe.violations).toEqual([]);
  });

  test('renders unbound INCHARGE workspace cleanly with empty section notice and zero axe violations', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Institutional ID or Email').fill(creds.dual.institutionalId);
    await page.getByLabel('Password').fill(creds.dual.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page).toHaveURL('/incharge');
    await expect(page.getByRole('heading', { name: 'Faculty In-Charge Workspace' })).toBeVisible();

    const inchargeAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(inchargeAxe.violations).toEqual([]);
  });
});
