# Verification record

This file distinguishes executed checks from prepared verification procedures. The latest source includes the five authorized corrections in [CODE_REVIEW.md](CODE_REVIEW.md), the security review described in [SECURITY.md](SECURITY.md), and the evidence-based attention workflow described in [REVIEW_WORKFLOW.md](REVIEW_WORKFLOW.md). Verification after the code review used focused regressions and the existing suites; it was not a new open-ended penetration test.

## Owner manual verification

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Her confirmation and publication authorization are recorded in [OWNER_REVIEW.md](OWNER_REVIEW.md).

The executed checks and environment limitations below describe the agents' retained verification evidence. They remain distinct from the owner's complete manual review; her individual devices, platform-specific runs, and command logs were not enumerated with that confirmation.

## Agent verification environment

- Date: 2026-12-09.
- Execution platform: Linux x64.
- Node.js: 24.22.3; npm: 11.21.3.
- Final native integration database: PostgreSQL 18.7, reporting `server_version_num = 180007`, launched in an isolated data directory by temporary validation tooling outside the deliverable. Compose derives its database image from official PostgreSQL 18 Bookworm and applies available package upgrades during a fresh build. The final native checks match the Compose database major version; native and container binaries are not claimed to be identical.
- Browser: Chromium 158.0.8127.0, driven by Playwright 1.65.2 against the built application and real PostgreSQL 18.
- Earlier security baseline: Trivy 0.77.0, verified against its official release checksum; vulnerability database updated 2026-12-09. Image scans used remote linux/amd64 manifests without executing containers.
- Initial verification delivery: source folder and archive. The owner subsequently authorized GitHub publication under `karynadolina`; deployment remains outside the requested scope.

## Agent-executed checks

| Check                                                     | Result                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------ |
| TypeScript check                                          | Passed                                                             |
| Production React and Node builds                          | Passed, including the database bootstrap entry point               |
| Domain, simulator, validation, and HTTP/static unit tests | 256 passed across 18 files                                         |
| Security regression suite                                 | 79 passed across six files with real PostgreSQL 18 available       |
| PostgreSQL integration suite                              | 52 passed across three files                                       |
| Browser workflows                                         | 58 passed: 29 desktop and 29 mobile                                |
| Independent simulator/schema oracle crosschecks           | 180 passed across six scenarios and 30 seeds                       |
| External public HTTP protocol fixture                     | Passed against the running built application                       |
| Continuous simulator over actual HTTP                     | Delivered events and completed a synthetic race                    |
| Restricted runtime database login                         | Used by the real application during the final protocol/browser run |
| Source comment policy                                     | Passed for 92 code/configuration files                             |
| Standalone Compose configuration validation               | Passed with Compose 5.6.0                                          |
| Earlier npm dependency audit                              | Zero known vulnerabilities across 304 resolved dependencies        |
| Earlier npm registry signatures                           | No invalid or missing signatures reported                          |
| Production dependency inventory                           | CycloneDX 1.5 SBOM retained for the unchanged dependency tree      |
| Earlier Trivy source secret scan                          | No detected secret findings in its recorded source snapshot        |
| Earlier Trivy Dockerfile configuration scan               | Three findings retained with contextual triage; see image review   |
| Earlier Trivy upstream base-image scans                   | Completed; package findings remain, not a clean-image result       |

The automated test suites total **445 passing tests**, plus **180 independent oracle crosschecks**. The count covers the final successful run of each suite, not retries or generated property-test inputs. This total includes the 12 PostgreSQL-dependent security cases. Running `npm run check` without `TEST_DATABASE_URL` explicitly skips those 12 cases; the final integrated security run supplied that variable and passed all 79.

The native sequence ran `npm run check`, `npm run test:integration`, and `npm run build` with PostgreSQL 18 available. The built application then served the external protocol fixture and browser suite. A separate database process restart checked persistence with the same data directory.

The external protocol fixture verifies late race metadata, out-of-order delivery, retry deduplication, clock reset and calibration, ring replacement, first arrival, entry-ring preservation, and the exact bare-array public response. It does not import the production calculation engine.

### Regressions for the five code-review findings

| Finding                                              | Executed evidence                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expanded derived dates and auxiliary review failures | A valid year-9999 calibration fixture produced a derived year above 9999 while all read endpoints remained available, including after application restart. A separate unit fixture made the review builder throw and confirmed public results, race details, and CSV still succeeded. |
| Vite Host/Origin mismatch                            | Actual Vite-to-Fastify HTTP tests passed same-origin POST and PATCH through both localhost and 127.0.0.1, while foreign-Origin requests were rejected before database access.                                                                                                         |
| Concurrent simulator checkpoint writers              | Separate Node processes verified exclusive ownership, rejection before HTTP or checkpoint mutation, recovery after SIGKILL, exact pending-payload replay, stable lock inode, and path-alias behavior. Other cases check failure cleanup, missing `flock`, and unsupported hard links. |
| Valid prototype-shaped loft identifiers              | Security tests preserved numeric `__proto__`, constructor, prototype, and toString dictionary keys, while rejecting object-valued poisoning attempts and unexpected fields. Real PostgreSQL fixtures checked both ingestion routes and idempotent retry behavior.                     |
| Hidden timestamp precision in explanations           | Desktop and mobile cases displayed two arrivals eight nanoseconds apart in the same readable second, preserving exact UTC fractions and switching correctly between Ukrainian and English.                                                                                            |

