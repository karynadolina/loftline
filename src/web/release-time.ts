import { parseInstant } from '../domain/time';

type LocalRelease = { status: 'valid'; instant: string } | { status: 'invalid' | 'ambiguous' };

function localTimestamp(value: Date): string {
  const part = (amount: number, digits = 2) => String(amount).padStart(digits, '0');
  return (
    part(value.getFullYear(), 4) +
    '-' +
    part(value.getMonth() + 1) +
    '-' +
    part(value.getDate()) +
    'T' +
    part(value.getHours()) +
    ':' +
    part(value.getMinutes()) +
    ':' +
    part(value.getSeconds()) +
    '.' +
    part(value.getMilliseconds(), 3)
  );
}

export function resolveLocalRelease(value: string): LocalRelease {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match?.[1]) return { status: 'invalid' };
  const expected = match[1] + ':' + (match[2] ?? '00') + '.' + (match[3] ?? '').padEnd(3, '0');
  const selected = new Date(value);
  if (!Number.isFinite(selected.getTime()) || localTimestamp(selected) !== expected)
    return { status: 'invalid' };
  const instant = selected.toISOString();
  try {
    parseInstant(instant);
  } catch {
    return { status: 'invalid' };
  }
  const localEpoch = Date.parse(expected + 'Z');
  for (let hours = -48; hours <= 48; hours += 1) {
    const probe = new Date(selected.getTime() + hours * 3600000);
    const offset = probe.getTime() - Date.parse(localTimestamp(probe) + 'Z');
    if (!Number.isFinite(offset)) continue;
    const candidate = new Date(localEpoch + offset);
    if (candidate.getTime() !== selected.getTime() && localTimestamp(candidate) === expected)
      return { status: 'ambiguous' };
  }
  return { status: 'valid', instant };
}
