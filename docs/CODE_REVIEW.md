# Code review resolution

Review and correction date: 2026-12-09.

The owner requested a read-only review against the [original brief](https://tl-brief-a01fqoiw2rhoy8.pages.dev/), then authorized correcting all reported findings. This document records those corrections without claiming that source inspection proves every deployment property. The complete executed verification and environment boundaries are maintained in [VERIFICATION.md](VERIFICATION.md).

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Her final [owner acceptance](OWNER_REVIEW.md) is recorded separately from the automated regressions described here.

## Reported findings

| Finding                                                                                                                  | Correction                                                                                                                                                                                                     | Regression evidence                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1: a supported calibration can produce an expanded derived year, and the review projection used the strict input parser | Use `parseDerivedInstant` for calculated arrival timestamps. Calculate review lazily so mandatory public results, race details, and CSV exports remain independent of auxiliary review failures.               | Native database fixture crosses year 9999, checks every read endpoint and application restart. A separate fault-isolation test verifies results remain available when the review projection throws.                                                                  |
| P2: Vite rewrote Host while preserving browser Origin, causing ordinary development mutations to receive 403             | Use explicit proxy objects with `changeOrigin: false` for every existing route. Preserve the server's exact Origin protection.                                                                                 | Actual Vite-to-Fastify HTTP fixture covers same-origin POST/PATCH for localhost and 127.0.0.1, and foreign-Origin rejection before database access.                                                                                                                  |
| P2: overlapping simulator processes could replace one another's checkpoint                                               | Acquire an exclusive nonblocking kernel lock before loading state, retain its open descriptor throughout execution, and close it in `finally`. Canonicalize path aliases and retain the persistent lock inode. | Separate Node processes prove contender rejection before HTTP/state changes, SIGKILL recovery, identical pending payload replay, and unchanged lock inode. Other cases cover aliases, independent checkpoints, cleanup, missing utility, and unsupported hard links. |
| P2: an otherwise valid loft identifier could not be represented by the distance-map parser                               | Validate dictionary entries without dropping special keys. Allow a numeric prototype-shaped key only after the complete race passes strict validation.                                                         | Both ingestion routes preserve numeric `__proto__`, constructor/prototype/toString keys, while object prototype payloads and extra fields are rejected before persistence. Native database fixtures verify durable exact-key behavior and duplicate acceptance.      |
| P3: readable result explanations hid fractional timestamp precision                                                      | Show exact UTC strings alongside localized dates for release, raw clock, corrected time, and related arrivals. Preserve all source fractional digits in both interface languages.                              | Desktop/mobile workflow compares two arrivals eight nanoseconds apart within the same displayed second, checks exact timestamps, both languages, and dialog overflow.                                                                                                |

## Earlier corrections included in this revision

The source also includes the previously completed fixes for large ambiguous identity graphs, double rounding of extreme numeric speeds, exact whitespace-containing identifiers in forms, daylight-saving gaps and repeated wall times, acknowledged simulator settings during refresh failures, completed saves during background refresh stalls, request deadlines, and race-dialog target retention during navigation.

Simulator event delivery accepts a successful protocol acknowledgment without requiring JSON. Exact checkpoint race IDs use query routes for metadata changes. Checkpoints reject inconsistent race references and conflicting canonical timer identities while retaining legitimate duplicate deliveries. Repeated failing process starts cannot advertise fresh active progress before a durably recorded delivery.

## Decisions and boundaries

The external timestamp contract remains unchanged. Derived timestamps use a different parser because their corrected range can be wider than the input range. The public result remains a bare array of objects containing only `ring` and `speed_m_per_min`.

Opaque identifiers are preserved rather than normalized. Accepting a positive numeric distance under a prototype-shaped name does not enable arbitrary prototype objects. Strict schemas and the normal JSON poisoning controls still apply to the rest of the request.

Checkpoint ownership uses Linux util-linux `flock` and a descriptor inherited by a short-lived utility process. Node retains the same open-file description until cleanup or process death. There is no stale PID timeout, lock stealing, npm lock dependency, or long-running helper. Do not delete or replace the sibling `.lock` file while a simulator is running. Storage must be local or a Docker named volume, and ownership is advisory between cooperating processes. Native simulator use requires Linux and util-linux; Docker Compose supplies Linux on macOS and Windows, including Apple Silicon hosts.

## Agent verification and environment boundaries

The corrected source passed 445 automated tests and 180 independent scenario crosschecks. The final integration, security, public-protocol, and desktop/mobile browser runs used native PostgreSQL 18.7. A complete native database process restart retained the compared state of all four application tables, including 508 events, and the restarted application returned the expected public results. Detailed counts and commands are recorded in [VERIFICATION.md](VERIFICATION.md).

The Compose configuration contains the application, separate PostgreSQL service, continuously delivering simulator, readiness gates, and named persistent volumes. Configuration validation can establish that these declarations are coherent, but it cannot establish successful container execution.

Docker image build/start, Docker volume preservation across ordinary `down`/`up`, runtime container restrictions, arm64/Apple Silicon execution, and final derived-image scans were not executed in the agent environment because a usable Docker runtime was unavailable. These are limits of that verification record, not demonstrated application defects. The owner's general manual-review confirmation supplies no per-platform measurements or new scanner outputs.

These corrections were completed under the initial source-only handoff. The owner subsequently authorized GitHub publication under `@karynadolina`. Publication commits record actual current actions without backdating or reconstructing the earlier development work; publishing the repository does not deploy the application.

## Relevant implementation and tests

- [Server review and cache](../src/server/app.ts), [review timestamps](../src/server/review.ts), [JSON boundary](../src/server/json.ts), and [validation](../src/server/validation.ts).
- [Development proxy](../vite.config.ts) and [actual proxy regression](../tests/security/dev-proxy.test.ts).
- [Checkpoint ownership](../src/simulator/ownership.ts) and [cross-process regressions](../tests/simulator/ownership.test.ts).
- [Result explanation](../src/web/pages/RacePage.tsx) and [browser regressions](../tests/e2e/adversarial.spec.ts).
- [Database boundary regressions](../tests/integration/adversarial.test.ts), [JSON safety](../tests/security/json-boundary.test.ts), and [public result isolation](../tests/unit/public-results-isolation.test.ts).

## Primary lock semantics references

- [Linux flock(2)](https://man7.org/linux/man-pages/man2/flock.2.html).
- [util-linux flock(1)](https://man7.org/linux/man-pages/man1/flock.1.html).
