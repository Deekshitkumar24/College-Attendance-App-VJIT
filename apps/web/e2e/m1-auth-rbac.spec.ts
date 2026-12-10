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

let creds: E2eCreds;

test.describe('AttendPro M1 Unified Login, MFA, Role Switcher, Boundaries & WCAG 2.2 AA', () => {
  test.beforeAll(() => {
    const raw = execFileSync('node', ['infra/seed/src/e2e-m1-setup.mjs'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    const lastLine = raw.trim().split(/\r?\n/).pop()!;
    creds = JSON.parse(lastLine) as E2eCreds;
  });

  test('redirects signed-out protected route to /login, shows uniform failure message, and passes axe on /login and /forgot-password', async ({
    page,
  }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
    await expect(page.getByRole('heading', { name: 'Sign in to AttendPro' })).toBeVisible();

    await page.getByLabel('Institutional ID or Email').fill('nonexistent-id-999');
    await page.getByLabel('Password').fill('WrongPassword!2026');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Invalid institutional ID/email or password.' }),
    ).toBeVisible();

    const loginAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(loginAxe.violations).toEqual([]);

    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL('/forgot-password');
    await page.getByLabel('Institutional ID or Email').fill('unknown-e2e@attendpro.local');
    await page.getByRole('button', { name: 'Send Reset Instructions' }).click();
    await expect(
      page.getByText(/If an active account matches that identifier/i),
    ).toBeVisible();

    const forgotAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(forgotAxe.violations).toEqual([]);
  });

  test('supports multi-role sign-in, header role switcher, role boundary denial without data, and /account/security axe check', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Institutional ID or Email').fill(creds.dual.institutionalId);
    await page.getByLabel('Password').fill(creds.dual.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page).toHaveURL('/incharge');
    await expect(page.getByRole('heading', { name: 'Faculty In-Charge Workspace' })).toBeVisible();

    // Switch role in header from INCHARGE -> FACULTY
    await page.getByLabel('Switch active role').selectOption('FACULTY');
    await expect(page).toHaveURL('/faculty');
    await expect(page.getByRole('heading', { name: 'Subject Faculty Portal' })).toBeVisible();

    // Unauthorized role access shows clear boundary and zero protected admin data
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'You do not have access to this page' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Main Administrator Portal' })).toHaveCount(0);

    // Account security & active sessions accessible + passes WCAG 2.2 AA
    await page.goto('/account/security');
    await expect(page.getByRole('heading', { name: 'Account Security & Sessions' })).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();

    const secAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(secAxe.violations).toEqual([]);

    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL('/login');
  });

  test('enforces MAIN_ADMIN TOTP MFA on /login and renders /admin and /audit with zero axe violations', async ({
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
    await expect(page.getByRole('heading', { name: 'Main Administrator Portal' })).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();

    const adminAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(adminAxe.violations).toEqual([]);

    await page.getByRole('link', { name: 'Audit Log' }).click();
    await expect(page).toHaveURL('/audit');
    await expect(page.getByRole('heading', { name: 'Audit Event Explorer (Read-Only)' })).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();

    const auditAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(auditAxe.violations).toEqual([]);
  });
});
