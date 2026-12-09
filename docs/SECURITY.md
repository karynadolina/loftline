# Security review

Review date: 2026-12-09. Scope: the delivered source, locked npm dependencies, local HTTP boundary, PostgreSQL permissions, browser rendering and navigation, CSV export, simulator transport and checkpoints, and Docker configuration. This is a targeted engineering review with reproducible tests, not an external penetration-test certification.

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. [Owner review](OWNER_REVIEW.md) records that acceptance; it does not change the dates, results, or scope of the automated tests and scanner evidence below.

## Operating boundary

Loftline is a local application for a trusted operator. Compose publishes HTTP on loopback only and does not publish PostgreSQL. The public event protocol intentionally has no login, API key, or extra authentication header. Ordinary timer clients and the simulator can therefore use the exact required endpoints.

The review treats incoming JSON, race identifiers, names, browser storage, and spreadsheet text as untrusted. It also considers a malicious website attempting to reach a local service. Host and Origin checks protect the browser boundary; they do not authenticate another process already running on the same machine. The supplied database passwords are local development defaults, not deployment secrets.

## Findings and changes

| Finding                                                                                                                                             | Change                                                                                                                                                                                         | Evidence                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Arbitrary Host values reached local reads and writes, including a matching hostile Origin that resembles a DNS-rebinding request.                   | Exact hostname allowlist; strict authority parsing; same-origin browser requests only; explicit cross-site and same-site browser mutations rejected. Forwarded headers do not establish trust. | HTTP security regressions reject hostile requests before database access while preserving loopback, Docker, Vite, and headerless protocol clients.                 |
| Large invalid distance maps amplified validation work and error output.                                                                             | At most 10,000 distance keys checked before validating values; at most 50 returned issues; bounded paths/messages; unknown-key names are not echoed.                                           | A 689 KB / 50,000-key fixture changed from a 4.39 MB error to 182 bytes. A 10,000-invalid-entry fixture returns 4,089 bytes and 50 issues.                         |
| Literal percent-encoded identifiers could be decoded twice and select another race. Dot-only identifiers were normalized by the browser URL parser. | Decode the raw route segment once; use query-based internal routes for exact `.` and `..` identifiers. The public event/results protocol remains unchanged.                                    | Desktop and mobile browser tests navigate, update, and export distinct records without changing the neighboring identifier.                                        |
| CSV escaping did not cover full-width formula prefixes.                                                                                             | Quote and escape cells and prefix ASCII/full-width formula-like text, including whitespace-prefixed values.                                                                                    | Export regressions cover identifier columns, quotes, separators, control characters, and `＝`, `＋`, `－`, `＠`.                                                   |
| The long-running application originally used the PostgreSQL bootstrap administrator.                                                                | A separate one-shot initialization service provisions a restricted runtime login. The application verifies migration checksums without running DDL.                                            | Real PostgreSQL tests exercise ingestion and organizer controls, and reject event UPDATE/DELETE/TRUNCATE, schema changes, role creation, and privilege escalation. |
| Runtime containers had a writable root filesystem and default capabilities.                                                                         | Non-root application/simulator, read-only root filesystems, dropped capabilities, no privilege escalation, bounded PID count, and a bounded temporary filesystem.                              | Compose configuration validation; runtime container enforcement was not exercised in the agent environment.                                                        |
| Simulator HTTP redirects could forward a synthetic POST to another destination, and responses were fully buffered before truncating error text.     | Redirects are rejected, the configured HTTP(S) base URL is validated, and streamed responses are limited to 1 MiB.                                                                             | A real two-server redirect test confirms the second server receives no payload; oversized successful/error responses are canceled.                                 |
| Simulator checkpoints accepted incomplete event objects and had no file size bound.                                                                 | Validate complete protocol events and strict checkpoint metadata; limit reads/writes to 16 MiB and require valid UTF-8.                                                                        | Malformed/oversized state is rejected; mode `0600` and atomic flushed writes remain covered.                                                                       |

The malformed-input memory measurements are single-process observations in the review environment, not a denial-of-service resistance guarantee. A valid local sender can still create a large journal over time; full projections grow with stored history.

Host/Origin regressions reproduce the missing HTTP boundary through Fastify injection; an actual browser DNS-rebinding exploit was not performed. Simulator destination and state paths are operator-owned configuration, so its transport findings are not described as an event-triggered SSRF vulnerability.

## HTTP controls

Default accepted hostnames are `localhost`, `127.0.0.1`, `[::1]`, and the internal Docker service name `app`. Ports are validated separately. `ALLOWED_HOSTS` replaces that list with explicit comma-separated hostnames; wildcards, URLs, ports, and an empty list are rejected. This option is not an authentication mechanism.

If a request supplies `Origin`, its scheme, host, and effective port must match the direct request origin. Opaque, foreign, malformed, and path-bearing origins are rejected. Unsafe requests with `Sec-Fetch-Site: cross-site` or `same-site` are rejected. Origin-absent command-line clients remain supported. CORS is not enabled and proxy-supplied host/protocol headers are not trusted.

