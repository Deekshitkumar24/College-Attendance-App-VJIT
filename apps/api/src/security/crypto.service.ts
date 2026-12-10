import crypto from 'node:crypto';
import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';

interface KeyRing {
  activeVersion: string;
  keys: Map<string, Buffer>;
}

function parseKeyMaterial(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.length === 32) {
    return b64;
  }
  throw new Error('MFA encryption key must be 32 bytes (64 hex chars or 32-byte base64).');
}

@Injectable()
export class CryptoService {
  private loadKeyRing(): KeyRing {
    const activeVersion = (process.env.MFA_ENCRYPTION_KEY_VERSION || 'v1').trim();
    const activeRaw = process.env.MFA_ENCRYPTION_KEY;
    if (!activeRaw) {
      throw new Error('MFA_ENCRYPTION_KEY is not configured.');
    }

    const keys = new Map<string, Buffer>();
    keys.set(activeVersion, parseKeyMaterial(activeRaw));

    const prevRaw = (process.env.MFA_ENCRYPTION_KEYS_PREVIOUS || '').trim();
    if (prevRaw) {
      for (const entry of prevRaw.split(',')) {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        const idx = trimmed.indexOf(':');
        if (idx <= 0) {
          throw new Error(`Invalid MFA_ENCRYPTION_KEYS_PREVIOUS entry "${trimmed}"`);
        }
        keys.set(trimmed.slice(0, idx).trim(), parseKeyMaterial(trimmed.slice(idx + 1).trim()));
      }
    }

    return { activeVersion, keys };
  }

  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  async verifyPassword(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  sha256Hex(value: string): string {
    return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
  }

  generateToken(byteLength = 32): string {
    return crypto.randomBytes(byteLength).toString('hex');
  }

  generateNumericOtp(): string {
    return String(crypto.randomInt(100000, 1000000));
  }

  generateRecoveryCodes(count = 10): string[] {
    const codes: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const hex = crypto.randomBytes(6).toString('hex').toUpperCase();
      codes.push(`${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`);
    }
    return codes;
  }

  normalizeRecoveryCode(code: string): string {
    const clean = code.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
    if (clean.length === 12) {
      return `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
    }
    return code.trim().toUpperCase();
  }

  encryptMfaSecret(secretBase32: string): string {
    const ring = this.loadKeyRing();
    const key = ring.keys.get(ring.activeVersion);
    if (!key) {
      throw new Error(`Active MFA key version "${ring.activeVersion}" missing.`);
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${ring.activeVersion}:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
  }

  decryptMfaSecret(envelope: string): string {
    const parts = envelope.split(':');
    if (parts.length !== 4) {
      throw new Error('Malformed encrypted MFA secret envelope.');
    }
    const [version, ivStr, tagStr, ctStr] = parts;
    const ring = this.loadKeyRing();
    const key = ring.keys.get(version!);
    if (!key) {
      throw new Error(`Unknown MFA key version "${version}".`);
    }
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivStr!, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagStr!, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(ctStr!, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  async createTotpProvisioning(accountLabel: string): Promise<{
    secretBase32: string;
    otpauthUri: string;
    qrDataUrl: string;
    encryptedSecret: string;
  }> {
    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = new OTPAuth.TOTP({
      issuer: 'AttendPro',
      label: accountLabel,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    });
    const otpauthUri = totp.toString();
    const qrDataUrl = await QRCode.toDataURL(otpauthUri);
    const encryptedSecret = this.encryptMfaSecret(secret.base32);
    return {
      secretBase32: secret.base32,
      otpauthUri,
      qrDataUrl,
      encryptedSecret,
    };
  }

  verifyTotpCode(encryptedSecret: string, code: string): boolean {
    try {
      const secretBase32 = this.decryptMfaSecret(encryptedSecret);
      const totp = new OTPAuth.TOTP({
        issuer: 'AttendPro',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(secretBase32),
      });
      const delta = totp.validate({ token: code.trim(), window: 1 });
      return delta !== null;
    } catch {
      return false;
    }
  }
}
