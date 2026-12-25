# innovaccer-medical

Multi-tenant Express + TypeScript + PostgreSQL backend for hospital member and claims data.

## Run

- `npm run dev` — watch mode
- `npm test` — backend tests
- `npm run build` — typecheck and minified `dist/` build
- `npm start` — run the built server

Boot order: connect to Postgres, run migrations, then serve APIs.

## Database

[`src/database.ts`](src/database.ts) loads `.env` unless `NODE_TEST_CONTEXT` is set. Tests skip `.env` so they stay on local Postgres.

- Development (`NODE_ENV=development`) and tests use local Postgres on port `5432` via `PGHOST`, `PGUSER`, `PGPASSWORD`, and `PGDATABASE` (defaults: `localhost` / `postgres`).
- Any other `NODE_ENV` requires `DATABASE_URL`. Neon URLs (`*.neon.tech` or `sslmode=require`) enable SSL.
- Outside development, migrations use `migrationPool` on `DATABASE_URL_UNPOOLED` when that URL differs from `DATABASE_URL`. Models and workers keep using `pool`.

## Layout

- `src/routes/v1` — HTTP routes
- `src/controllers` — request handlers
- `src/services` — import, claims, outreach
- `src/models` — Postgres access
- `src/normalizers` — inbound JSON shaping
- `src/db/migrations` — schema
- `src/queue/amqp.ts` — AMQP connect, publish, consume, ack
- `public/` — member claims grid

## Rules

- Default tenant is `HOSPITAL_A`. Default `CLAIM_LINKING_MODE` is `manual`.
- Keep `npm test` on local Postgres. Do not point the suite at Neon.
- `CLAIM_SYNC_THRESHOLD` and `MEMBER_SYNC_THRESHOLD` default to `100`. Imports above the member threshold run in a worker; poll `GET /v1/members/jobs/:jobId`.
- Import mismatches create a new member version. `getMember` and claim linking use version `1`.
- `POST /v1/members/merge` writes the submitted fields onto version `1` and deletes later versions for that member.
- Gap status lives on `member_gap_evidence`. Open gaps for one member are queried by `tenant_id`, `member_key`, and `status = 'open'`.
- Unlinked claims stay in `claims` as drafts.
- Only the latest `closes_gap` claim on a supported gap closes that gap.
- Audit only the claim that closed a member gap.
- Third-party sync stores fetched JSON in S3 under `{tenant}/{members|claims}/{chunk}/{fetch_id}.json` and enqueues the object key. After a successful import, delete the S3 object and ack the queue message.
- Ingest consumer posts use `BASE_URL` when set. Development uses `http://localhost:<PORT>`. Any other `NODE_ENV` uses `https://innovaccer-medical.onrender.com`.
- Keep `npm test` on local RabbitMQ at `localhost:5672` with queue `inno-queue-test`. Do not point tests at CloudAMQP.
- Do not change the supplied `data-src` JSON structures.
