# AI development workflow

Loftline was developed with parallel AI agents responsible for the calculation engine, application integration, interface, and simulator. The central engineering problem was deciding which race results could be established from delayed, repeated, and incomplete evidence. The implementation preserves those facts and explains how they produce a result.

This document records the work performed, the decisions that shaped it, and the evidence retained for review. [AGENTS.md](../AGENTS.md) contains the current working instructions. For a short walkthrough of the running application, start with the [reviewer guide](REVIEW_GUIDE.md).

## Working boundaries

The event protocol was the shared contract. The calculation engine was kept independent of HTTP, PostgreSQL, React, and the simulator so each boundary could be inspected and tested separately. Changes crossing those boundaries were coordinated through the integration agent.

| Responsibility | Implementation and review work                                                                                     | Main artifacts                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Integration    | Shared contracts, ingestion, transactions, migrations, coherent reads, infrastructure, and final verification      | `src/shared/`, `src/server/`, `migrations/`, `compose.yaml`, integration tests |
| Calculation    | Timer intervals, exact arithmetic, ring identity, first-arrival decisions, uncertainty bounds, and projection cost | `src/domain/`, domain tests, benchmark                                         |
| Interface      | Ukrainian/English views, result explanations, forms, evidence review, accessible controls, and interaction states  | `src/web/`, `index.html`, browser workflows                                    |
| Simulator      | Seeded scenarios, independently expected results, HTTP delivery, retries, and durable checkpoint recovery          | `src/simulator/`, simulator tests, scenario crosschecks                        |

The integration agent assembled and checked the combined application. Later reviews examined behavior across these boundaries, including the actual development proxy, database permissions, concurrent evidence actions, and simulator process ownership.

## Development and review record

### 1. Establish the calculation model

Within each timer, sequence numbers determine physical event order; request arrival order does not. A restart opens a new clock interval, and a later check can calibrate earlier observations within that interval. Documented replacement chains connect a bird's ring numbers while the public result retains the ring used in its race entry.

The difficult case is an uncertain earlier observation. A later calibrated arrival cannot establish the first arrival if that earlier observation could still change it. The engine withholds the affected result and exposes the reason. Sequence and elapsed-time bounds are used only where the protocol supports them. Domain examples and generated histories exercise these decisions.

Time and speed calculations use exact arithmetic until publication. The final API response sorts by exact speed and then rounds to the required two decimal places. The [architecture](ARCHITECTURE.md) and [assumptions](ASSUMPTIONS.md) explain the model and its limits.

### 2. Integrate durable ingestion and independent simulation

Persistence review led to canonical duplicate comparison, transactional event acceptance, and a durable revision counter. Acknowledgment follows the database commit. A repeated logical event is accepted idempotently; conflicting content under its identity is rejected. Read snapshots and the revision cache keep a request's evidence and derived result consistent.

The simulator generates expected outcomes separately from the production calculation engine. Scenario crosschecks compare those expectations with runtime validation and projected results. An additional HTTP fixture exercises the public protocol against the running application without importing the calculation engine.

Profiling prompted targeted indexing of arrivals and season statistics. The implementation retained a full rebuild when the event revision changes, with cache reuse for unchanged revisions. The recorded benchmark predates the expanded review workflow; its limits are stated alongside the measurements.

### 3. Make uncertainty actionable

The expanded product work added a review queue that groups underlying causes, distinguishes affected entries from observations, and links each cause to its evidence. Manual recovery uses original protocol events: an observed clock check, a recorded restart, a documented replacement, or missing race registration.

Preview and commit are separate steps. The server calculates the proposed impact without writing, then checks the same relevant evidence again inside the write transaction. Unrelated simulator activity can continue; a change affecting the proposal requires a fresh preview.

Review uncovered a false-resolution path through an impossible elapsed-time window. The calculation bounds and action feasibility checks were corrected together. The ordinary simulator scenarios now demonstrate recovery through actual late events, while a separate unresolved scenario preserves genuine missing-evidence cases. The [review workflow](REVIEW_WORKFLOW.md) defines the operator steps and exact counters.

### 4. Review the boundaries and correct the findings

Security review covered HTTP and database behavior, browser identity and rendering, simulator transport and checkpoints, and container configuration. It led to exact Host/Origin checks, bounded validation errors, safer CSV export, a restricted runtime database role, and stronger transport and checkpoint validation. Recorded scans and their limits are in [SECURITY.md](SECURITY.md).

