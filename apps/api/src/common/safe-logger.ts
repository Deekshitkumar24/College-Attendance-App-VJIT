import { redactLogFields } from '@attendpro/shared';

export function logSafe(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...redactLogFields(fields),
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else if ((process.env.LOG_LEVEL || 'info') !== 'silent') {
    console.log(line);
  }
}
