import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const BREACHED_PASSWORDS = new Set([
  'password123',
  'password1234',
  '1234567890',
  '12345678901',
  '123456789012',
  'qwerty12345',
  'qwertyuiop',
  'admin12345',
  'admin@1234',
  'welcome1234',
  'attendpro123',
  'letmein1234',
  'passw0rd123',
  'iloveyou123',
  'changeme123',
]);

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function generateBase32Secret(byteLength = 20) {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function generateRecoveryCodes(count = 10) {
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    const raw = crypto.randomBytes(6).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`);
  }
  return codes;
}

export function parseKeyMaterial(raw) {
  const trimmed = (raw || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.length === 32) {
    return b64;
  }
  throw new Error('MFA encryption key must be 32 bytes (64 hex chars or 32-byte base64)');
}

export function loadKeyRing(env = process.env) {
  const activeVersion = (env.MFA_ENCRYPTION_KEY_VERSION || 'v1').trim();
  const activeKeyRaw = env.MFA_ENCRYPTION_KEY;
  if (!activeKeyRaw) {
    throw new Error('MFA_ENCRYPTION_KEY is required');
  }
  const keys = new Map();
  keys.set(activeVersion, parseKeyMaterial(activeKeyRaw));

  const previousRaw = (env.MFA_ENCRYPTION_KEYS_PREVIOUS || '').trim();
  if (previousRaw) {
    for (const pair of previousRaw.split(',')) {
      const trimmedPair = pair.trim();
      if (!trimmedPair) continue;
      const idx = trimmedPair.indexOf(':');
      if (idx <= 0) {
        throw new Error(`Invalid MFA_ENCRYPTION_KEYS_PREVIOUS entry "${trimmedPair}"`);
      }
      const ver = trimmedPair.slice(0, idx).trim();
      const mat = trimmedPair.slice(idx + 1).trim();
      keys.set(ver, parseKeyMaterial(mat));
    }
  }

  return { activeVersion, keys };
}

export function encryptMfaSecret(plaintext, keyRing) {
  const key = keyRing.keys.get(keyRing.activeVersion);
  if (!key) {
    throw new Error(`Active key version "${keyRing.activeVersion}" missing`);
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${keyRing.activeVersion}:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptMfaSecret(envelope, keyRing) {
  const parts = envelope.split(':');
  if (parts.length !== 4) {
    throw new Error('Invalid encrypted MFA secret envelope format');
  }
  const [version, ivStr, tagStr, ctStr] = parts;
  const key = keyRing.keys.get(version);
  if (!key) {
    throw new Error(`Unknown MFA key version "${version}"`);
  }
  const iv = Buffer.from(ivStr, 'base64url');
  const tag = Buffer.from(tagStr, 'base64url');
  const ct = Buffer.from(ctStr, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

export function validateBootstrapPassword(password) {
  if (typeof password !== 'string' || password.length < 10) {
    return 'Password must be at least 10 characters long.';
  }
  if (BREACHED_PASSWORDS.has(password.toLowerCase())) {
    return 'This password appears in a known breached password list; choose another.';
  }
  return null;
}

export function maskEmailForCli(email) {
  if (!email) return '';
  const at = email.indexOf('@');
  if (at <= 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

