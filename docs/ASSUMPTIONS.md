# Assumptions and unresolved information

These decisions fill gaps in the [source brief](BRIEF.md). The engine uses received evidence and can revise a result when more evidence arrives.

## Protocol and time

| Question                                           | Decision                                                                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What is a timestamp?                               | A valid four-digit-year ISO 8601 UTC date/time using `Z` or `+00:00`, with zero to nine fractional digits. Leap-second notation and nonzero offsets are not accepted.           |
| Can two equivalent timestamp spellings be retries? | Yes. Canonical comparison normalizes UTC spelling and fractional precision.                                                                                                     |
| What is `seq`?                                     | A nonnegative safe integer, unique per timer and increasing across that timer's lifetime, including restarts. It orders physical events, not HTTP deliveries. Gaps are allowed. |
| How does the initial clock work?                   | It has zero offset until the first known `power_on`. A nonzero check in that interval is contradictory evidence, potentially explained by a reboot that has not arrived yet.    |
| Does calibration interpolate drift?                | No. The protocol states that the clock runs at the correct rate, so one constant offset applies between restarts.                                                               |
| What if a restart has no check?                    | Its absolute times remain unknown. The engine may establish bounds from other known events on the same timer, but does not fabricate an offset.                                 |
| What if checks disagree?                           | The interval has no trusted correction. Relevant results are withheld; arrival order does not choose a winning check.                                                           |
| What counts at exactly release time?               | An arrival must have a positive duration. An exactly equal timestamp is classified as `invalid_duration` and cannot produce an infinite speed.                                  |
| How are ties and rounding handled?                 | Compare exact speeds, sort exact ties by entry-ring text, assign competition ranks, then round positive published speeds half-up to two decimals.                               |

All timer sequence bounds rely on the brief's chronology and correct-rate guarantees. The system has no independent physical clock or location evidence to repair arbitrary false telemetry.

An earlier uncalibrated arrival can block a later calibrated result. Conversely, a later unknown event on the same timer cannot invalidate an already established first arrival. An audit row may therefore be a proven `repeat` or `before_release` while its absolute `corrected_at` remains `null`.

## Event identity and registration

Race definitions are immutable under `race_id`. A repeated canonical definition is a retry; changing release time, entries, or distances under the same ID returns HTTP 409. Race-entry order has no semantic significance. A new race needs a new ID.

Timer events use `(timer_id, seq)` as their identity across all timer event types. Exact retries succeed. Conflicting payloads are rejected without changing stored evidence. Replacement retries use the directed pair of ring numbers.

Arrivals may precede their race definition in delivery order. They are retained and become usable when the definition arrives. An unknown race requested through the results endpoint returns HTTP 404; a known race with no established arrivals returns an empty array.

Distances are positive finite metres, supplied for every entered loft. No relationship between a timer and a loft is provided by the protocol. The application therefore uses an entry's loft distance and does not reject a timer based on an invented ownership mapping.

Identifiers are opaque, well-formed Unicode strings of 1 to 200 UTF-16 code units without NUL. Whitespace is meaningful and is not trimmed. Loft identifiers such as `__proto__`, `constructor`, and `toString` remain valid numeric keys in `distances_m`. The narrow parser exception accepts a prototype-shaped key only as part of a fully validated race distance map; object-shaped prototype payloads and unknown fields remain rejected.

## Bird identity

Ring identifiers are assumed unique over a bird's recorded lifetime; reusing a physical ring for another bird is outside the model. A valid replacement history is a simple directed chain. The final ring is its display identifier, while every earlier ring remains an alias. Replacement events have no effective timestamp, so their identity relationship applies to historical races as well.

Branching replacements, merging distinct chains, cycles, and registering two aliases of the same bird in one race are ambiguous. These cases remain visible and their affected entries are withheld. Repeating an already recorded replacement is harmless. A replacement from a ring to itself is rejected at the HTTP boundary.

