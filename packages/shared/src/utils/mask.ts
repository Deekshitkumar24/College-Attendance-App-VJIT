const SENSITIVE_KEY_PATTERN =
  /password|token|otp|code|secret|hash|recovery|cookie|authorization|mfa/i;

export function maskEmail(email: string | null | undefined): string {
  if (!email) {
    return '[none]';
  }
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) {
    return '[masked-email]';
  }
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length === 1) {
    return `*@${domain}`;
  }
  return `${local[0]}***@${domain}`;
}

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) {
    return '[none]';
  }
  const trimmed = phone.trim();
  if (trimmed.length <= 4) {
    return '****';
  }
  const last4 = trimmed.slice(-4);
  if (trimmed.startsWith('+') && trimmed.length >= 7) {
    const cc = trimmed.slice(0, 3);
    const stars = '*'.repeat(Math.max(2, trimmed.length - 7));
    return `${cc}${stars}${last4}`;
  }
  return `${'*'.repeat(Math.max(4, trimmed.length - 4))}${last4}`;
}

export function redactLogFields<T extends Record<string, unknown>>(input: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else if (key.toLowerCase().includes('email') && typeof value === 'string') {
      out[key] = maskEmail(value);
    } else if (key.toLowerCase().includes('phone') && typeof value === 'string') {
      out[key] = maskPhone(value);
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = redactLogFields(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}