Other controls include a 2 MiB request body limit, strict event object shapes, bounded identifiers and array/map sizes, finite numeric limits, PostgreSQL-safe cursor bounds, explicit prototype-poisoning rejection, socket/request timeouts, and generic server-error responses. Database connections have bounded acquisition, statement, lock, and idle-transaction times.

The JSON boundary has one narrow compatibility exception: a numeric `__proto__` loft key is allowed only after the entire payload passes the strict race-registration schema. Distance maps are validated as key/value entries and rebuilt with own data properties. Other prototype payloads, including an object-valued distance or an additional prototype/constructor field on the race or an entry, remain rejected before database access. Dedicated regressions cover both public ingestion and guarded registration.

Vite development proxies explicitly preserve incoming Host rather than replacing it with the upstream target. The server's Origin rule is unchanged. A regression starts actual Vite and Fastify HTTP servers, checks same-origin writes through the proxy, and verifies foreign-Origin requests are rejected before database operations; direct Fastify injection alone does not establish proxy behavior.

Production HTML and API responses use a Content Security Policy. Scripts must come from the same origin; inline script attributes, plugins, base-URL changes, and framing are denied. The interface still permits inline styles because React uses numeric inline style values. Hashed build assets are immutable; application data and HTML are not cached. No production source maps are emitted.

## Review workflow integrity

The review update adds read-only impact previews for ring replacement, observed clock checks, and recovered restart records. Their mutation wrappers require a bounded preview digest and recheck the proposed event against current relevant facts while holding the shared event-revision row lock. Ordinary event ingestion takes that lock first as well. Canonical duplicate retries remain successful without adding another fact; conflicting payload identities cannot overwrite history.

The digest is a coherence check, not an authentication credential. It excludes unrelated global telemetry changes so a running simulator does not prevent an operator from completing a review. Relevant changes require a new preview; new identity branches, merges, cycles, duplicate same-race aliases, incompatible checks, and impossible elapsed-time chronology are blocked. The interface's source checkbox is an operator confirmation rather than proof of independent document validation.

Organizer race registration checks all saved identities atomically, including rings without a prior race. PostgreSQL integration tests race a registration against an identity change and verify that their conflicting combination cannot both commit. Other fixtures verify preview immutability, exact duplicate retries, payload substitution, scoped invalidation, concurrent conflicting replacements, and unchanged browser Origin protection on every new endpoint. The exact observed-ring journal filter uses bound SQL parameters and is tested with SQL-shaped Unicode identifiers and pagination beyond the 25-observation queue sample.

All new actions preserve the original public event protocol. They neither authenticate another local process nor erase contradictions received through that protocol. Source timestamps remain exact to nanoseconds in calculation and review evidence, and impossible chronology cannot be used to clear an uncertainty badge. See [REVIEW_WORKFLOW.md](REVIEW_WORKFLOW.md) for the operator boundary.

The latest code review also isolates public result reads from auxiliary review-projection failures and uses the derived timestamp parser in that projection. Simulator checkpoint writes now have exclusive lifetime ownership enforced by Linux `flock`, in addition to atomic file replacement. Cross-process tests cover a rejected competing writer, abrupt owner death, and identical pending-event replay. The lock is advisory between cooperating simulator processes; a local user able to modify storage remains outside that guarantee. Docker installs util-linux explicitly, and native simulator execution requires Linux with that utility. See [CODE_REVIEW.md](CODE_REVIEW.md) for all five resolved code findings.

## Database permissions

The `migrate` service keeps the existing administrator and database volume convention, applies checksummed migrations, and provisions `loftline_runtime`. It runs before the application and exits. Existing accepted events are not rewritten by this change.

| Object                | Runtime privilege      |
| --------------------- | ---------------------- |
| Application schema    | USAGE                  |
| `events`              | SELECT, INSERT         |
| `events_id_seq`       | USAGE                  |
| `event_revision`      | SELECT, UPDATE         |
| `race_settings`       | SELECT, INSERT, UPDATE |
| `simulation_settings` | SELECT, UPDATE         |
| `schema_migrations`   | SELECT                 |

The login has no superuser, database-creation, role-creation, replication, or row-security-bypass attributes. Provisioning refuses an existing privileged role, inherited role membership, or ownership of the application database, schema, or objects. Repeated provisioning is supported for the intended unprivileged login. Schema creation privileges inherited through `PUBLIC` are removed for the application schema.

This restricts ordinary runtime SQL; it is not a complete SQL sandbox. PostgreSQL still has standard PUBLIC capabilities such as temporary objects. The administrator retains ownership for migrations and recovery, and local development passwords are known. Native startup defaults to applying migrations for development; use `db:bootstrap`, the runtime login, and `MIGRATE_ON_START=false` to reproduce the Compose privilege separation outside Docker.

