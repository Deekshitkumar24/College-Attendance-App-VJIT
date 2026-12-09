import { describe, expect, it } from 'vitest';
import { maskEmail, maskPhone, redactLogFields } from './mask.js';

describe('PII & secret log masking helpers', () => {
  it('masks email local part while preserving domain', () => {
    expect(maskEmail('hod.cac@vjit.test')).toBe('h***@vjit.test');
    expect(maskEmail('a@vjit.test')).toBe('*@vjit.test');
    expect(maskEmail(null)).toBe('[none]');
  });

  it('masks phone numbers showing only country hint and last 4 digits', () => {
    expect(maskPhone('+919876543210')).toBe('+91******3210');
    expect(maskPhone('9876543210')).toBe('******3210');
    expect(maskPhone(undefined)).toBe('[none]');
  });

  it('redacts sensitive credential, OTP, token, and MFA fields recursively', () => {
    const sanitized = redactLogFields({
      email: 'faculty1@vjit.test',
      phone: '+919988776655',
      password: 'VerySecretPassword123',
      passwordHash: '$argon2id$secret',
      mfaSecretEnc: 'v1:abc:def:ghi',
      otpCode: '123456',
      recoveryCodes: ['AAAA-BBBB'],
      nested: {
        activationToken: 'tok_secret',
        safeField: 'CAC',
      },
    });

    expect(sanitized.email).toBe('f***@vjit.test');
    expect(sanitized.phone).toBe('+91******6655');
    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.passwordHash).toBe('[REDACTED]');
    expect(sanitized.mfaSecretEnc).toBe('[REDACTED]');
    expect(sanitized.otpCode).toBe('[REDACTED]');
    expect(sanitized.recoveryCodes).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).activationToken).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).safeField).toBe('CAC');
  });
});
