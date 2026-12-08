# Design: Questline Cartographic

The look of the web app since 2.1.1: a field journal and tactical map. The tokens live in `apps/web/app/globals.css`; build new pages from them and from the parts listed here.

## Colour

Two themes share the same variable names. **Moss** is the default; **parchment** is the light one.

| Variable                | Moss      | Parchment | Use                                     |
| ----------------------- | --------- | --------- | --------------------------------------- |
| `--bg`                  | `#101410` | `#f4f1e6` | Workspace                               |
| `--rail`                | `#0b0f0b` | `#eae6d6` | Side rails and bottom bar               |
| `--panel`               | `#191d18` | `#fbf9f1` | Fields, drawer, stat blocks             |
| `--ink`                 | `#e0e4db` | `#1d211b` | Text                                    |
| `--green`               | `#acd37a` | `#47681b` | Primary actions, progress, current page |
| `--amber`               | `#feb956` | `#7f5200` | Compass, kickers, what comes next       |
| `--terra` `--terra-ink` | `#ef7d5c` | `#b4492c` | Proposals, alerts                       |

Never write a colour in a component. Add a variable to both themes.

## Type

- **Crimson Pro** (`--display`): page titles and section heads, the last word in italic.
- **PT Sans** (`--font`): everything you read or press.
- **Spline Sans Mono** (`--mono`): numbers, times, counters, kickers.

## Shape

- Group with space and hairlines (`--line`), not with boxed cards.
- Corners are 2 to 4 px. Round only avatars and status dots.
- Cut corners (`--cut`, `--cut-corner`) mark the primary button, stat blocks and the active row.
- Hover and focus change in 100 ms; panels enter in 200 ms. Nothing loops. Reduced motion is respected.

## Parts

| Part              | What it is                                                             |
| ----------------- | ---------------------------------------------------------------------- |
| `Shell`           | Left rail, workspace, live rail. Under 900 px: top bar and bottom bar  |
| `PageHead`        | Mono kicker, serif title, one action                                   |
| `.tabs`           | Underline tabs for filters, modules and phases                         |
| `.section-head`   | Serif heading over a hairline, with a link or a count                  |
| `.rows`           | Mono column, name, tag: next quests, planner blocks, ledger-like lists |
| `.stats`, `.stat` | Chamfered figure blocks                                                |
| `.lines`          | Mark, name and figures: checklist lines and trophies                   |
| `.proposals`      | Anything waiting for your decision, with a terracotta rule             |
| `.meter`, `.tag`  | Progress bar; uppercase metadata                                       |
| `Mark`            | Square state marks, the same for quests, camos and the roadmap         |
| `PreviewNote`     | Required on any screen that shows made-up data                         |

## Words

- Direct and calm, no exclamation marks. Sentence case; uppercase only for short tags.
- On screen: **quest** (a task), **proposal** (an AI suggestion waiting for you), **block** (a half-hour of the planner), **ledger** (AI run history), **module** (a game or project). The code and database keep `task`.
- Buttons start with a verb and name the thing: "Add 2 quests", "Re-pack day".
- Times are 24-hour `HH:MM`.
