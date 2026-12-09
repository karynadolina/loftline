import { describe, expect, it } from 'vitest';
import { projectEvents } from '../../src/domain/project.js';
import { exportCsv } from '../../src/server/views.js';

function exportRing(ring: string) {
  const projection = projectEvents([
    {
      type: 'race',
      race_id: 'csv-security',
      release_at: '2026-06-01T07:00:00Z',
      entries: [{ ring, loft_id: 'loft' }],
      distances_m: { loft: 60000 },
    },
    {
      type: 'arrival',
      timer_id: 'timer',
      seq: 1,
      race_id: 'csv-security',
      ring,
      clock: '2026-06-01T08:00:00Z',
    },
  ]);
  return exportCsv(projection.races[0]!);
}

describe('CSV identifier isolation', () => {
  it.each(['＝', '＋', '－', '＠'])(
    'protects a full-width formula prefix used by some spreadsheet locales: %s',
    (prefix) => {
      expect(exportRing(prefix + '1+2')).toContain('"\'' + prefix + '1+2"');
    },
  );

  it('keeps quotes, field delimiters and embedded line breaks inside the escaped identifier', () => {
    const csv = exportRing('=1,"\r\n=2');
    expect(csv).toContain('"1","\'=1,""\r\n=2","loft","1000.00"');
  });
});
