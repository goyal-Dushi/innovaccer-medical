---
name: Neon Postgres setup
overview: Provision the existing Neon project, pull Postgres env vars, and point the long-running Express app at Neon through DATABASE_URL while keeping most code changes in src/database.ts.
todos:
  - id: neon-cli
    content: Install Neon CLI, handle login if needed, run neon init and neon deploy for the given org/project/branch
    status: completed
  - id: wire-db
    content: Point src/database.ts at DATABASE_URL with Neon SSL, keep local PG fallback, ignore .env.local
    status: completed
  - id: prove-neon
    content: Run npm run build, start the app, and prove health, tenant config, and member import against Neon
    status: completed
isProject: false
---

# Neon Postgres integration

## Goal

Connect this Express app to the existing Neon project `wandering-rain-38614290` on branch `production`, then prove the database works after `npm run build` and a live start.

## Provision Neon

1. Install the CLI with `npm i -g neon@latest`. If that fails, use `npx neon@latest` wherever the plan says `neon`.
2. If a Neon command opens a browser sign-in, stop and ask you to finish it there. If login times out or fails, ask you to run `neon login`, then retry.
3. In the project root run:

```bash
neon init -y --org-id org-ancient-silence-63850455 --project-id wandering-rain-38614290 --branch production --services postgres
neon deploy
```

`neon deploy` provisions Postgres from `neon.ts` and writes env vars into `.env` because [`.env`](.env) already exists. Keep secrets out of git; [`.gitignore`](.gitignore) already ignores `.env`. Also ignore `.env.local`.

After init, read any Neon agent skills installed by the CLI and follow their driver guidance.

## Wire the database

This app is a long-running Node/Express server, not an edge function, so keep the existing `pg` pool. Neon’s serverless driver is not the right fit here.

Update [`src/database.ts`](src/database.ts):

- Load `.env` and `.env.local` if those files exist, without adding a new dependency unless Neon skills require one.
- Prefer `DATABASE_URL` when present.
- Keep the current `PGHOST` / `PGPORT` / `PGUSER` / `PGPASSWORD` / `PGDATABASE` fallback for local Docker.
- Enable SSL when the URL or host is Neon (`sslmode=require` or `*.neon.tech`).

[`src/db/migrate.ts`](src/db/migrate.ts), models, and workers already use the shared `pool`, so they pick up Neon automatically.

Do not point `npm test` at Neon: [`tests/helpers.ts`](tests/helpers.ts) truncates tables. Leave tests on local Postgres.

## Prove it works

1. `npm run build` must pass.
2. Start the built or watch server with the Neon env loaded.
3. End-to-end checks:
   - boot logs `Successfully connected to Postgres` and `Database migrations applied`
   - `GET /health` returns ok
   - `GET /v1/tenant/config` reads/writes Neon through `ensureTenantConfig`
   - `POST /v1/bulk/members/import` with [`data-src/members_page.json`](data-src/members_page.json), then `GET /v1/members?page=1`
4. Report changed files, the command output from those checks, and any login, deploy, SSL, or connection failure.

If port 3000 is already taken, start on another `PORT` for the proof run.
