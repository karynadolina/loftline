# Container and source security review

Review date: **9 December 2026**. This is a recorded baseline and remediation review. The repository contains security improvements, but the final application and database images have not been built or scanned in this environment. A working Docker daemon was unavailable; Compose configuration validation does not establish successful container startup, volume permissions, persistence, or operation on either supported architecture. See [VERIFICATION.md](../VERIFICATION.md) for the overall execution record.

## Scope and evidence

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Her [owner verification statement](../OWNER_REVIEW.md) complements this retained scanner record. The image findings and environment limits below remain those of the agent-executed baseline; manual review is not represented as a new image scan.

The image scans used the official [Trivy 0.77.0 release](https://github.com/aquasecurity/trivy/releases/tag/v0.77.0), verified against its published release checksum. The Linux x86-64 release archive SHA-256 is `c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6`; the extracted scanner binary SHA-256 is `ced1c210b96d6c27142c6d08b2abcd5a818cc3248c9d98deb23e8f93ed39ac37`.

The vulnerability database was updated at **2026-12-09 13:20:02 UTC** and downloaded at **14:51:00 UTC**. Images were fetched directly from their registry with `--image-src remote --platform linux/amd64 --scanners vuln`. Telemetry and version checks were disabled. This scan did not execute the images, inspect ARM64 layers, or demonstrate exploitability. Mutable tags can change after this review.

Raw scanner output is preserved without suppressions or formatting changes:

| Evidence                                                           | Purpose                                                              |
| ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| [node-bookworm-base.json](node-bookworm-base.json)                 | Selected Node base image                                             |
| [postgres-bookworm-base.json](postgres-bookworm-base.json)         | Selected PostgreSQL base image                                       |
| [node-trixie-comparison.json](node-trixie-comparison.json)         | Alternative Node distribution comparison                             |
| [postgres-trixie-comparison.json](postgres-trixie-comparison.json) | Alternative PostgreSQL distribution comparison                       |
| [source-scan.json](source-scan.json)                               | Filesystem secret and Dockerfile configuration scan                  |
| [dockerfile-scan-initial.json](dockerfile-scan-initial.json)       | Earlier Dockerfile scan, before the PostgreSQL wrapper was added     |
| [scan-summary.json](scan-summary.json)                             | Counts, scanner metadata, image identities, and raw report checksums |

Project dependency auditing is a separate check: the completed `npm audit` reported zero vulnerabilities in the project dependency tree. That result does not cover operating system packages, the base image's bundled npm installation, or PostgreSQL's `gosu` helper.

## Base image findings

Counts below are **package-vulnerability findings**, not unique vulnerabilities or independently exploitable paths. The same advisory can appear against several binary packages. “Fix available” counts findings with a scanner-reported fixed version; availability does not prove that an image has been patched.

| Base image              | Critical | High | Medium | Low | Unknown | Distinct advisory IDs | High + critical with a reported fix |
| ----------------------- | -------: | ---: | -----: | --: | ------: | --------------------: | ----------------------------------: |
| `node:24-bookworm-slim` |        1 |   46 |    121 |  99 |      16 |                   155 |                                  38 |
| `postgres:18-bookworm`  |        4 |  127 |    266 | 215 |      32 |                   276 |                                  46 |
| `node:24-trixie-slim`   |        0 |   75 |     82 |  82 |      17 |                   140 |                                  29 |
| `postgres:18-trixie`    |        2 |  102 |    167 | 176 |      32 |                   232 |                                  38 |

Trivy reported the following repository digests while selecting `linux/amd64` for scanning. These are the report's `RepoDigests` values, not a claim that each value is an architecture-specific manifest digest. The report also preserves each selected image ID.

| Tag                     | Reported repository digest                                                         |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `node:24-bookworm-slim` | `node@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f`     |
| `postgres:18-bookworm`  | `postgres@sha256:e742a2668255221388004f3a42b6150a2103f5054ab3a4a93ae9e4f01e551c35` |
| `node:24-trixie-slim`   | `node@sha256:83079001d4ca6bf276035aa1c7b819b9542fc87a858a4fdc52ccc014bbf92143`     |
| `postgres:18-trixie`    | `postgres@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328` |

Bookworm is retained. Trixie changes the finding mix but still contains critical findings in the PostgreSQL image. Changing the database image's distribution also changes libraries used by the existing database. PostgreSQL documents that [collations depend on operating system or ICU libraries](https://www.postgresql.org/docs/18/collation.html). Such a switch warrants a separate persistence and collation review, which has not been performed here.

## Critical finding triage

The raw findings remain visible. The following assessment distinguishes vendor status, application exposure, and remediation limits.

| Advisory and component                                                    | Evidence and disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **CVE-2023-45853**, Bookworm `zlib1g`, both selected bases                | Trivy reports critical with no fixed version. The [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2023-45853) states that the affected MiniZip contribution is not built into the relevant Bookworm binary packages. This supports treating this specific source-package match as inapplicable to the installed `zlib1g` binary, while retaining the original finding. It says nothing about other zlib advisories.                                                                                                                         |
| **CVE-2025-7458**, `libsqlite3-0` in PostgreSQL                           | Installed version `3.40.1-2+deb12u2`; no Bookworm fix reported. The [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2025-7458) describes crafted SQLite statements and records a minor issue with no dedicated security update. Loftline uses PostgreSQL and does not expose a SQLite query interface. Reachability through the packaged image has not been proven or exhaustively excluded; this remains a residual component finding.                                                                                                     |
| **CVE-2026-6653**, `libxml2` in PostgreSQL                                | Installed version `2.9.14+dfsg-1.3~deb12u6`; Bookworm fix deferred. The [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2026-6653) identifies malformed XML handling and also lists the scanned Trixie package as vulnerable. The application accepts JSON and uses parameterized SQL; no application XML parsing path was identified. This is an exposure assessment, not proof that all database XML functionality is unreachable.                                                                                                        |
| **CVE-2025-68121**, Go standard library embedded in `/usr/local/bin/gosu` | The scanned helper was built with Go `1.24.6`. The [official Go advisory](https://pkg.go.dev/vuln/GO-2026-4337) concerns TLS session resumption when certificate-authority configuration changes; fixed versions include `1.24.13`, `1.25.7`, and `1.26.0-rc.3`. The startup helper is not Loftline's HTTP server, but binary call-path reachability was not verified. Updating Debian packages does **not** rebuild this embedded Go runtime. A refreshed or independently rebuilt upstream helper and a new scan are needed to remove the version finding. |

The `gosu` target also accounts for 25 high, 31 medium, 3 low, and 6 unknown findings in the PostgreSQL base report. Their presence is not evidence that every listed Go vulnerability is reachable through this helper. No blanket suppression or clean-image claim is made.

## Changes made in this repository

The runtime stage in [Dockerfile](../../Dockerfile) and the database wrapper in [Dockerfile.postgres](../../Dockerfile.postgres) run a fresh package index update and same-distribution package upgrade during image construction. This targets available Debian fixes without changing the PostgreSQL major version or distribution. Among the high findings with reported Bookworm fixes are:

| Advisory        | Package family                       | Reported fixed version    |
| --------------- | ------------------------------------ | ------------------------- |
| CVE-2026-53613  | `util-linux` and its binary packages | `2.38.1-5+deb12u4`        |
| CVE-2026-136270 | `glibc`, including `libc6`           | `2.36-9+deb12u15`         |
| CVE-2025-6020   | PAM                                  | `1.5.2-6+deb12u3`         |
| CVE-2026-124851 | `zstd`                               | `1.5.4+dfsg2-5+deb12u1`   |
| CVE-2026-85091  | `zlib1g`                             | `1:1.2.13.dfsg-1+deb12u1` |

The selected Node base has 16 high operating system findings with reported fixes; PostgreSQL has 20. A build must actually obtain the fixed packages before those findings can be considered resolved.

The production Node install uses `npm ci --omit=dev --ignore-scripts`. Inspection of the lockfile found install hooks only in development dependencies. A clean native production install with scripts disabled completed, and imports of Fastify, its production plugins, PostgreSQL, React, and React DOM succeeded. The build stage retains installation scripts needed by the build toolchain. The runtime stage removes bundled npm, npx, and Yarn after dependency installation; the base scan found 22 high and 6 medium findings in bundled `tar`, `glob`, and `minimatch` components. These are separate from the project dependency tree. Removal is configured, but its final-image effect still needs a post-build scan.

[compose.yaml](../../compose.yaml) configures the following runtime boundaries:

- `app`, `simulator`, and the one-shot `migrate` service use the runtime image's non-root `node` user, a read-only root filesystem, all Linux capabilities dropped, `no-new-privileges`, and a limit of 128 processes. A 64 MiB `/tmp` mount is writable with `noexec`, `nosuid`, and `nodev`; only the simulator receives its separate writable state volume.
- Only the application's HTTP port is published, on `127.0.0.1`. The database has no host port. The database network and simulator network are separate and internal, so the simulator has no direct database network membership. The application joins both and a normal frontend network; it still has outbound connectivity. This follows Docker's [explicit network membership and internal network semantics](https://docs.docker.com/reference/compose-file/networks/).
- A one-shot migration service uses the database administrator account to apply migrations and provision the restricted runtime account. The application waits for successful completion, receives the runtime account credentials, and starts with `MIGRATE_ON_START=false`. Administrator credentials are not in the application or simulator environment.
- Fixed database credentials are intentional local demonstration defaults. The API remains directly accessible to the local evaluator without authentication. This configuration is not an authorization boundary against other users or malicious software already running on the same host, and it is not a public deployment configuration.

The Compose file, including test and browser profiles, parsed successfully with standalone Docker Compose **5.6.0**. Assertions checked the loopback port, migration dependency, runtime database URL, security controls, internal networks, and custom database build. Actual enforcement remains a Docker runtime verification item.

## Source scan findings and intentional exceptions

The filesystem scan used Trivy's `misconfig,secret` scanners with Dockerfile checks, including `Dockerfile.postgres`. It excluded `node_modules`, `dist`, `web-dist`, `test-results`, `playwright-report`, and this evidence directory. No ignore file or secret allowlist was applied. It reported **zero detected secret findings** and **three Dockerfile configuration findings**. Detection is bounded by the scanner's rules and the scanned source snapshot; public local database defaults are still present by design.

| Finding                                     | Location              | Assessment                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DS-0026`, low: missing image `HEALTHCHECK` | `Dockerfile`          | Compose supplies the application's HTTP health check. The same runtime image also runs the simulator and terminating migration job, for which an image-wide HTTP check would be inappropriate.                                                                                                                                                                                                                                                                |
| `DS-0002`, high: default root image user    | `Dockerfile.postgres` | The wrapper retains the [official PostgreSQL entrypoint](https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh), which prepares directory ownership and then invokes the server under the `postgres` user through `gosu`. This preserves standard fresh-volume initialization and existing-volume handling. The container retains that privileged initialization phase; it has not been converted to an always-non-root database image. |
| `DS-0026`, low: missing image `HEALTHCHECK` | `Dockerfile.postgres` | Compose defines the database `pg_isready` health check and gates migration on it.                                                                                                                                                                                                                                                                                                                                                                             |

The build, test, and browser-test stages retain root access for package/tool installation and optional test execution. They are distinct from the non-root production application stage. Their existence is documented; the scan result should not be read as a guarantee that every stage runs without root. Trivy's selected configuration scanner checks Dockerfiles, so Compose-specific controls were reviewed and validated separately.

## Remaining verification and reproducible follow-up

Run the following from the project root on a machine with a working Docker engine, Docker Compose, and Trivy. Network access is needed to obtain images, package updates, and the current vulnerability database. The scan uses the locally built images, so the recorded platform will be the platform actually built; repeat on ARM64 when validating that architecture.

```sh
docker compose build --pull --no-cache db migrate app simulator
trivy image --disable-telemetry --skip-version-check --image-src docker --scanners vuln,secret --format json --output docs/security/app-built-scan.json loftline-app:local
trivy image --disable-telemetry --skip-version-check --image-src docker --scanners vuln,secret --format json --output docs/security/postgres-built-scan.json loftline-postgres:local
docker compose up -d --wait
docker compose --profile test run --rm tests
docker compose --profile e2e run --rm e2e
```

For a new source snapshot, the filesystem scan is reproducible with:

```sh
trivy filesystem --disable-telemetry --skip-version-check --scanners misconfig,secret --misconfig-scanners dockerfile --file-patterns 'dockerfile:Dockerfile.*' --skip-dirs node_modules,dist,web-dist,test-results,playwright-report,docs/security --ignorefile '' --format json --output docs/security/source-scan.json .
```

The separate `npm run verify:compose` workflow exercises a clean copied project and `down`/`up` persistence; it requires host Node.js 24 and Docker. Record the final image digests, platform, scanner/database dates, unresolved findings, and observed startup/persistence results before changing this review's verification status. Neither the baseline scans nor the source hardening establish a vulnerability-free or publicly deployable system.
