# Loftline

A local pigeon-racing application with explainable standings, a season overview, and a timer simulator. Accepted events survive restarts. Late deliveries, clock checks, and ring replacements can revise results without losing the evidence behind them.

The interface supports Ukrainian and English. It includes race creation, standings and arrival explanations, timer intervals, bird statistics, an event journal, CSV export, and simulator controls.

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Her final acceptance and authorization to publish on GitHub are recorded in [Owner review](docs/OWNER_REVIEW.md).

The [code review resolution](docs/CODE_REVIEW.md) records the latest corrections, their focused regressions, and the remaining environment acceptance checks. Result explanations include both readable local dates and exact UTC timestamps with their original fractional precision.

## Start with Docker

Requirements: Docker with Docker Compose v2 or newer and a browser. The first build needs internet access to download public images and npm packages. Running the built application requires no cloud account, API key, or paid service.

From this directory:

```sh
docker compose up
```

Open [http://localhost:3000](http://localhost:3000). Compose starts PostgreSQL, runs a one-shot migration and permission setup, then starts the application and simulator. The application uses a restricted database login; the simulator waits for the app. Its first batch is accelerated so the interface has an example season to explore.

Ukrainian is the initial interface language. Select **EN** in the header to switch; the choice persists in that browser. The default simulator scenario is **Mixed**, with seed `42`. Previously saved controls take precedence after a restart.

New Mixed races demonstrate recovery: delayed clock checks, reported ring replacements, and late visits eventually establish all ten results. Select **Unresolved evidence** to examine the separate seven-result scenario with deliberately missing calibration, an unreported replacement, and a missing return. Scenario changes apply to the next batch; a saved batch resumes its original events, including older Mixed batches that contain unresolved evidence.

If port 3000 is occupied, set `APP_PORT` in a local `.env` file, or use a shell environment variable:

```sh
APP_PORT=3001 docker compose up
```

The published HTTP port is bound to `127.0.0.1`. PostgreSQL has no published host port. Exact Host and browser Origin checks protect the local browser boundary. There is no authentication: this is a local application, and the included database credentials are local development defaults. Read [Security](docs/SECURITY.md) for the threat model, fixes, scanner evidence, and remaining image verification.

### Keep data between runs

```sh
docker compose down
docker compose up
```

The named `postgres_data` and `simulator_state` volumes retain accepted events, settings, and the simulator's delivery cursor. Removing volumes also removes their data; ordinary `down` does not do this. Use `docker compose up --build` after changing source files.

## Resolve attention items

The **Needs attention** page groups observations by their actual cause. Its separate counters distinguish affected entries, unknown rings, and source observations. Repeat reads, historical timer intervals without affected results, and provably ineligible visits do not inflate the active cause count.

Use the queue to preview a documented ring replacement, enter an observed clock check, recover an authentic missing restart record, or supply missing race registration. Each reviewed evidence action shows its impact before confirmation and rechecks related facts atomically when saved. Race creation validates all saved ring relationships in the same transaction, including identities that have never raced. Conflicting changes remain blocked; source events are never rewritten to clear a badge.

All five ordinary simulator modes finish with zero active causes after their complete evidence arrives. **Unresolved evidence** remains available to verify honest handling of missing facts. Existing saved races and checkpoint batches retain their original evidence. Read [Review workflow](docs/REVIEW_WORKFLOW.md) for the exact counters, source-record requirements, and cases that cannot be resolved without additional facts.

## Review and test

The [review guide](docs/REVIEW_GUIDE.md) gives a focused walkthrough. Automated checks can run entirely inside containers:

```sh
docker compose --profile test run --rm tests
```

This runs TypeScript checking, domain/simulator/unit and security tests, 180 independent scenario crosschecks across six modes, the source-comment policy check, and integration tests against the Compose PostgreSQL service. PostgreSQL tests create and remove isolated schemas, roles, and a temporary test database; administrative test credentials are separate from the application's runtime login.

Optional browser tests use Chromium in desktop and mobile viewport configurations:

```sh
docker compose --profile e2e run --rm e2e
```

The external protocol fixture sends ordinary HTTP requests to the running application. With Node.js 24 installed on the host:

```sh
npm run verify:protocol
```

Or, after the default services are running, use the test container:

```sh
docker compose --profile test run --rm -e APP_URL=http://app:3000 tests npm run verify:protocol
```

The fixture appends uniquely named verification events and checks late metadata, duplicate delivery, clock recovery, ring replacement, first arrival, and the exact public response shape.

### Clean-directory and persistence check

With host Node.js 24 and a working Docker Compose installation:

```sh
npm run verify:compose
```

This script copies the source into a clean temporary directory, uses a separate Compose project, builds and starts the default services, submits a known race, checks its result, performs `down` followed by `up`, and checks the persisted result again. It then runs the container test profile. Successful verification removes only that temporary project's resources. On failure, it prints the retained directory and project name for inspection. Its default HTTP port is `33073`; set `VERIFY_PORT` to change it.

### Verification status

Use [VERIFICATION.md](docs/VERIFICATION.md) for the agent-run commands, outcomes, and environment limitations. The corrected source passed 445 automated tests and 180 independent scenario crosschecks. Integration, security, public-protocol, and desktop/mobile browser checks used native PostgreSQL 18.7, matching the major version configured in Compose. A separate native database stop/start check preserved all 508 accepted events, settings, and fixture results. The agent environment validated Compose configuration but could not access the Docker daemon. Its record therefore does not include container startup, the Docker volume round trip, final image rescanning, or container execution on both amd64 and arm64. The commands above support reproducible verification on an equipped machine; the owner's general manual-review confirmation does not supply those environment-specific records.

## How a result is decided

1. Preserve each logical event once, rejecting conflicting reuse of its identity.
2. Order each timer's history by `seq` and divide it at `power_on` events.
3. Apply a clock check's exact offset to its entire interval. The initial interval starts with zero offset.
4. Resolve only documented, unambiguous ring replacement chains.
5. Establish the first valid arrival strictly after release. Withhold a result if an earlier uncertain arrival could change it.
6. Rank exact speeds, then round published speeds to two decimal places.

Results include the ring used in the race entry. The detailed UI also shows the observed ring, raw clock, correction, distance, and duration. A clock discrepancy is evidence to review; the application does not infer fraud.

## Development

Use Node.js **24.x** and an accessible PostgreSQL database. The native API and Vite development server default to loopback. Database migrations run when the API starts.

```sh
npm ci
DATABASE_URL=postgres://loftline:loftline@127.0.0.1:5432/loftline npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Vite proxies application requests to port 3000. In another terminal, start the HTTP simulator if desired:

```sh
npm run simulate
```

The Vite proxy preserves the browser's original Host header so the same-origin API boundary also works in development. Native simulator execution requires Linux with util-linux `flock`; use Docker Compose on macOS or Windows, or a suitably configured Linux environment such as WSL2. Docker build/test and runtime stages install util-linux explicitly.

Only one simulator process may own a checkpoint. Ownership is acquired before the checkpoint is read or changed and released when the process exits, including after an abrupt termination. A second process using the same checkpoint exits with a clear error. The sibling `.lock` file is intentional and must not be deleted or replaced while the simulator is running. Use separate checkpoint paths for independent simulators, on a local filesystem or Docker named volume.

For an existing native database and a production build:

```sh
npm run build
DATABASE_URL=postgres://loftline:loftline@127.0.0.1:5432/loftline npm start
```

`.env.example` lists common settings. Native scripts do not automatically load an `.env` file; pass or export their environment variables. Native integration tests require `TEST_DATABASE_URL`. The Compose database is deliberately not exposed on the host, so the native example assumes a separately accessible database.

## Project map

| Location                  | Responsibility                                                                   |
| ------------------------- | -------------------------------------------------------------------------------- |
| `src/domain/`             | Pure deterministic event projection and exact time/speed arithmetic              |
| `src/server/`             | HTTP validation, transactional persistence, snapshots, and presentation views    |
| `src/shared/contracts.ts` | Protocol and application response types                                          |
| `src/web/`                | React interface, Ukrainian/English translations, and query state                 |
| `src/simulator/`          | Seeded scenario generation, HTTP delivery, and durable delivery state            |
| `migrations/`             | Checksummed PostgreSQL schema migrations                                         |
| `tests/` and `scripts/`   | Behavioral checks, browser workflows, protocol fixture, and startup verification |

Read [Architecture](docs/ARCHITECTURE.md), [Assumptions](docs/ASSUMPTIONS.md), [API](docs/API.md), [Security](docs/SECURITY.md), [AI workflow](docs/AI_WORKFLOW.md), and the [brief summary](docs/BRIEF.md) for the decisions behind the implementation.

## Development and publication

The project was initially delivered as a source folder and archive without Git initialization. After completing her manual review, the owner authorized GitHub publication under `@karynadolina`. Publication records the source as it exists at that stage; commits record actual current actions without backdating or reconstructing the earlier development history. GitHub publication does not deploy this local application. Independent reviewers can use a fresh clone for the documented startup and persistence checks.

The owner requested expanded scope beyond the original exercise's four-hour budget. This delivery makes no four-hour completion claim.
