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
- Versions: finishing task 0.N is 0.N.0; small or design changes are 0.N.x patches and never change the plan. Log both in `CHANGELOG.md`, newest first, and set the root `package.json` version to the new entry (the site shows it).