The first integrated browser run exposed an incorrect assertion in a new lost-acknowledgment regression: it expected HTTP 200 for a newly accepted event, whose documented success status is 201. The assertion was corrected to require 201 for first acceptance and 200 with `duplicate: true` for retry. The complete 58-case browser suite was then rerun successfully. The product response contract was not changed to accommodate the test.

### Security verification

The security suite covers exact Host/Origin rules and valid protocol clients, malformed payload limits, prototype poisoning, bounded error output, CSV escaping, SQL-shaped identifiers, and database-error masking. The actual Vite proxy is now covered rather than inferred from direct application injection alone. Real database fixtures verify permitted runtime operations and denied event UPDATE/DELETE/TRUNCATE, schema changes, role creation, privilege escalation, and unsafe bootstrap configurations.

Simulator regressions use actual local HTTP servers to verify that a redirect target receives no event body. They also check oversized response cancellation, successful non-JSON acknowledgments, invalid/oversized checkpoint rejection, semantic event validation, mode `0600` atomic writes, exclusive process ownership, and recovery.

Raw npm, image, source-scan, signature, and SBOM outputs are retained under [security/](security/). [IMAGE_REVIEW.md](security/IMAGE_REVIEW.md) separates scanner severity, distribution/vendor context, source changes, and checks that still require a built image.

The npm manifest and lockfile did not change during the five code-review corrections. The retained dependency audit and signatures therefore describe the same dependency tree at the earlier review time on 2026-12-09. Baseline source scans describe their recorded snapshot; they were not silently relabeled as scans of every later edit. This correction also installs util-linux explicitly in the Node build and runtime stages. Final derived-image builds and rescanning remain outstanding.

### Attention workflow verification

The domain suite verifies harmless pre-release and zero-duration observations, exact blocker references, safe elapsed-clock bounds, equality and nanosecond counterexamples, successive reboots, contradictory windows, and late-fact resolution. A generated-history property checks 120 physical histories against independently known true instants. Bounds do not invent corrected timestamps or clock offsets.

Additional regressions cover an iterative 150,000-link identity history, extreme rounded numeric output, 200 generated timestamp round trips, and 160 generated physical histories checked at every delivered prefix. Generated-example counts are not added to the 445 test total.

Queue regressions distinguish root causes, unique affected entries, actually observed unknown ring numbers, and raw observations. They cover missing race definitions, closed races, known aliases, ambiguous graphs, duplicate registration, harmless history, and sampling. Preview regressions cover scoped coherence, source-payload substitution, added alias facts, branches/merges/cycles, real missing restart recovery, and impossible minimum elapsed time across unknown intervals.

The real PostgreSQL review suite verifies preview requests do not write, guarded actions resolve their intended evidence gaps, duplicates remain idempotent, and concurrent changes cannot both introduce a conflicting result. Organizer race registration is checked against all saved aliases under the same lock. A 30-timer fixture proves source references and exact observed-ring pagination remain complete beyond the 25 embedded samples. A six-mode scenario regression establishes zero active causes after complete evidence for the five recovery modes; the explicit unresolved mode retains its genuine gaps.

### Browser verification

The browser suite covers language switching and persistence, race creation, result provenance, late clock correction, ring replacement, event filtering and payload inspection, and simulator control persistence. The new review flows additionally cover ring/clock/restart source confirmation, rejected merges, stale previews, all-known-alias registration prevention, precise timestamp evidence, missing race registration, informational scope, and a timer outside the observation sample. Field names and descriptions were separated after real browser checks exposed inaccessible exact label selection. Security scenarios additionally cover distinct percent/slash race identifiers, dot-only identifiers through read/update/export, hostile stored markup, and hostile locale storage.

The final run used the restricted database login with `MIGRATE_ON_START=false`, after executing the separate bootstrap entry point. The external protocol fixture and all 58 browser cases passed. The running simulator completed a race during the same verification session.

New cases also exercise exact whitespace-containing identifiers, local daylight-saving gaps and repeated wall times, nanosecond UTC input and display, acknowledged saves during failed or stalled background refreshes, lost acknowledgments and exact retries, captured mutation targets during navigation, long dialog values, and keyboard controls.

