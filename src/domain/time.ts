const instantPattern = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(?:Z|\+00:00)$/;
const derivedInstantPattern =
  /^((?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(?:Z|\+00:00)$/;

export const nanosecondsPerMillisecond = 1_000_000n;
export const nanosecondsPerMinute = 60_000_000_000n;

function parseUtcInstant(value: string, pattern: RegExp): bigint {
  const match = pattern.exec(value);
  if (!match?.[1]) {
    throw new RangeError('Expected an ISO 8601 UTC timestamp with at most nine fractional digits');
  }

  const milliseconds = Date.parse(`${match[1]}Z`);
  if (
    !Number.isFinite(milliseconds) ||
    new Date(milliseconds).toISOString().slice(0, -5) !== match[1]
  ) {
    throw new RangeError('Timestamp contains an invalid calendar date or time');
  }

  return BigInt(milliseconds) * nanosecondsPerMillisecond + BigInt((match[2] ?? '').padEnd(9, '0'));
}

export function parseInstant(value: string): bigint {
  return parseUtcInstant(value, instantPattern);
}

export function parseDerivedInstant(value: string): bigint {
  return parseUtcInstant(value, derivedInstantPattern);
}

export function formatInstant(value: bigint): string {
  let seconds = value / 1_000_000_000n;
  let fraction = value % 1_000_000_000n;
  if (fraction < 0n) {
    seconds -= 1n;
    fraction += 1_000_000_000n;
  }

  const base = new Date(Number(seconds * 1_000n)).toISOString().slice(0, -5);
  const digits = fraction.toString().padStart(9, '0').replace(/0+$/, '').padEnd(3, '0');
  return `${base}.${digits}Z`;
}

export function millisecondsFromNanoseconds(value: bigint): number {
  return Number(value) / Number(nanosecondsPerMillisecond);
}
