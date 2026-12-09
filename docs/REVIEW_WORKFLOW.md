# Evidence review workflow

The review queue identifies missing or contradictory facts that can still affect a race result. It groups observations by cause, shows their current impact, and helps an operator record recovered evidence without guessing what happened.

Open `/review` in the application or request `GET /api/review`. A zero active count means that the known facts leave no active review causes. It does not prove that every event has arrived or that the source records are accurate. The queue is rebuilt from accepted facts; it has no manual dismiss or resolve operation.

This document describes the operator workflow and its guarantees. [ARCHITECTURE.md](ARCHITECTURE.md) explains the calculation, and [API.md](API.md) documents the complete protocol and validation limits.

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Her [owner review](OWNER_REVIEW.md) records application-level acceptance; the workflow below still requires original evidence for each recovered race fact.

## From a cause to a recorded fact

1. **Inspect the cause.** Follow its race, entry, timer interval, and journal references. Obtain the original timer log, registration, or replacement record before supplying missing evidence.
2. **Enter the recovered fact.** Preserve identifiers, sequence numbers, and timestamp precision. Meaningful whitespace in an identifier must not be trimmed, and fractional seconds must not be rounded. The evidence view displays exact timestamp strings alongside any readable dates.
3. **Request a preview.** The server calculates the proposal without storing it. Review conflicts, affected races, changes to results, and before/after queue counts. A valid event may have no immediate effect or may change earlier races as well as the current one.
4. **Confirm the source and commit.** The interface requires confirmation that the values match the original evidence before submitting an applicable preview. Editing a field or refreshing the preview clears that confirmation. A preview with `can_apply: false` cannot be committed through the form.
5. **Check the updated calculation.** A successful commit refreshes results and the queue. If related facts changed before submission, obtain a new preview and review its impact again. An acknowledgment lost after storage can be retried with the same event; an accepted duplicate adds no fact.

The source confirmation is an interface safeguard. It does not upload a document, become a backend attestation, or prove authenticity. Missing-race registration uses the guarded registration endpoint described below rather than a review-action preview.

## The six causes

