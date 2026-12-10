import * as OTPAuth from 'otpauth';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CryptoService } from './crypto.service.js';

describe('CryptoService', () => {
  const prevKey = process.env.MFA_ENCRYPTION_KEY;
  const prevVer = process.env.MFA_ENCRYPTION_KEY_VERSION;
  const prevOld = process.env.MFA_ENCRYPTION_KEYS_PREVIOUS;

  beforeEach(() => {
    process.env.MFA_ENCRYPTION_KEY_VERSION = 'v1';
    process.env.MFA_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.MFA_ENCRYPTION_KEYS_PREVIOUS = '';
  });

  afterEach(() => {
    process.env.MFA_ENCRYPTION_KEY = prevKey;
    process.env.MFA_ENCRYPTION_KEY_VERSION = prevVer;
    process.env.MFA_ENCRYPTION_KEYS_PREVIOUS = prevOld;
  });

  it('hashes and verifies Argon2id passwords', async () => {
    const svc = new CryptoService();
    const hash = await svc.hashPassword('SecurePass!2026');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await svc.verifyPassword(hash, 'SecurePass!2026')).toBe(true);
    expect(await svc.verifyPassword(hash, 'WrongPassword!')).toBe(false);
  });

  it('encrypts with active key version and decrypts previous key versions during rotation', async () => {
    const svc = new CryptoService();
    const provisioned = await svc.createTotpProvisioning('hod@attendpro.local');
    expect(provisioned.encryptedSecret.startsWith('v1:')).toBe(true);

    // Rotate active key to v2 while keeping v1 in MFA_ENCRYPTION_KEYS_PREVIOUS
    process.env.MFA_ENCRYPTION_KEY_VERSION = 'v2';
    process.env.MFA_ENCRYPTION_KEYS_PREVIOUS = `v1:${'a'.repeat(64)}`;
    process.env.MFA_ENCRYPTION_KEY = 'b'.repeat(64);

    expect(svc.decryptMfaSecret(provisioned.encryptedSecret)).toBe(provisioned.secretBase32);

    const code = new OTPAuth.TOTP({
      issuer: 'AttendPro',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(provisioned.secretBase32),
    }).generate();

    expect(svc.verifyTotpCode(provisioned.encryptedSecret, code)).toBe(true);
    expect(svc.verifyTotpCode(provisioned.encryptedSecret, '000000')).toBe(false);
  });

  it('generates 10 formatted recovery codes and normalizes user formatting', () => {
    const svc = new CryptoService();
    const codes = svc.generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    const clean = codes[0]!.replace(/-/g, '').toLowerCase();
    expect(svc.normalizeRecoveryCode(clean)).toBe(codes[0]);
  });
});
