# Architecture

## Boundaries and stack

Loftline has three long-running services: PostgreSQL, one application process serving HTTP and the built React interface, and an independent simulator that sends HTTP events. A one-shot initialization service applies migrations and provisions the application's database role before HTTP starts. The pure calculation engine has no dependency on HTTP, SQL, the browser, or the simulator.

| Choice                   | Reason                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TypeScript on Node.js 24 | A shared language and explicit contracts across ingestion, simulation, and UI; native `bigint` supports exact timestamp arithmetic.                                                        |
| Fastify and Zod          | A small HTTP surface with explicit runtime validation and an application factory that can be exercised against a real database without opening a test port.                                |
| PostgreSQL               | A separate persistent service, transactional writes, uniqueness enforcement under concurrent retries, and coherent read snapshots.                                                         |
| React and Vite           | The application is a local interactive dashboard. Static assets and a same-origin API cover its needs without server rendering, public-page indexing, or Next.js server/client boundaries. |
| TanStack Query           | Polling, request cancellation, refresh state, and mutation invalidation belong to the browser's server-state layer.                                                                        |
| Docker Compose           | A documented local topology with readiness gates and named volumes; no separate infrastructure service is needed.                                                                          |

Dependencies are pinned in `package.json` and `package-lock.json`. The runtime image uses a non-root Node user. Base images have no forced `platform` setting. Docker Hub metadata for [Node 24 Bookworm slim](https://hub.docker.com/v2/repositories/library/node/tags/24-bookworm-slim) and [PostgreSQL 18 Bookworm](https://hub.docker.com/v2/repositories/library/postgres/tags/18-bookworm) lists Linux amd64 and arm64 images. That evidence covers image availability; actual application execution on the target architectures is recorded separately in [VERIFICATION.md](VERIFICATION.md).

## Durable ingestion

`POST /events` validates one protocol object before opening the persistence transaction. A timer event is identified by `(timer_id, seq)`, a race definition by `race_id`, and a replacement by its directed `(old_ring, new_ring)` pair.

Canonical payloads normalize UTC timestamp representations, object key order, and race entry order. A SHA-256 hash distinguishes a retry from conflicting content under an existing identity. PostgreSQL's unique constraints arbitrate concurrent requests. Exact semantic retries return success without inserting another event; conflicts return HTTP 409.

Every supported writer locks the singleton `event_revision` row before checking event identity and inserting. For a new event, the insert and an increment of that persistent counter occur in one transaction. Reviewed mutations run their current-evidence guard under that same lock; organizer race registration also checks every saved identity relationship there. The response is sent only after `COMMIT`. If a sender loses the response, repeating the same event is safe. The journal contains one accepted payload per logical event; it is not an HTTP request log.

The event payload remains JSONB. Protocol timestamps stay inside that payload as strings, preserving their supported fractional precision; PostgreSQL timestamp precision is not used to calculate flight durations. Administrative receive times are stored separately.

In Compose, migrations run in the one-shot `migrate` service inside a transaction protected by an advisory lock. Recorded checksums detect edits to an already applied migration. A separately provisioned runtime login has SELECT/INSERT privileges on events and the minimum settings/revision privileges; it cannot update or remove stored events or change the schema. The application checks migration checksums at startup with `MIGRATE_ON_START=false`. Native development retains automatic migration as the default. The supported event write path is the repository; administrator SQL edits would bypass the journal and revision invariants.

Relevant implementation: [repository](../src/server/repository.ts), [database startup](../src/server/database.ts), and [migrations](../migrations/).

## Coherent snapshots and the revision cache

Each read starts a `REPEATABLE READ`, read-only transaction. It reads the revision, race settings, and simulator state from one database snapshot. If the revision differs from the request's captured cached revision, it also fetches the event journal and rebuilds the calculation projection. The review projection is calculated lazily for overview, review, and preview operations and cached on the same revision object. Public results, race details, and CSV exports do not depend on the auxiliary review projection succeeding. When the revision is unchanged, the request reuses the matching event list and projection and skips the full event query.

The request holds its own reference to the cached model it started with. Another request can populate a newer cache while this one is running without mixing the older database snapshot with newer events. A lower revision cannot replace a newer shared cache. Updates to race labels, closure metadata, or simulator controls remain visible because those tables are still read on every snapshot.

The cache is disposable and local to an application process. PostgreSQL is the source of truth; restart recovery is a fresh projection from durable events. This is a full rebuild on a changed revision, not an incremental event-processing pipeline.

## Calculation model

### Timer intervals

Timer events are deduplicated, then sorted by `seq`. `power_on` begins a new interval and belongs to it. Each interval has one constant offset because the protocol says that a running clock has the correct rate.

For a check in an interval:

```text
offset = true_time - clock
corrected_arrival = arrival.clock + offset
```

The initial interval has offset zero. A later check calibrates earlier arrivals in the same interval. A subsequent reboot starts a separate interval; its checks cannot calibrate previous ones. Disagreeing offsets withhold that interval's time correction. A nonzero check in the initial interval also disagrees with the initial-zero rule; a missing reboot delivered later can resolve that interpretation.

### Earliest arrival and uncertainty

For each race entry, documented ring aliases locate its observations. Known arrivals at or before release are excluded from a positive flight duration. The earliest eligible corrected arrival determines the speed.

An uncalibrated observation may be the real first arrival. A later calibrated observation is therefore withheld when that earlier possibility remains. Sequence order and known events provide useful bounds: an unknown observation whose latest possible time is at or before release cannot count, and an unknown observation whose earliest possible time is at or after a known first arrival cannot replace it. Equality is handled exactly in nanoseconds. Sequence numbers are never compared across independent timers.

Within a monotonic interval awaiting calibration, differences between local clock readings still establish elapsed physical time. The engine combines that elapsed time with the sequence bounds of a contiguous block of unknown-time events. A block can span successive uncalibrated intervals. Minimum elapsed time accumulates within each eligible interval; the edge across a reboot contributes zero, so an arbitrary reset of the local clock never becomes a physical duration. Intervals with contradictory checks or backward local clock readings contribute no elapsed-clock inference.

For an eligible observation, an earlier known bound `L` and a later known bound `U` give:

```text
lower_bound = L + minimum_elapsed_before
upper_bound = U - minimum_elapsed_after
```

A missing anchor leaves the corresponding bound unknown. If the known window cannot accommodate the block's accumulated minimum elapsed time, both bounds are discarded for every unknown-time event in that block. This also covers a lower chronology bound later than its upper bound. Contradictory evidence therefore cannot make an uncertain arrival appear harmless through an inconsistent pre-release or repeat classification.

These deductions only establish bounds. The observation's `corrected_at`, `offset_ms`, and `duration_ms` remain `null` until its interval has a trusted calibration. A definitely ineligible visit is classified before checking registration or identity, so an unknown ring observed before release does not become an active identity problem solely because it is unfamiliar. Its raw observation remains available, and any ambiguous registered identity remains unresolved independently of that visit.

Each entry exposes `blocking_arrivals` containing the exact `(timer_id, seq)` references that still prevent its result. A calibrated candidate can be withheld because a different observation might be earlier; that candidate is not itself listed as a missing-calibration cause. Arrived, pending, and identity-only entries have an empty blocker list. The review projection uses these references to group actual timer causes while keeping unrelated historical intervals informational.

### Identity and ranking

Documented replacement edges form lifetime ring aliases. Simple directed chains identify one bird; branching, merging, cycles, or two aliases entered in the same race create ambiguity. The public result always uses the ring from the race entry. Detailed results also expose the observed ring.

UTC timestamps are parsed into integer nanoseconds. Distance numbers are interpreted through their canonical decimal representation. Speeds are compared as exact rational values before rounding. Published positive speeds use half-up rounding to two decimals. Exact ties use competition ranks such as `1, 1, 3`, ordered by entry ring for a deterministic array. Distinct exact speeds that round to the same displayed number retain distinct ranks.

Input timestamps retain their four-digit-year contract. A corrected timestamp can leave that input range, so consumers of derived dates use a separate parser supporting canonical signed six-digit years. Rounded integer cents are converted through a decimal string once, avoiding a second rounding through an intermediate imprecise integer number. Identity traversal adds neighboring rings iteratively, avoiding argument-stack limits for large ambiguous graphs.

See [the assumptions](ASSUMPTIONS.md) for the limits of these decisions.

## Season and interface

Race closure is administrative metadata, not a frozen ranking. Late accepted evidence can still change a closed race's results. The return-rate view uses closed races or races in which all registered birds have recognized arrivals. Entries with unresolved clock or identity problems are excluded from that denominator and shown separately. A pending entry in a closed race counts as having no recognized return.

Birds are listed only after appearing in race entries. A completed or administratively closed race contributes wins only when it has no active review cause; an early unidentified observation can therefore keep a season win unconfirmed even if all registered entries currently have results. Every bird tied for first place is included once the result is established from the available evidence. Average speed is the arithmetic mean of the published speeds from that bird's recognized race results; it is not distance-weighted or a prediction of future performance.

The interface polls overview, race, review, and simulator state, and provides explicit refresh/error states. Its local language preference is stored in browser local storage. Ordinary displayed dates follow the browser's time zone; review evidence and result explanations also display exact UTC timestamp strings, including nanosecond precision. The protocol and exported UTC columns remain UTC. Race creation converts unambiguous local release time to UTC and distances from kilometres to metres. Nonexistent or repeated local wall times require the separate exact UTC input. Opaque identifiers retain meaningful whitespace. Rename and closure dialogs retain their original race target across route changes.

HTTP requests, including response-body consumption, have a 15-second deadline. A mutation acknowledgment completes the interface action independently of background refresh. Simulator controls cache the acknowledged response, so a subsequent failed read cannot restore older values. An uncertain acknowledgment leaves the form available for retrying the same event. Development proxy routes preserve the incoming Host header; the server's exact Origin rule remains unchanged.

## Review projection and guarded actions

The review queue is rebuilt from the immutable facts; it has no manual dismissed/resolved flag. Clock causes use each entry's exact blocker references. Identity causes group documented components across races, while duplicate same-race registrations and missing race definitions remain distinct causes. Active and informational observations have separate scope and counters. Administrative closure never removes an active cause.

Manual ring, clock-check, and historical restart actions expose a read-only preview. A SHA-256 coherence token covers the proposed canonical event and relevant evidence/result projections. It is not an authentication credential. The commit re-evaluates safety and token coherence inside the repository transaction. Unrelated events do not expire a preview, but relevant changes require a new one. Exact already accepted events are acknowledged before the guard because they add no fact. The UI source-confirmation step helps the operator verify original records; the service does not independently authenticate those documents.

Organizer-created races use a separate guarded wrapper that validates all replacement components, including never-raced rings, before insertion. The original public event endpoint remains unchanged. No route deletes or rewrites accepted protocol events. [Review workflow](REVIEW_WORKFLOW.md) and [API](API.md) describe source inspection, preview responses, and irreducible evidence gaps.

## Simulator

The simulator uses the same public ingestion endpoint as an external timer. A seed generates reproducible event content and delivery order. The `clean`, `power_cut`, `late_delivery`, `ring_change`, and `mixed` scenarios exercise different protocol behaviors and eventually receive complete evidence. Mixed batches deliver actual calibrations, replacement notices, and held visits late; they finish with all ten results and no active review cause. A separate `unresolved` scenario preserves missing evidence and the unrelated visitor. Previously saved batches replay their original event arrays without reinterpretation.

Delivery deliberately runs faster than the simulated race timeline and uses historical race timestamps. The first batch is accelerated; later deliveries follow the configured interval. Ring and loft identities remain stable within a simulator run. Timer IDs are isolated per generated race to avoid reusing their sequence identities.

Pending batches, their cursor, the run identifier, and counters are stored in an atomically replaced, flushed state file on a named volume. The cursor advances after an accepted HTTP response. A crash between server acceptance and saving the cursor causes a retry, which ingestion deduplicates. Scenario and seed changes affect the next batch; pause and interval changes are picked up during settings refresh. Heartbeats continue while paused.

Before reading a checkpoint, the simulator acquires a nonblocking exclusive Linux `flock` on an open descriptor for a persistent sibling lock file. A short-lived util-linux child inherits that descriptor and acquires the kernel lock; Node retains the descriptor throughout execution. The final descriptor close, including process termination, releases ownership. The lock file itself is never unlinked, and aliases are canonicalized. Hard-linked checkpoint or lock files are rejected. This is advisory ownership for cooperating processes on local storage, not protection against unrelated software modifying the files. Native execution requires Linux and util-linux; Docker provides the Linux environment on other supported hosts.

Successful event delivery accepts any protocol 2xx acknowledgment and does not require a JSON response body. Metadata operations retain strict JSON responses and exact query-based race identifiers. Checkpoint validation rejects mismatched race IDs or conflicting canonical event identities while preserving intentional retries and delivery order. An active heartbeat is not renewed after a failing restart until this process has acknowledged and durably checkpointed a delivery; paused heartbeats remain supported.

The simulator validates its configured HTTP(S) destination, refuses redirects, and caps streamed response bodies at 1 MiB. Its checkpoint is limited to 16 MiB, must contain valid UTF-8 and complete protocol payloads, and is written with mode `0600`. Invalid state stops visibly instead of discarding pending evidence. [Security](SECURITY.md) records the corresponding regressions and trust boundaries.

## Cost and limits

Indexes avoid repeated scans: arrivals are grouped by registered entry, and bird statistics are aggregated in one pass. The review projection indexes race timing summaries, registered identity membership, observations by identity and timer interval, and checks by interval. Interval lookup uses binary search. Unchanged event revisions reuse both cached projections; overview season aggregation also uses a single indexed pass. With `N` covering events, entries, and aliases, projection is approximately `O(N log N)` time and `O(N)` memory, plus exact-integer arithmetic costs.

Reproduce the measured CPU benchmark with:

```sh
node --import tsx tests/domain/benchmark.ts
```

An earlier source baseline, before the review workflow was added, was measured on Node.js 24.22.3 on Linux x64 using one warmup and three measured runs:

| Events | Races | Birds | Median projection time |
| -----: | ----: | ----: | ---------------------: |
| 10,025 |    25 |   200 |               197.2 ms |
| 50,050 |    50 |   500 |               632.2 ms |

These historical measurements exclude the new review projection, database reads, HTTP serialization, and container overhead. They are not current end-to-end response timings. They are observations, not a latency guarantee. Polling an unchanged revision avoids this work; a new revision still requires a complete rebuild. Sustained high event rates or substantially larger histories would justify incremental projections with explicit invalidation for late checks and identity changes, while retaining a rebuild path.

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Her [owner review](OWNER_REVIEW.md) records final acceptance; the historical benchmark and agent environment evidence retain their stated scope.

Authentication, public hosting, weather analysis, automated fraud attribution, and manual deletion or rewriting of events are outside this local application. The default host exposure is loopback. GitHub source publication does not change that operating model. See [verification](VERIFICATION.md) for the specific container and platform evidence recorded by the agents.