| Additional observation                                      | Result                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------- |
| Mobile viewport, document, body, and visual viewport widths | All 390 px                                                           |
| Browser runtime errors in inspected workflows               | None                                                                 |
| Native PostgreSQL 18 stop/start persistence                 | All 508 events and compared settings retained; revision remained 508 |

The final persistence check captured ordered rows from `events`, `event_revision`, `race_settings`, and `simulation_settings`, stopped PostgreSQL, and started a new database process with the same data directory. The complete SHA-256 state digest remained `0bae76ad2e37d1a2231aa5e6a815079140c4ebaa15b6f433dbce203f3b401fc1`. The 508 events included 111 race registrations. The restarted built application returned the expected fixture speeds of 2000 and 1000 m/min in order and served the review endpoint successfully. This is a native stop/start check, not a Docker volume `down`/`up` result.

Mobile coverage is Linux Chromium emulation, not physical iOS/Safari verification. The browser binary came from a temporary npm-packaged Chromium distribution because the standard download endpoint was unavailable; this validation tool is not an application dependency. The deliverable retains ordinary Playwright configuration and a browser-test container profile.

### Clean-source reproducibility

A fresh source-only directory was created after all code-review corrections, excluding dependencies, build output, local environment files, simulator state, Git state, and browser reports. The 125-file pre-install inventory contained no unexpected generated artifacts. These commands completed successfully, each with exit code 0:

```sh
npm ci --no-audit --no-fund
npm run build
npm run check
```

The clean check passed TypeScript, 256 ordinary tests, 67 security cases, 180 independent scenario crosschecks, and the source-comment policy for 92 code/configuration files. Its 12 database security cases were explicitly skipped because `TEST_DATABASE_URL` was absent. Those 12 cases and all 52 integration cases passed separately in the integrated PostgreSQL 18 run above.

The original and clean-copy lockfiles retained the same SHA-256 before and after installation: `0eb3287ec714f94d793e60cd5108a40d1059a7b2418542f44ea6000d33eb49e5`. A file-hash comparison also confirmed that code and configuration remained unchanged during the clean check. Subsequent changes only completed the documentation and delivery metadata. The source formatting check passed as well.

### Documentation refinement

A subsequent documentation pass revised `AI_WORKFLOW.md`, `AGENTS.md`, and `REVIEW_WORKFLOW.md` for clearer development provenance, maintenance instructions, and operator guidance. The evidence review workflow was checked against the implemented queue, schemas, transactional guards, and interface behavior. The pass clarified preview scope, registration request shapes, error outcomes, counters, and per-race simulator expectations.

Markdown formatting, local paths and heading links, referenced npm scripts, and the JSON example were checked. File hashes confirmed that application code, tests, configuration, and the lockfile remained identical to the verified implementation. Runtime suites were not rerun for this documentation-only change; the execution results above remain the preceding implementation verification record.

## Agent container and platform verification boundary

Actual Docker image builds/runs, container network and filesystem enforcement, a Docker `down`/`up` volume cycle, and Apple Silicon execution were unavailable here. An ordinary daemon query was denied access to `/var/run/docker.sock`; a permitted rootless alternative lacks the required tools and UID/GID mapping support. No attempt is represented as a successful container run.

The upstream image scans do not measure the final derived images after package upgrades, removal of unused Node package-manager tooling, and explicit util-linux installation. Final image rescanning is still required. No report suppresses remaining image findings or claims all critical/high advisories are eliminated.

The full local startup/persistence procedure is prepared as:

```sh
npm run verify:compose
```

It copies clean source, uses an isolated Compose project, builds and starts the default services, submits and checks a fixture, performs `down` followed by `up`, confirms the result remains, and runs the automated test profile. Only its own verification resources are removed after success; a failure preserves diagnostic resources.

Additional container commands are:

```sh
docker compose --profile test run --rm tests
docker compose --profile e2e run --rm e2e
```

Official tag metadata for [Node 24 Bookworm slim](https://hub.docker.com/v2/repositories/library/node/tags/24-bookworm-slim) and [PostgreSQL 18 Bookworm](https://hub.docker.com/v2/repositories/library/postgres/tags/18-bookworm) lists linux/amd64 and linux/arm64. Configuration and metadata support the intended portability, but do not replace execution on those target platforms.

## Scope and history

The previous verification baseline comprised 362 tests against native PostgreSQL 19. The corrected source has now been checked against PostgreSQL 18 with the expanded results above; the older numbers are not the current completion claim.

The owner requested expanded scope beyond the exercise's original four-hour budget. Git creation and pushing were initially reserved to the owner; she subsequently authorized publication under her GitHub account after confirming her full manual review. The collaboration record describes work actually performed. Publication commits record current actions rather than a reconstructed development timeline, and this document makes no four-hour completion or unexecuted deployment claim.
