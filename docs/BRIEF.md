# Source brief

Primary source: [Tech Lead — AI-driven development](https://tl-brief-a01fqoiw2rhoy8.pages.dev/), supplied through `https://surl.li/fecsul`.

This is a concise paraphrase for implementation review. The linked source defines the original exercise.

## Objective

A pigeon club needs season-long race results. All birds start together, but their home lofts are different distances away. Speed is distance divided by time to the first home arrival after release.

Electronic timers record every visit. Deliveries can be repeated, delayed, and reordered. Clock resets require later checks to recover the correct time. Reported replacement rings connect a bird's identities; a replacement may remain unreported.

## Required interface

Each `POST /events` request contains one event:

| Type            | Fields in addition to `type`                                         |
| --------------- | -------------------------------------------------------------------- |
| `race`          | `race_id`, `release_at`, `entries: [{ring, loft_id}]`, `distances_m` |
| `arrival`       | `timer_id`, `seq`, `race_id`, `ring`, `clock`                        |
| `power_on`      | `timer_id`, `seq`, `clock`                                           |
| `clock_check`   | `timer_id`, `seq`, `clock`, `true_time`                              |
| `ring_replaced` | `old_ring`, `new_ring`                                               |

`GET /races/{race_id}/results` returns arrived entries ordered by speed as `{ring, speed_m_per_min}` objects, using entry-ring numbers and speeds rounded to two decimals.

## Operational and review requirements

Compose must start the app, a separate database, and a continuously delivering simulator. Data must survive ordinary `down`/`up`. Operation must be local, free of cloud accounts or paid dependencies, and support amd64 and arm64.

The exercise requests AI-agent use, documented choices and assumptions, useful tests, and a reviewer-friendly repository. Its original constraints include a four-hour stop, unsquashed Git history, a clean-clone startup check, and submission alongside a CV. Review emphasizes failure-case correctness, reasoning, agent collaboration, and reproducibility.

Owner instructions that expand scope, the initial source-only handoff, and the subsequent authorization to publish under `karynadolina` are recorded in [AI_WORKFLOW.md](AI_WORKFLOW.md). Agent-executed verification is recorded in [VERIFICATION.md](VERIFICATION.md).

## Owner review of the implementation

Karyna Dolina (@karynadolina) confirmed that she personally completed a full manual review of this application. See [OWNER_REVIEW.md](OWNER_REVIEW.md) for her confirmation and publication authorization.
