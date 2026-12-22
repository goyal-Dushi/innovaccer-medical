# innovaccer-medical

Multi-tenant Express + TypeScript + PostgreSQL backend for hospital member and claims data.

## Run

- `npm run dev` — watch mode
- `npm test` — backend tests
- `npm run build` — typecheck and minified `dist/` build
- `npm start` — run the built server

Boot order: connect to Postgres, run migrations, then serve APIs.

## Layout

- `src/routes/v1` — HTTP routes
- `src/controllers` — request handlers
- `src/services` — import, claims, outreach
- `src/models` — Postgres access
- `src/normalizers` — inbound JSON shaping
- `src/db/migrations` — schema
- `public/` — member claims grid

## Rules

- Default tenant is `HOSPITAL_A`. Default `CLAIM_LINKING_MODE` is `manual`.
- `CLAIM_SYNC_THRESHOLD` and `MEMBER_SYNC_THRESHOLD` default to `100`. Imports above the member threshold run in a worker; poll `GET /v1/members/jobs/:jobId`.
- Import mismatches create a new member version. `getMember` and claim linking use version `1`.
- `POST /v1/members/merge` writes the submitted fields onto version `1` and deletes later versions for that member.
- Gap status lives on `member_gap_evidence`. Open gaps for one member are queried by `tenant_id`, `member_key`, and `status = 'open'`.
- Unlinked claims stay in `claims` as drafts.
- Only the latest `closes_gap` claim on a supported gap closes that gap.
- Audit only the claim that closed a member gap.
- Do not change the supplied `data-src` JSON structures.
