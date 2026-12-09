# HTTP API

Default base URL: `http://127.0.0.1:3000`. Requests and responses use JSON unless a CSV endpoint is requested. The service has no authentication and is intended for local use. URL-encode identifiers used in path segments or query parameters.

The exact types are in [contracts.ts](../src/shared/contracts.ts); runtime rules are in [validation.ts](../src/server/validation.ts).

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Her confirmation is recorded in [OWNER_REVIEW.md](OWNER_REVIEW.md); the endpoint contracts below describe the implementation covered by that review.

Identifiers retain their exact Unicode text, including surrounding whitespace. Numeric distance entries preserve prototype-shaped loft names such as `__proto__`; this does not permit object-valued prototype payloads. Input timestamps use four-digit-year UTC strings with up to nine fractional digits. Corrected timestamps in detailed responses may use signed six-digit years when calibration moves them outside the input year range.

Requests use an exact hostname allowlist. The defaults are `localhost`, `127.0.0.1`, `[::1]`, and Docker's `app`. Browser requests with an Origin header must match the direct request origin; explicit cross-site or same-site mutations are rejected. Command-line protocol clients do not need to add browser headers. See [Security](SECURITY.md) for configuration and boundaries.

## Public event protocol

### `POST /events`

Send one event object per request with `Content-Type: application/json`. Arrays and unknown object fields are rejected. A successful response means the logical event has been durably accepted, including when it arrived before related metadata.

| Status | Meaning                                       | Body                                              |
| ------ | --------------------------------------------- | ------------------------------------------------- |
| `201`  | New event committed                           | `{"accepted":true,"duplicate":false}`             |
| `200`  | Canonically equivalent event already stored   | `{"accepted":true,"duplicate":true}`              |
| `400`  | Invalid JSON or protocol input                | Error object                                      |
| `403`  | Untrusted hostname or browser origin          | Error object                                      |
| `409`  | Existing event identity has different content | Error object                                      |
| `413`  | Request exceeds the 2 MiB body limit          | Error object                                      |
| `503`  | Storage/service operation could not complete  | Error object; retry the same event after recovery |

The following objects form a complete example. Send each object separately to `/events`; delivery order may be changed.

#### Race definition

```json
{
  "type": "race",
  "race_id": "review-demo",
  "release_at": "2026-06-01T06:00:00Z",
  "entries": [
    { "ring": "A", "loft_id": "west" },
    { "ring": "B-old", "loft_id": "east" }
  ],
  "distances_m": { "west": 60000, "east": 90000 }
}
```

#### Arrival on an initially synchronized timer

```json
{
  "type": "arrival",
  "timer_id": "west-timer",
  "seq": 1,
  "race_id": "review-demo",
  "ring": "A",
  "clock": "2026-06-01T07:00:00Z"
}
```

#### Reboot and an arrival using the reset clock

```json
{
  "type": "power_on",
  "timer_id": "east-timer",
  "seq": 1,
  "clock": "2026-01-01T00:00:00Z"
}
```

```json
{
  "type": "arrival",
  "timer_id": "east-timer",
  "seq": 2,
  "race_id": "review-demo",
  "ring": "B-new",
  "clock": "2026-01-01T00:45:00Z"
}
```

#### Later calibration and replacement notice

```json
{
  "type": "clock_check",
  "timer_id": "east-timer",
  "seq": 3,
  "clock": "2026-01-01T00:50:00Z",
  "true_time": "2026-06-01T06:50:00Z"
}
```

```json
{
  "type": "ring_replaced",
  "old_ring": "B-old",
  "new_ring": "B-new"
}
```

To post a saved example object:

```sh
curl -sS http://127.0.0.1:3000/events -H 'Content-Type: application/json' --data-binary @event.json
```

Identifiers are 1–200 characters of well-formed Unicode without NUL. Sequence numbers are integers from `0` through `Number.MAX_SAFE_INTEGER`. Distances are finite positive numbers no larger than that same maximum. A race accepts up to 10,000 entries and 10,000 loft-distance keys, with unique entry-ring numbers and a distance for every entered loft. Supported times are valid four-digit-year UTC timestamps using `Z` or `+00:00`, with up to nine fractional digits.

