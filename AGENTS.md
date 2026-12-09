# Agent instructions

## Goal and starting points

Maintain Loftline as a local pigeon racing application against the exact event protocol. Read the relevant implementation and package scripts before editing. Use this map for context:

- [README.md](README.md): startup, prerequisites, and reviewer commands.
- [BRIEF.md](docs/BRIEF.md) and [API.md](docs/API.md): required behavior and endpoint contracts.
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [ASSUMPTIONS.md](docs/ASSUMPTIONS.md): boundaries, calculation rules, and deliberate tradeoffs.
- [VERIFICATION.md](docs/VERIFICATION.md) and [CODE_REVIEW.md](docs/CODE_REVIEW.md): executed checks, corrected failures, and remaining verification gaps.
- [REVIEW_WORKFLOW.md](docs/REVIEW_WORKFLOW.md): evidence handling when changing review or organizer actions.

## Scope, stack, and language

Work only inside this project directory. The owner, Karyna Dolina (`@karynadolina`), has authorized Git initialization and publication of this project under her GitHub account. Use her verified author identity for the authorized publication, preserve real commit history, and keep pushes within the project repository. Deployment and contacting third parties remain outside this authorization. Exclude installed dependencies, build output, local state, private credentials, browser reports, and temporary verification artifacts from the repository.

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. Preserve that statement and its scope in [OWNER_REVIEW.md](docs/OWNER_REVIEW.md), separately from agent-executed checks. Future manual-review claims require the owner's confirmation of the changed implementation.

Use TypeScript, Node.js 24 and Fastify, PostgreSQL, and React with Vite. Keep the protocol and calculation engine independent of HTTP, persistence, React, and simulation.

Write documentation, technical identifiers, commit suggestions, logs, and test names in English. The interface must support Ukrainian and English. Do not add comments to source code, tests, SQL, CSS, HTML, Dockerfiles, or configuration files. Explain decisions in Markdown documentation instead.

## Product and protocol invariants

- Preserve accepted events. Canonically equivalent retries are idempotent; conflicting content under an existing identity is rejected. Never rewrite or delete facts to improve a result or clear attention.
- Acknowledge ingestion only after durable storage. Keep event insertion and revision advancement transactional, and retain coherent read snapshots. Metadata changes must not alter protocol facts.
- Derive results deterministically from known events. Use timer sequence order, reboot intervals, and applicable clock checks. Never infer missing calibration or an undocumented ring replacement.
- Count the first eligible arrival after release. Preserve unresolved uncertainty when the earliest arrival cannot be established. Retain exact timestamp arithmetic and compare speeds before rounding.
- Keep `GET /races/{race_id}/results` as an array of `{ring, speed_m_per_min}`, using entry-ring numbers, descending exact-speed order, and speeds rounded to two decimals. Keep device/evaluator `POST /events` independent of organizer preview tokens.
- Review actions add authentic evidence through preview and transactional revalidation. Closure does not freeze results or resolve missing evidence. Do not manufacture records, dismiss causes, or weaken validation to satisfy a test.

## Ownership and safe changes

- The primary agent owns shared contracts, server, persistence, infrastructure, integration, and final verification.
- The calculation agent owns `src/domain` and `tests/domain`.
- The interface agent owns `src/web` and `index.html`.
- The simulator agent owns `src/simulator` and its tests.

Follow the assigned task scope. Coordinate contract changes before editing shared files. Do not overwrite another agent's work. Preserve unrelated changes, keep patches focused, and document changed assumptions. Coordinate shared verification services with the primary agent.

## Verification and evidence

Choose checks for the behavior changed; avoid unrelated test campaigns.

| Change                               | Relevant commands                                                                         |
| ------------------------------------ | ----------------------------------------------------------------------------------------- |
| TypeScript or calculation behavior   | `npm run typecheck`; `npm test -- tests/domain` or the affected test path                 |
| Broad source changes                 | `npm run check`; `npm run build`                                                          |
| Database or HTTP security            | `npm run test:integration`; `npm run test:security`, with a dedicated `TEST_DATABASE_URL` |
| Browser workflows or public protocol | `npm run test:e2e`; `npm run verify:protocol`, using the documented running services      |
| Container delivery                   | `npm run verify:compose` when its documented prerequisites are available                  |
| Source-comment policy                | `npm run verify:source`                                                                   |

For documentation-only changes, check affected Markdown formatting and referenced paths, links, and commands; a full test run is unnecessary. Use Prettier on the affected files.

Test meaningful failure cases: reordered and duplicate delivery, late calibration, ring aliases, persistence, concurrent writes, and essential UI workflows. Record actual commands, environments, results, skips, and limitations in `docs/VERIFICATION.md`. Report database-dependent skips explicitly; unexecuted checks are not passes. Never fabricate evidence or claim unexecuted Docker, platform, persistence, or security checks. Configuration validation and image metadata do not establish successful runtime execution.