If an owner never reports a replacement, the application cannot know that an unfamiliar ring belongs to a registered bird. Its observation remains unregistered, and no similarity matching is attempted. Unknown observations do not create registered club members.

The protocol has no correction or retraction event. Contradictory evidence is preserved for review; there is no manual overwrite/delete workflow to silently make it disappear.

## Season statistics

Closing a race records the club's decision to include it in completed-race statistics. It does not stop ingestion or freeze public results. A race with a recognized arrival for every entry is also complete for that view.

Return rate means recognized arrivals divided by eligible completed-race entries. Clock- or identity-unresolved entries are excluded and counted separately. Pending entries in a closed race count as no recognized arrival; an undocumented replacement can therefore lower this observed rate. The application does not conclude that a pigeon is lost.

Wins include all exact first-place ties. Average speed averages published per-race speeds equally. These descriptive statistics do not adjust for route, wind, distance, or competing birds. No weather dataset is supplied, so weather influence is not claimed. Clock problems are not labeled as evidence of intentional cheating.

## Simulation and replay

The default `mixed` scenario creates ten recoverable entries. It delivers telemetry out of order, holds clock checks until later, reports a transitive ring replacement chain, and delivers one bird's visits at the end. Intermediate uncertainty disappears only after the corresponding ordinary protocol events arrive. The `unresolved` scenario preserves seven established results and deliberately incomplete evidence: one missing return, one uncalibrated arrival, one unreported replacement, and an unrelated visiting bird.

The five existing scenario values remain supported, with `unresolved` added as a sixth explicit mode. Newly generated batches in those five recovery modes supply complete result evidence and finish without active review issues. The synthetic unrelated visitor appears only in `unresolved`; received unknown rings from real protocol clients retain their normal evidence checks. A completed batch uses the scenario and seed captured when it was created. Changes to those settings affect the next batch. Version-1 checkpoints remain compatible and replay their stored event arrays unchanged; older `mixed` batches can therefore retain the former unresolved cases. Previously accepted events are preserved.

The simulator validates fetched pause, scenario, seed, and delivery-interval settings before creating a batch. A failed or unacknowledged delivery leaves the durable cursor on the same event, allowing a retry after restart. Heartbeats expose liveness, the current race, and acknowledged delivery counts. A pending transport retry can delay heartbeats and settings polling; simulator logs distinguish retry attempts from permanent rejection. The heartbeat contract has no separate retrying or blocked status.

Checkpoint storage has one cooperating writer, enforced for the lifetime of the process by a kernel lock. The lock descriptor is released after normal or abrupt process termination; the sibling lock file remains. Do not unlink or replace that file while a process is running. Separate checkpoint paths support independent simulator instances. Local Linux filesystems and Docker named volumes are the supported storage boundary; network-filesystem lock behavior is not verified. Native macOS or Windows simulator execution is not offered without a Linux environment; use Docker Compose or WSL2. No npm lock dependency or clock-based stale-lock recovery is used.

## Operating scope

The service is intended for local use and has no user accounts or authorization model. Default host bindings are loopback; Compose exposes only the application port. Exact Host/Origin checks protect browser access. The long-running application uses a restricted PostgreSQL role provisioned by a one-shot initialization service; the provided passwords remain local defaults. See [Security](SECURITY.md) for the distinction between these controls and user authentication.

The journal is append-only through the application. Ordinary Compose `down`/`up` should preserve both named volumes; deleting volumes or directly modifying database tables is outside that persistence guarantee. Container and architecture checks that were actually performed are listed in [VERIFICATION.md](VERIFICATION.md).

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. [Owner review](OWNER_REVIEW.md) records her acceptance; the protocol assumptions and evidence limits above remain unchanged.

The owner expanded scope beyond the original four-hour exercise and initially requested a source folder without Git initialization. She subsequently authorized GitHub publication under `@karynadolina`. No four-hour completion claim is made. Commits record actual current actions rather than a retrospective development history, and repository publication does not imply application deployment.
