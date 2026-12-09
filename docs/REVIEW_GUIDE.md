# Reviewer guide

For a 30-minute review, prioritize the public protocol, one explained result, and the automated test profile. Initial image/package downloads depend on the review machine, so begin startup before reading the design notes. Browser and clean-directory checks are additional verification paths.

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. [Owner review](OWNER_REVIEW.md) records her overall acceptance separately from the automated evidence. The steps below provide a repeatable walkthrough for independent reviewers.

## 1. Start the default services

```sh
docker compose up
```

Open [http://localhost:3000](http://localhost:3000). The database becomes ready, the one-shot initialization service completes, the app becomes healthy, and the simulator starts. Select **EN** if preferred. The language selection persists across browser reloads.

The first simulator batch is accelerated. Once it completes, open its race from the overview. Pause the simulator on the Simulator page if a stable screen is useful for inspection.

## 2. Follow one result back to evidence

In a race, inspect **Standings**, **Entries**, and the arrival audit. Open a result explanation and compare its entry ring, observed ring, loft distance, raw clock, correction, corrected arrival, and duration.

A newly generated Mixed race finishes with ten recognized results from ten entries. During delivery, some observations remain uncalibrated or unregistered. The simulator sends the actual clock checks after the disordered telemetry, then completes the replacement chain, then delivers one bird's delayed visits. Inspect a subsequent race at the regular delivery interval to see those reasons resolve as their evidence arrives.

Select **Unresolved evidence** on the Simulator page to exercise persistent gaps. That mode keeps seven recognized results and distinct examples of a missing return, an arrival waiting for calibration, an unreported replacement, and an unrelated visitor. These observations remain visible until the relevant evidence is supplied. A scenario change applies to the next batch. Stored batches resume their exact event arrays after a restart, so an older Mixed batch can still contain its original unresolved cases.

The documented replacement chain also demonstrates that the public result keeps the registered ring even when the observed ring changed. The Timers page shows separate intervals around restarts. The Activity page exposes the accepted-event journal and filtering.

## 3. Check the public protocol from outside the app

With the default services running, a Docker-only reviewer can use:

```sh
docker compose --profile test run --rm -e APP_URL=http://app:3000 tests npm run verify:protocol
```

With host Node.js 24, the equivalent command is:

```sh
npm run verify:protocol
```

This appends a uniquely named race and asserts an exact public result array after delayed metadata, duplicate delivery, clock recovery, and ring replacement. It prints the race ID so the same evidence can be inspected in the UI.

To submit an independent scenario, use `POST /events` with one object per request and read `GET /races/{race_id}/results`. [API.md](API.md) includes complete example objects. The calculation does not depend on simulator-specific identifiers or hidden expected answers.

## Resolve a real review cause

Open **Needs attention** and select a race or timer. Inspect the unique cause count separately from affected entries, unknown ring numbers, and individual observations. The informational view retains evidence that cannot affect the current result; closing a race does not remove an active cause.

For missing calibration, enter an actual saved clock check. For different offsets separated by a missed reboot, enter that authentic `power_on` record. For an unregistered ring, record only a documented replacement. Preview the impact, verify the source, and confirm. An exact retry is harmless; a related change after preview requires another review. Unknown race metadata can be supplied with its original ID and original registration facts. Read [REVIEW_WORKFLOW.md](REVIEW_WORKFLOW.md) for limitations and source inspection beyond the 25 embedded observation samples.

## 4. Run the automated checks

```sh
docker compose --profile test run --rm tests
```

This checks types, behavioral/property and security tests, the no-source-comments policy, and real PostgreSQL integration. Database security tests use isolated schemas, roles, and a temporary database. Optional browser checks are:

```sh
docker compose --profile e2e run --rm e2e
```

The browser configuration includes Chromium desktop and mobile viewport projects; a mobile viewport check is not a native-device or Safari certification. Fixtures can add verification races to the local journal. Consult [VERIFICATION.md](VERIFICATION.md) for the environments and commands actually executed before delivery.

## 5. Inspect the important decisions

| Question                                                  | Where to look                                                                                                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Why does a late check fix earlier observations?           | [Timer interval projection](../src/domain/timers.ts) and [Architecture](ARCHITECTURE.md)                                                                      |
| Can an unknown earlier arrival invalidate a later result? | [Race projection](../src/domain/project.ts) and `Clock recovery` tests in [project.test.ts](../tests/domain/project.test.ts)                                  |
| How are retries and concurrent requests handled?          | [Canonical comparison](../src/domain/canonical.ts), [repository](../src/server/repository.ts), and [integration tests](../tests/integration/protocol.test.ts) |
| What information cannot safely be inferred?               | [Assumptions](ASSUMPTIONS.md)                                                                                                                                 |
| How did the agents divide and check their work?           | [AI workflow](AI_WORKFLOW.md) and [AGENTS.md](../AGENTS.md)                                                                                                   |
| What is the cost of rebuilding a season?                  | [Architecture benchmark](ARCHITECTURE.md#cost-and-limits) and [benchmark script](../tests/domain/benchmark.ts)                                                |

UI workflows also include creating a race, renaming it, closing/reopening it, linking reported replacement rings, and exporting CSV. Closure affects descriptive season statistics while leaving late-event correction available.

For the security changes, read [SECURITY.md](SECURITY.md), then [IMAGE_REVIEW.md](security/IMAGE_REVIEW.md). Source dependency checks are separate from operating-system package findings, and the final container images still require a build and rescan on a Docker-equipped host.

## 6. Check a fresh checkout and persistence

For the ordinary persistence requirement, note an existing race result, run `docker compose down`, start again with `docker compose up`, and compare the same race. Do not remove named volumes during that check.

For an isolated clean-directory check, use host Node.js 24 and Docker:

```sh
npm run verify:compose
```

The script creates its own temporary copy and Compose project, performs build/start, checks an exact result across `down`/`up`, and runs the automated test profile. It retains failure artifacts for diagnosis and removes its own temporary resources after success.

The initial source-only handoff was followed by the owner's authorization to publish on GitHub under `@karynadolina`. Use a fresh clone when independently verifying repository startup. [AI_WORKFLOW.md](AI_WORKFLOW.md) distinguishes the original four-hour exercise, the expanded development scope, the owner's final manual review, and the subsequent publication. Commits record actual current actions rather than a reconstructed development history; platform-specific evidence retains its recorded scope.
