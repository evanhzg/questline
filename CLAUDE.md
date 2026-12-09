# Questline

Game progression tracker with an AI walkthrough. Full plan: `docs/PLAN.md` (read only the section you need).
Task list and status: `PROGRESS.md`.

## Rules

- One task from `PROGRESS.md` per session; use the model and effort listed there.
- Stop and ask the owner at decision points (names, scope, a choice between two designs). The owner is available.
- Never read game memory or inject into games (anti-cheat). Inputs: screens, files, official APIs only.
- Every table is scoped by account. The AI writes proposals only, through a validator.
- No secrets, IPs, SSH paths or emails in the repo.
- Stack: pnpm + Turborepo, Next.js 16, Prisma 7, PostgreSQL, Redis/BullMQ, Socket.IO.
- After a task, update `PROGRESS.md` (status, week % before and after).
- Roadmap: edit `docs/roadmap.json`, then run `pnpm roadmap` to regenerate `docs/ROADMAP.md` and the README block. `pnpm roadmap:check` must pass.
- Versions: the release version only goes up. Finishing task P.N is P.N.0 when that is above the newest entry in `CHANGELOG.md`. A task finished after a later one (say 2.5 after Phase 3 is at 3.2.0) takes the next minor above the newest (3.3.0), not its own id: say "Task 2.5, finished late" in its changelog entry and commit body, and set `"release": "3.3.0"` on its step in `docs/roadmap.json`. Small or design changes are patches of the newest version and never change the plan. Log every release in `CHANGELOG.md`, newest first, set the root `package.json` version to the new entry (the site shows it), and end the commit title with the version, for example `(3.3.0)`. `pnpm --filter @questline/web test` fails if the newest entry is not the highest, if `package.json` differs, or if a done step's release has no entry.
