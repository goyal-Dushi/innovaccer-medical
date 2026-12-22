---
name: Split backend tests
overview: Split `tests/backend.test.ts` into three route-focused test files, with shared DB/server helpers, and put database connection checks in the tenant config suite.
todos:
  - id: shared-helpers
    content: Extract shared test helpers and update npm test to run the split files serially
    status: completed
  - id: member-tests
    content: Move member, merge, job, listing, gap, and outreach cases into tests/member.routes.test.ts
    status: in_progress
  - id: claim-tests
    content: Move claim ingest, mapping, closure, and audit cases into tests/claim.routes.test.ts
    status: pending
  - id: tenant-tests
    content: Add tenant config tests plus database connection and migration checks
    status: pending
  - id: remove-old-suite
    content: Delete tests/backend.test.ts and rerun npm test
    status: pending
isProject: false
---

# Split backend tests by route

## Goal

Replace the single suite in [`tests/backend.test.ts`](tests/backend.test.ts) with three files that match the v1 route groups:

- [`tests/member.routes.test.ts`](tests/member.routes.test.ts)
- [`tests/claim.routes.test.ts`](tests/claim.routes.test.ts)
- [`tests/tenant.routes.test.ts`](tests/tenant.routes.test.ts)

Keep the existing assertions. Do not change API behavior.

## Shared setup

Add [`tests/helpers.ts`](tests/helpers.ts) with the current shared pieces from [`tests/backend.test.ts`](tests/backend.test.ts):

- fixture loaders for `members_page_1.json`, `members_page_2.json`, `recent_claims.json`
- `resetDb`, `request`, `importFixtures`
- `startTestServer` / `stopTestServer` wrapping the current `before`/`after` flow: `connectDatabase`, `runMigrations`, `createApp().listen(0)`, then close the server and `pool.end()`

Each test file will call that setup in its own `before` / `beforeEach` / `after`, and reset config flags the same way as today (`claimLinkingMode = 'manual'`, thresholds `100`).

Update [`package.json`](package.json) so `npm test` runs all three files serially:

```json
"test": "tsx --test --test-concurrency=1 tests/*.test.ts"
```

Serial runs are required because every file truncates the same Postgres database.

## Member routes

[`tests/member.routes.test.ts`](tests/member.routes.test.ts) covers [`src/routes/v1/memberRoutes.ts`](src/routes/v1/memberRoutes.ts) and member-facing outreach:

- invalid import rows do not block valid rows and omit PHI
- older snapshot does not reopen a closed gap and keeps `preferred_language`
- mismatched reimport creates version 2 without changing `total_members`
- identical reimport creates no new version
- merge writes version `1` and deletes later versions
- gap status is read from `member_gap_evidence`; open gaps for one member use `tenant_id`, `member_key`, `status = 'open'`
- large imports above `memberSyncThreshold` return `202` and `GET /v1/members/jobs/:jobId` completes
- `GET /v1/members` paginates, defaults invalid `records` to `10`, orders pending first, and includes complete members
- p95 `getMember` lookup stays under 200ms
- outreach tenant requirement, admin override, and stable pagination

The current mixed fixture-closure test will keep only the outreach totals/filters here. Gap-closure counts stay in the claim file.

## Claim routes

[`tests/claim.routes.test.ts`](tests/claim.routes.test.ts) covers [`src/routes/v1/claimRoutes.ts`](src/routes/v1/claimRoutes.ts):

- manual mode stores drafts and does not change gaps; draft total comes from tenant config
- auto mode with trusted `HOSPITAL_A` source applies qualifying closures
- confirm mapping succeeds once, then fails when `golden_member_id` is already set
- cross-tenant / bulk partial mapping failures
- fixture `closes_gap` claims close supported gaps; open CBP/COL-E counts match 84 / 64
- older and informational claims stay in `claims`; `claim_history` is absent
- only a strictly later `service_date` is applied; UTC date extraction stays in this file
- audit rows exist only for gap closures

Member import remains a fixture prerequisite in these tests.

## Tenant config and database

[`tests/tenant.routes.test.ts`](tests/tenant.routes.test.ts) covers [`src/routes/v1/tenantRoutes.ts`](src/routes/v1/tenantRoutes.ts) plus the current boot checks:

- `connectDatabase()` succeeds
- `pool.query('SELECT 1')` succeeds
- `runMigrations()` succeeds
- `GET /v1/tenant/config` returns `HOSPITAL_A` config, including `gaps`, `sources`, `total_members`, and `draft_claims`
- after member import and claim ingest, tenant config totals match `112` members and `8` drafts

## Cleanup

Delete [`tests/backend.test.ts`](tests/backend.test.ts) after the three files cover every current case. Run `npm test`.