Deduplication uses timer identity `(timer_id, seq)`, race identity `race_id`, or directed replacement identity `(old_ring, new_ring)`. It ignores object-key order, race-entry order, and equivalent UTC timestamp spelling. The originally accepted logical payload is retained; retries do not overwrite it.

### `GET /races/{race_id}/results`

Returns only established arrivals, in exact-speed order. The response is a bare array with exactly `ring` and `speed_m_per_min` per item. Rings come from the race's `entries`.

After the example above:

```sh
curl -sS http://127.0.0.1:3000/races/review-demo/results
```

```json
[
  { "ring": "B-old", "speed_m_per_min": 2000 },
  { "ring": "A", "speed_m_per_min": 1000 }
]
```

Speeds are JSON numbers rounded to two decimal places; insignificant trailing zeroes are not required in JSON. A known race with no established arrivals returns `[]`. An unknown race returns `404`. Later events can revise this array, even after administrative race closure.

## Application endpoints

| Method and path                              | Purpose                                                                                                        |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                | Checks a live PostgreSQL query and returns `{"status":"ok","database":"ready"}`.                               |
| `GET /api/overview`                          | Revision, season counts, race summaries, bird statistics, timer intervals, recent events, and simulator state. |
| `GET /api/races/{race_id}`                   | Race definition, results with provenance, entry states, arrival decisions, unresolved count, and summary.      |
| `PATCH /api/races/{race_id}`                 | Update a display name and/or administrative closure.                                                           |
| `GET /api/races/{race_id}/export.csv`        | Download established standings and their calculation inputs as UTF-8 CSV.                                      |
| `GET /api/race?race_id={race_id}`            | Internal query-based equivalent for identifiers that browsers normalize in a path.                             |
| `PATCH /api/race?race_id={race_id}`          | Update the race selected by the exact query identifier.                                                        |
| `GET /api/race/export.csv?race_id={race_id}` | Export the race selected by the exact query identifier.                                                        |
| `GET /api/events`                            | Filtered, paginated accepted-event journal.                                                                    |
| `GET /api/review`                            | Active causes and informational observations, with exact impact counts and source references.                  |
| `POST /api/race-registrations`               | Atomically validate all known ring identities before accepting an organizer-created race.                      |
| `POST /api/ring-replacements/preview`        | Preview a documented ring replacement without writing an event.                                                |
| `POST /api/ring-replacements`                | Commit the previewed replacement after rechecking current relevant evidence.                                   |
| `POST /api/clock-checks/preview`             | Preview an actual observed clock check.                                                                        |
| `POST /api/clock-checks`                     | Commit the reviewed clock check.                                                                               |
| `POST /api/power-ons/preview`                | Preview a recovered historical restart record.                                                                 |
| `POST /api/power-ons`                        | Commit the reviewed restart record.                                                                            |
| `GET /api/simulation`                        | Read saved simulator settings and the most recent heartbeat.                                                   |
| `PATCH /api/simulation`                      | Update pause, scenario, seed, or delivery interval.                                                            |
| `POST /api/simulation/heartbeat`             | Record simulator liveness and delivery counters.                                                               |

### Race administration

`PATCH /api/races/review-demo` accepts one or both fields:

```json
{ "name": "Club championship", "closed": true }
```

Names are trimmed, nonempty strings of up to 120 characters, or `null` to remove a custom name. `closed: false` reopens the race. The response contains `race_id`, `name`, and `closed_at`. Closing affects completion statistics; it does not reject new evidence or freeze a result.

The CSV includes rank, entry ring, loft, speed, distance, duration, corrected arrival UTC, timer ID and sequence, observed ring, raw clock, and clock offset. Text cells are quoted and formula-prefixed strings are escaped for spreadsheet use.

### Detailed result and arrival states

A result includes `rank`, `distance_m`, `duration_ms`, `arrival_at`, `timer_id`, `seq`, `observed_ring`, `clock`, and `offset_ms` alongside the public fields. Millisecond display values may be fractional; exact calculation does not use those rounded display numbers.