A subsequent code review identified five further corrections:

| Finding                                                             | Implemented correction and retained evidence                                                                                           |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Calculated dates could exceed the input parser's range              | A derived-date parser handles corrected timestamps; public result reads remain available if auxiliary review construction fails.       |
| Vite's Host rewriting conflicted with the browser Origin            | The proxy preserves Host; actual Vite-to-Fastify tests cover accepted local mutations and rejected foreign origins.                    |
| Two simulator processes could write one checkpoint                  | Exclusive lifetime ownership is acquired before state access; separate-process tests cover contention, abrupt termination, and replay. |
| Valid loft identifiers could be lost or rejected as dictionary keys | Strict distance-map validation preserves exact keys while retaining prototype-poisoning protections.                                   |
| Readable dates concealed fractional timestamp differences           | Result explanations show exact UTC values alongside localized dates; browser tests distinguish nanosecond arrivals.                    |

The detailed findings, implementation links, and regressions are preserved in [CODE_REVIEW.md](CODE_REVIEW.md). Browser review also corrected focus and field-label behavior, mobile overflow, acknowledgment handling, and mutation targets during navigation. The final workflows exercise these behaviors without forced clicks or extended test timeouts.

## Agent verification evidence

The final implementation record contains **445 passing tests and 180 independent scenario crosschecks**. Integration, database security, public-protocol, and browser checks used native PostgreSQL 18.7. Desktop and mobile Chromium workflows exercised the built application with its restricted database login. A native PostgreSQL stop/start check retained all 508 accepted events and the compared settings state. A separate clean source copy passed installation, build, and checks.

| Evidence                                                                                          | What it establishes                                                                                    |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [Domain tests](../tests/domain/)                                                                  | Calculation decisions, exact arithmetic, delivery-order and retry invariance, and uncertainty handling |
| [Simulator tests](../tests/simulator/) and [scenario crosschecks](../scripts/verify-scenarios.ts) | Independently expected scenarios, transport behavior, durable retries, and checkpoint ownership        |
| [Integration tests](../tests/integration/) and [security regressions](../tests/security/)         | Persistence, concurrent writes, guarded actions, exact identifiers, and local trust boundaries         |
| [Public protocol fixture](../scripts/verify-protocol.mjs)                                         | Expected results through ordinary HTTP requests against the running application                        |
| [Browser workflows](../tests/e2e/)                                                                | User-visible behavior, localization, source inspection, and recovery from request failures             |
| [Verification record](VERIFICATION.md)                                                            | Exact counts, environment, clean installation, persistence evidence, and remaining acceptance checks   |

The executed checks establish behavior in the recorded agent environment. Docker build/start, persistence across Docker `down/up`, container runtime enforcement, arm64 execution, and final derived-image scans were not executed there because a usable Docker runtime was unavailable. These remain limits of the agent's verification record. The supplied [Compose verification script](../scripts/verify-compose.mjs) prepares the startup and persistence checks for an equipped machine.

## Scope, owner review, and publication

The original brief proposed a four-hour exercise. The owner requested continued development, a bilingual interface, broader evidence-recovery workflows, and subsequent reviews. This delivery represents that expanded scope; no four-hour completion claim is made.

Technical documentation, identifiers, logs, and test names are in English. The interface supports Ukrainian and English. Explanations live in Markdown; `npm run verify:source` checks the no-comments rule for source and configuration files.

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Her [owner review](OWNER_REVIEW.md) records final acceptance and the subsequent authorization to publish on GitHub under her account. Karyna is responsible for the reviewed submission and the publication decision. The AI agents' implementation, review, and automated verification work remains attributed above.

Her confirmation is an overall manual review, with no itemized commands, hardware, operating system, browser matrix, or architecture-specific results supplied. It complements the recorded automated evidence without changing its provenance or filling its environment-specific gaps.

The initial handoff was a source folder and archive without Git initialization. The owner's later publication instruction superseded that restriction. Commits record actual current publication and maintenance actions, without backdating or reconstructing an earlier development history. Repository publication is separate from deploying the application. [VERIFICATION.md](VERIFICATION.md) remains the detailed record of executed checks, while [OWNER_REVIEW.md](OWNER_REVIEW.md) records the owner's personal acceptance.