| Cause                      | What it groups                                                                                                                           | Next step                                                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing_clock_check`      | One timer interval without calibration. It can block several observations and registered entries.                                        | Recover an actual check for that interval: its sequence number, raw timer reading, and reference UTC time. Preview the check before recording it.                                                               |
| `conflicting_clock_checks` | Checks in one timer interval that imply incompatible offsets.                                                                            | Compare the original timer records. A missing, authentic `power_on` record may separate the checks into different intervals. Preview that restart; adding another check cannot override the contradictory ones. |
| `unknown_ring`             | An observed identity without a registered entry in the relevant race. Repeated visits and documented aliases share a cause across races. | Compare observed rings with the registration and replacement records. Add a replacement only when the old-to-new link is documented. A visiting bird is not evidence of a replacement.                          |
| `ambiguous_identity`       | A replacement component with a branch, merge, or cycle rather than one unambiguous lifetime chain.                                       | Inspect its replacement links and registrations. The current append-only protocol cannot retract a false link.                                                                                                  |
| `duplicate_registration`   | Multiple entries in one race belonging to the same otherwise valid replacement chain.                                                    | Check the original entry list. The protocol cannot rewrite an accepted race definition or choose which entry was intended.                                                                                      |
| `missing_race`             | Arrivals whose race registration has not arrived, grouped by the missing race ID.                                                        | Recover the full original definition: race ID, release time, entries, and loft distances. The form prefills the ID; the remaining values require evidence.                                                      |

Clock causes identify the actual blocking observations. A calibrated candidate withheld because another observation might be earlier does not create its own missing-calibration cause. Each registered entry exposes the responsible `(timer_id, seq)` references in `blocking_arrivals`.

## Active and informational scope

An `active` cause affects the current result calculation or represents missing registration or identity evidence that can still matter. An `informational` cause preserves facts that do not currently affect that calculation. It offers inspection rather than a request to repair harmless history. Informational scope is not a log of incidents proved to have been resolved; later evidence can change the classification.

For a registered race, an unregistered observation at or before release has no positive race duration and is informational, whether its time is calibrated or established only as an upper bound. Unregistered observations in a race with no entries are also informational. In all other cases, an unregistered observation is informational only when every registered entry already has a result and its corrected time or proven lower bound is at least as late as the latest established arrival. An earlier or insufficiently bounded observation remains active.

One identity can therefore have separate active and informational groups. Harmless observations do not enter the active group's race list or counts. An unused historical timer interval can likewise remain uncalibrated without blocking a current result.

An otherwise valid entry with no arrival is `pending`; absence alone does not create a review cause. An ambiguous registration can require review before any return. Closing a race changes administrative metadata: it does not remove active causes, freeze the calculation, or supply missing evidence.

### What the counters count

| Summary field          | Exact meaning                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `issues`               | Active cause groups, not birds or journal rows.                                                                                                                            |
| `affected_entries`     | Unique unresolved registered `(race_id, ring)` pairs referenced by active causes. Multiple causes affecting one entry count it once.                                       |
| `unknown_rings`        | Unique ring numbers actually observed in active causes whose identity is not registered for that race. Unobserved aliases and missing-race observations do not contribute. |
| `observations`         | Unique `(timer_id, seq)` observations across active causes. Duplicate delivery of an accepted event does not increase the count.                                           |
| `informational_issues` | Informational cause groups, reported separately from active ones.                                                                                                          |
| `blocking_timers`      | Distinct timers represented by active clock causes. Multiple affected intervals on one timer count once.                                                                   |
| `missing_races`        | Distinct race IDs whose registration is missing.                                                                                                                           |

For example, documented aliases `X → Y` can form one active identity cause but contribute two unknown ring numbers if both were observed. These counters describe different aspects of the same evidence and should not be added together.

## Preview checks and concurrency

### Ring replacement

A replacement is a lifetime identity link and can change earlier results. Preview rejects a new branch, merge, cycle, or link that would make two registered entries in any race aliases of one bird. Repeating an accepted directed pair is a duplicate. Given `A → B → C`, adding `A → C` creates a branching edge; it is not another spelling of the existing chain.

### Clock check or historical restart

Use the original sequence number and raw timer reading. A check also needs its authentic reference UTC time. These actions must refer to a known timer, preserve event identity, and pass calibration and chronological-order checks.

A restart must come from the timer's history. It must not be invented to separate disagreeing checks. Even a valid historical restart may expose another interval that still needs calibration; acceptance does not promise to clear every related cause.

### What a preview guarantees

The `preview_token` is a SHA-256 digest of the canonical proposed event, duplicate/conflict state, relevant timer or ring facts, and before/after projections of affected races. It is a coherence check, not an authentication credential or a lock on the whole application. `revision` identifies the snapshot used for the preview; it is not itself the token's validity condition.

Activity outside that scope does not invalidate the token. The `impact.before` and `impact.after` counters describe the whole queue at preview time, so unrelated activity may change those totals without changing the reviewed proposal's effect.

For a new event, the server recomputes and verifies the proposal inside the ingestion transaction while holding the shared event-revision row lock. No concurrent writer can insert an event between verification and the guarded insert. A changed relevant scope returns `409 review_changed`. A proposal that now fails the safety checks returns `422 review_action_conflict` instead. A conflicting payload under an already accepted event identity returns `409 event_conflict`.

A canonically equivalent accepted event returns duplicate success before the preview guard because it adds nothing. New and duplicate acknowledgments follow the database commit. The guard protects this write; later facts, including public protocol events, can still change results or introduce new causes.

## Safe deductions without calibration

The calculation can sometimes prove that an uncalibrated observation cannot be the earliest eligible arrival without determining its exact time. Sequence order supplies bounds from known events on the same timer. Nondecreasing raw clock readings within an eligible interval awaiting calibration provide minimum elapsed time.

Those durations can accumulate across successive unknown intervals, but a restart contributes no raw clock jump and carries no calibration offset forward. Conflicting or backward-clock intervals do not strengthen the bounds with elapsed-clock inference. Sequence numbers from different timers are never compared.

A proven upper bound at or before release excludes a competitive arrival. A proven lower bound at or after an established candidate excludes an earlier return. Equality is sufficient, and zero-duration visits do not produce results. If the minimum elapsed duration cannot fit between known anchors, both bounds for the affected contiguous unknown block are discarded and uncertainty remains.

These deductions do not manufacture a timestamp: `corrected_at`, `offset_ms`, and `duration_ms` remain `null` without calibration. See [Earliest arrival and uncertainty](ARCHITECTURE.md#earliest-arrival-and-uncertainty) for the exact calculation.

## Inspecting the complete evidence

An issue embeds at most **25** observations, sorted by timer ID and sequence number. Its `observation_count` is the complete deduplicated count, not the sample size. `timer_ids` includes timers from every associated observation, including those beyond the sample, plus the timer of the issue's clock interval when present.

Use the journal for the full history:

```text
GET /api/events?type=arrival&race_id=R&timer_id=T&ring=A&limit=100
```

Filters are optional and can be combined. `ring` matches the identifier actually read in an arrival; it neither expands aliases nor searches replacement events. Inspect each relevant observed alias and the replacement records separately. Encode identifiers as query values without changing their contents.

The response is `{ items, total, has_more }`, with newest records first. Pass the last item's ID as the exclusive `before` cursor for the next page. `limit` defaults to `100` and accepts `1–500`; `before` is a positive database event ID expressed as a string. `total` includes the current filters and cursor, so it is not a lifetime total independent of pagination.

## Registering a race safely

Both race creation and recovery of missing race metadata use `POST /api/race-registrations`. For a new registration, the endpoint checks all saved ring relationships, including chains whose birds have never raced, inside the event write transaction. It rejects an ambiguous identity or multiple aliases of one bird in the proposed entry list. The interface displays the conflict with the affected ring numbers.

The shared revision lock prevents a concurrent reviewed replacement and organizer registration from both passing stale independent checks. This safeguard cannot rewrite a previously accepted contradictory registration. Public `POST /events` remains unchanged and accepts valid protocol evidence independently of organizer review, including late or contradictory facts.

## Endpoint reference

### Read the queue

`GET /api/review` returns `{ revision, summary, issues }`. Each issue includes `id`, `kind`, `scope`, `races`, `entries`, `rings`, `timer_ids`, sampled `observations`, complete `observation_count`, a nullable `timer` interval, and available `actions`. Informational issues expose only `inspect_evidence`. The summary fields are defined above; [the shared contracts](../src/shared/contracts.ts) define the full nested types.

### Preview and commit recovered evidence

These three preview and commit request bodies omit `type`; the endpoint supplies it. Example values illustrate the shapes and must be replaced with source records.

| Preview endpoint                      | Preview body                                                                                           | Commit endpoint               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `POST /api/ring-replacements/preview` | `{ "old_ring": "A", "new_ring": "B" }`                                                                 | `POST /api/ring-replacements` |
| `POST /api/clock-checks/preview`      | `{ "timer_id": "T", "seq": 12, "clock": "2000-01-01T00:30:00Z", "true_time": "2026-06-01T08:30:00Z" }` | `POST /api/clock-checks`      |
| `POST /api/power-ons/preview`         | `{ "timer_id": "T", "seq": 10, "clock": "2000-01-01T00:00:00Z" }`                                      | `POST /api/power-ons`         |

A preview performs no write and returns status `200` with `{ revision, preview_token, event, duplicate, can_apply, problems, impact }`. `event` is the full proposed protocol event, including `type`. `problems` contains zero or more of `event_conflict`, `ambiguous_identity`, `duplicate_registration`, `unknown_timer`, `conflicting_clock_checks`, and `invalid_clock_order`. `can_apply` is true only when that list is empty.

| `impact` field                  | Meaning                                                                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `before`, `after`               | Whole-queue `ReviewSummary` snapshots before and after the proposal.                                                                    |
| `resolved_issues`, `new_issues` | Counts of active issue IDs removed or introduced by the proposal. These are projection differences, not a permanent resolution history. |
| `improved_entries`              | Registered entries whose result changes from unavailable to available.                                                                  |
| `changed_results`               | Entry result records that change, including changes to rank or provenance and transitions to or from an unavailable result.             |
| `affected_races`                | IDs of races associated with the relevant timer or ring component, including IDs whose registration has not arrived.                    |

To commit, send the same input fields to the matching commit endpoint with the returned 64-character lowercase hexadecimal `preview_token`. Do not send the full preview response or its `event.type`.

### Supply a missing registration

`POST /api/race-registrations` accepts the full public `race` event, **including** `type`, with no preview token:

```json
{
  "type": "race",
  "race_id": "R",
  "release_at": "2026-06-01T07:00:00Z",
  "entries": [{ "ring": "A", "loft_id": "L" }],
  "distances_m": { "L": 120000 }
}
```

### Write outcomes

| Status and code                  | Meaning and response                                                                                                                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `201`                            | A new event was accepted: `{ "accepted": true, "duplicate": false }`.                                                                                                                                 |
| `200`                            | A canonically equivalent event was already accepted: `{ "accepted": true, "duplicate": true }`.                                                                                                       |
| `400 validation_error`           | Fields fail the endpoint schema. Correct the input using the source record.                                                                                                                           |
| `409 event_conflict`             | An accepted event has the same identity but different canonical content. Its payload is not replaced.                                                                                                 |
| `409 review_changed`             | Relevant facts changed after preview. Obtain and confirm a fresh preview.                                                                                                                             |
| `422 review_action_conflict`     | The current review proposal is unsafe. `details` contains the applicable preview problem codes. Inspect the evidence before proceeding.                                                               |
| `422 race_registration_conflict` | Registration contains ambiguous identities or duplicate aliases. `details` contains at most 50 objects shaped as `{ code, rings }`, where `code` is `ambiguous_identity` or `duplicate_registration`. |

Public device and evaluator ingestion continues through `POST /events` without an organizer preview token. The complete API documents other validation and transport errors.

## Simulator scenarios and remaining limits

Each generated race has ten registered entries. The expectations below apply to that race after its complete batch has arrived; unrelated existing causes remain in the queue.

| Scenario        | Evidence behavior and final expectation                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clean`         | Complete ordinary arrivals; ten established results and zero active causes.                                                                                                              |
| `power_cut`     | Restart intervals receive their real clock checks late; ten established results and zero active causes.                                                                                  |
| `late_delivery` | Reordered and duplicate delivery, including arrivals before registration; ten established results and zero active causes.                                                                |
| `ring_change`   | Replacement-chain records arrive after observations under the new ring; ten established results and zero active causes.                                                                  |
| `mixed`         | Delayed calibration, replacement records, and held visits eventually complete the evidence; ten established results and zero active causes.                                              |
| `unresolved`    | An undocumented replacement, an uncalibrated return, a missing return, and an unrelated visitor remain available for inspection; seven established results and persistent active causes. |

Temporary causes during delivery are expected. Informational history may remain after an active queue clears. In `unresolved`, the pending entry without a return is not itself a review cause. Completing delivery or closing the race does not supply the missing facts.

The application cannot determine a missing UTC reference, identify a bird behind an undocumented ring, choose an intended registration, or retract a false accepted event. The protocol has no delete, correction, or retraction operation. Recover authentic supporting records where possible; where the protocol cannot express a repair, further diagnosis must preserve the unresolved evidence. A lower counter is not a reason to guess a fact, discard a record, or relabel a cause.