| Arrival status             | Interpretation                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `counted`                  | Established first valid arrival for this entry.                                                             |
| `repeat`                   | A later observation that cannot replace the first.                                                          |
| `before_release`           | Known, or bounded, to be too early.                                                                         |
| `invalid_duration`         | Corrected arrival exactly equals release.                                                                   |
| `unregistered`             | No documented identity matches a race entry.                                                                |
| `awaiting_clock_check`     | A necessary calibration is missing, including when an earlier unknown observation blocks a known later one. |
| `conflicting_clock_checks` | Conflicting timing evidence prevents an established first arrival.                                          |
| `ambiguous_identity`       | Replacement relationships or registration aliases are contradictory.                                        |

An entry's state is `arrived`, `pending`, `awaiting_clock_check`, `conflicting_clock_checks`, or `ambiguous_identity`. Its `blocking_arrivals` array identifies the actual unknown-time `(timer_id, seq)` observations preventing its result. A calibrated candidate withheld by another observation is not itself reported as an unknown-time blocker. `unresolved_count` counts entries withheld for uncertainty, not all exceptional arrival rows. Timer interval bounds are inclusive; `null` represents an open bound. Overall timer status summarizes all known intervals, including historical ones.

### Event journal

Example:

```text
GET /api/events?limit=50&type=arrival&race_id=review-demo
```

Optional filters are `type`, `race_id`, `timer_id`, `ring`, and exclusive `before`. `ring` selects arrival events whose observed ring exactly matches the supplied identifier; it does not search substrings or infer aliases. Combine it with the other filters and cursor normally. `limit` defaults to 100 and accepts 1–500. The `before` cursor is a positive database event ID encoded as a string, within PostgreSQL's signed bigint range.

The response contains `items`, `total`, and `has_more`. Items are newest first and contain `id`, `received_at`, and `event`. Pass the last item's ID as `before` for the next page. `total` counts rows matching all current filters, including that cursor; it is not a separate lifetime count.

### Organizer race registration

`POST /api/race-registrations` accepts the full `race` event shape used by the public protocol. The interface uses this endpoint when creating a race or supplying missing race metadata. It checks every saved replacement relationship, including rings that have never entered a prior race. A registration containing an ambiguous identity or two aliases of the same bird is rejected with `422 race_registration_conflict`; bounded `details` identify the conflicting rings.

Validation and insertion occur while holding the same event-revision row lock used by ordinary ingestion and reviewed identity changes. Concurrent organizer registration and a reviewed replacement cannot both pass independent stale checks and create duplicate entries. Canonical retries return `200` without adding another event. The public `POST /events` remains compatible with the required protocol and preserves incoming contradictory evidence for review rather than rewriting it.

### Review queue

`GET /api/review` returns `revision`, `summary`, and `issues`. `GET /api/overview` includes the same compact `review` summary. `stats.needs_review` now counts active root causes; it does not add entry counts to raw observation counts.

| Summary field          | Unit                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `issues`               | Active root causes.                                                          |
| `affected_entries`     | Unique registered `(race_id, ring)` entries whose results remain unresolved. |
| `unknown_rings`        | Distinct observed unregistered ring numbers in active identity cases.        |
| `observations`         | Unique `(timer_id, seq)` arrival observations associated with active cases.  |
| `informational_issues` | Diagnostic groups that currently do not affect a result.                     |
| `blocking_timers`      | Distinct timers with active clock causes.                                    |
| `missing_races`        | Distinct race definitions still needed for received arrivals.                |

Issue kinds are `missing_clock_check`, `conflicting_clock_checks`, `unknown_ring`, `ambiguous_identity`, `duplicate_registration`, and `missing_race`. Each issue includes a stable cause ID, `scope`, affected race/entry references, ring aliases, all related `timer_ids`, allowed actions, and source observations. At most 25 observation samples are embedded; `observation_count` retains the full count. The journal filters provide every original event beyond that sample. Clock issues include their exact interval boundaries and calibration records.

`scope: active` is independent of administrative race closure. `scope: informational` means the current evidence cannot affect the current result calculation. Informational records are not deleted, ignored during future rebuilds, or asserted to be a history of resolved incidents. Pending entries with no arrival are normal race state, not automatically a review cause. A recognized identity can have active observations in one race and separate informational observations in another, without contaminating the first race's impact counts.

