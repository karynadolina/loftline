function requiresQueryId(raceId: string): boolean {
  return raceId === '.' || raceId === '..';
}

export function raceHref(raceId: string): string {
  return requiresQueryId(raceId)
    ? '/race?' + new URLSearchParams({ race_id: raceId }).toString()
    : '/race/' + encodeURIComponent(raceId);
}

export function reviewHref(
  filters: {
    race_id?: string;
    timer_id?: string;
    issue_id?: string;
  } = {},
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  return '/review' + (query.size ? '?' + query.toString() : '');
}

export function timerHref(timerId: string, startSequence?: number | null): string {
  const query = new URLSearchParams({ timer_id: timerId });
  if (startSequence !== undefined)
    query.set('segment_start', startSequence === null ? 'initial' : String(startSequence));
  return '/timers?' + query.toString();
}

export function arrivalHref(raceId: string, timerId: string, sequence: number): string {
  const href = raceHref(raceId);
  const separator = href.includes('?') ? '&' : '?';
  return (
    href +
    separator +
    new URLSearchParams({ tab: 'audit', timer_id: timerId, seq: String(sequence) }).toString()
  );
}

export function eventJournalHref(filters: {
  race_id?: string;
  timer_id?: string;
  type?: string;
  ring?: string;
}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value);
  }
  return '/activity' + (query.size ? '?' + query.toString() : '');
}

export function raceApiHref(raceId: string, suffix: '' | '/export.csv' = ''): string {
  return requiresQueryId(raceId)
    ? '/api/race' + suffix + '?' + new URLSearchParams({ race_id: raceId }).toString()
    : '/api/races/' + encodeURIComponent(raceId) + suffix;
}

export function readRaceId(pathname: string, search: string): string | null {
  if (pathname === '/race') {
    const values = new URLSearchParams(search).getAll('race_id');
    return values.length === 1 && values[0] ? values[0] : null;
  }
  if (!pathname.startsWith('/race/')) return null;
  const segment = pathname.slice('/race/'.length).replace(/\/+$/, '');
  if (!segment || segment.includes('/')) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}