Ingestion values and query filters use bound SQL parameters. Only trusted migration filenames and validated bootstrap identifiers participate in administrative SQL construction; identifiers and passwords use PostgreSQL escaping. Successful ingestion is acknowledged after COMMIT. A failed or lost acknowledgment can be retried without rewriting existing evidence.

## Browser and export verification

Real Chromium tests exercise hostile stored markup in race names, ring/timer/loft identifiers, activity payloads, and related screens. Values remain text and do not execute. Locale storage accepts only supported locale values. Distinct percent/slash identifiers and dot-only identifiers retain their record identity through browser navigation and mutations.

CSV protection applies to the exported representation; it does not change event identifiers. Spreadsheet behavior differs, and saving/reopening or transforming a CSV can remove protections in some spreadsheet programs. The review checks generated bytes, not every Excel/LibreOffice version or locale. Treat the JSON event API as the canonical data representation.

## Reproduce the checks

```sh
npm ci
npm run audit:dependencies
npm audit signatures
npm run check
npm run build
```

`npm run test:security` runs HTTP, CSV, and PostgreSQL security regressions. PostgreSQL-specific cases require an administrator-capable `TEST_DATABASE_URL` because they create isolated schemas, test roles, and one temporary test database. Without that variable they are explicitly skipped. Test resources use random names and are cleaned up; the suite does not change a shared database owner.

```sh
docker compose --profile test run --rm tests
docker compose --profile e2e run --rm e2e
npm run verify:compose
```

The test profile uses separate administrative credentials for isolated test fixtures. Those credentials are not passed to the long-running application. See [VERIFICATION.md](VERIFICATION.md) for executed checks, exact totals, browser details, and remaining Docker/architecture verification.

## Dependency and image evidence

The initial npm audit reported zero known vulnerabilities across 304 resolved dependencies. Registry signature verification reported empty `invalid` and `missing` arrays. A CycloneDX inventory of production dependencies is retained as `security/runtime-sbom.cdx.json`. These checks describe known registry advisories and signatures at review time; neither proves that dependencies contain no defects.

Raw audit and image scanner outputs are retained in [security/](security/). Container package findings are separate from npm application findings. An upstream base-image scan does not establish the vulnerability count of a subsequently rebuilt application image. Final image rescanning and actual container execution are release checks that require suitable image-build tooling.

| Scanned upstream image, linux/amd64 | HIGH package findings | CRITICAL package findings |
| ----------------------------------- | --------------------: | ------------------------: |
| `node:24-bookworm-slim`             |                    46 |                         1 |
| `postgres:18-bookworm`              |                   127 |                         4 |

These are package/advisory findings, not counts of demonstrated application exploits. [IMAGE_REVIEW.md](security/IMAGE_REVIEW.md) records exact digests, distribution-specific advisory context, comparison images, and source-scan triage. The source now applies available same-distribution package upgrades during fresh image builds and removes unused npm/npx/yarn tooling from the runtime Node image. PostgreSQL's major version and distribution are retained for existing volume compatibility. No reduced count or clean final-image result is claimed before building and rescanning those derived images.

## Requirement preservation

| Requirement                                                                  | Security-review outcome                                                                                                     |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Exact `POST /events` and bare-array results endpoint                         | Preserved; independent HTTP protocol fixture passed.                                                                        |
| Late/out-of-order events, duplicates, reboot correction and ring replacement | Existing domain/oracle checks retained and rerun.                                                                           |
| Durable acknowledgment and restart persistence                               | Transactional acceptance retained; restricted runtime role can perform the complete write path.                             |
| App, database and continuous simulator from Compose                          | Topology retained, with a one-shot initialization gate added.                                                               |
| No cloud account or API keys                                                 | No runtime service or authentication dependency introduced.                                                                 |
| Linux amd64 and arm64                                                        | No architecture override introduced; actual arm64 execution is not established by the agent record.                         |
| Ukrainian/English interface                                                  | Preserved and exercised in browser workflows.                                                                               |
| English technical documentation; no code comments                            | Maintained and checked by the source-policy command.                                                                        |
| Owner control of repository publication                                      | Initial source-only instruction subsequently replaced by explicit authorization to publish on GitHub under `@karynadolina`. |

## Primary references

- [OWASP CSRF prevention: Origin and Fetch Metadata checks](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP CSV injection and spreadsheet-specific limitations](https://owasp.org/www-community/attacks/CSV_Injection)
- [Fastify server options and JSON poisoning controls](https://fastify.dev/docs/latest/Reference/Server/)
- [node-postgres query parameters](https://node-postgres.com/features/queries)
- [node-postgres client timeouts](https://node-postgres.com/apis/client)
- [PostgreSQL 18 GRANT and ownership semantics](https://www.postgresql.org/docs/18/sql-grant.html)
- [Docker Compose service configuration](https://docs.docker.com/reference/compose-file/services/)