### Reviewed evidence actions

The following preview requests perform no write:

```text
POST /api/ring-replacements/preview
{ "old_ring": "B-old", "new_ring": "B-new" }

POST /api/clock-checks/preview
{ "timer_id": "east-timer", "seq": 4, "clock": "2026-01-01T01:00:00Z", "true_time": "2026-06-01T07:00:00Z" }

POST /api/power-ons/preview
{ "timer_id": "east-timer", "seq": 1, "clock": "2026-01-01T00:00:00Z" }
```

Use authentic event records, including their original sequence numbers. A historical restart is not a command to restart a device. Never assign a convenient unused sequence or substitute the operator's current time for an old observation.

A preview returns `revision`, `preview_token`, the proposed `event`, `duplicate`, `can_apply`, `problems`, and `impact`. Impact includes before/after queue summaries, resolved/new cause counts, entries whose results become established, changed result records, and affected race IDs. The canonical public result ring remains the original registration ring.

To commit, send the same fields plus the returned 64-character `preview_token` to the corresponding endpoint without `/preview`. The interface also requires the operator to confirm the source evidence. This checkbox is an operator safeguard, not a claim that the server independently verifies the document or authenticates the operator.

| Response                     | Meaning                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| `201`                        | The reviewed event was committed.                                                             |
| `200`                        | The exact logical event was already accepted; no duplicate write occurred.                    |
| `400`                        | Invalid fields, timestamps, or token shape.                                                   |
| `409 event_conflict`         | The event identity already contains different immutable data.                                 |
| `409 review_changed`         | Related evidence changed; request a new preview and confirm its current impact.               |
| `422 review_action_conflict` | The proposed evidence creates an identity, registration, calibration, or chronology conflict. |

Problem codes are `event_conflict`, `ambiguous_identity`, `duplicate_registration`, `unknown_timer`, `conflicting_clock_checks`, and `invalid_clock_order`. A new link that branches, merges, cycles, or combines existing same-race entries is blocked. Clock and restart proposals must fit the timer's sequence and elapsed-clock chronology, including minimum durations across unknown intervals and nanosecond boundaries. A real missing restart can explain different offsets in previously combined intervals; inventing another check cannot override contradictory checks.

The token binds the canonical proposed event and its relevant evidence and result projections. Unrelated new telemetry does not expire it. It is a coherence digest, not an authentication credential. The server rebuilds and verifies the proposal inside the event write transaction, while the shared revision lock excludes concurrent event changes. Exact duplicate retries are acknowledged before the guard because they add no evidence. There are no deletion, replacement, or retraction operations.

See [Review workflow](REVIEW_WORKFLOW.md) for the operator walkthrough and evidence limits.

### Simulator controls

```json
{ "paused": false, "scenario": "power_cut", "seed": 42, "interval_ms": 1500 }
```

Every patch needs at least one known field. Scenarios are `mixed`, `clean`, `power_cut`, `late_delivery`, `ring_change`, and `unresolved`. The first five receive complete evidence and finish with ten established results and no active review causes. `unresolved` deliberately retains missing evidence for inspection. Seeds are integers from 0 to 2,147,483,647. Delivery intervals are integers from 100 to 10,000 milliseconds.

Scenario and seed changes apply to the next generated batch. Pause and interval changes are consumed on settings refresh; a request already in progress may finish. The returned state also contains `updated_at`, `last_seen_at`, `current_race_id`, and `sent_events`. Heartbeats do not change the settings' `updated_at` timestamp.

The simulator posts heartbeat bodies in this form:

```json
{ "current_race_id": null, "sent_events": 12 }
```

### Errors

Application errors have this shape, with `details` included when useful:

```json
{
  "error": "event_conflict",
  "message": "This event identity already exists with different content"
}
```

Validation details list at most 50 field paths and messages, each bounded to 200 characters. Unknown field names are not reflected. There are no event mutation or deletion endpoints. [Assumptions](ASSUMPTIONS.md) explain the behavior of incomplete or contradictory evidence.
