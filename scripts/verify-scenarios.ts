import assert from 'node:assert/strict';
import { projectEvents } from '../src/domain/project.js';
import { validateEvent } from '../src/server/validation.js';
import { buildScenario } from '../src/simulator/scenarios.js';
import type { SimulationScenario } from '../src/shared/contracts.js';

const scenarios: SimulationScenario[] = [
  'clean',
  'power_cut',
  'late_delivery',
  'ring_change',
  'mixed',
  'unresolved',
];
let checks = 0;
for (const scenario of scenarios) {
  for (let seed = 0; seed < 30; seed += 1) {
    const fixture = buildScenario({ raceId: 'oracle-' + scenario + '-' + seed, scenario, seed });
    const events = fixture.events.map(validateEvent);
    const projection = projectEvents(events);
    const results = projection.races[0]?.results.map(({ ring, speed_m_per_min }) => ({
      ring,
      speed_m_per_min,
    }));
    assert.deepEqual(results, fixture.expected, scenario + ' seed ' + seed);
    checks += 1;
  }
}
console.log('Independent scenario oracle checks passed: ' + checks);
