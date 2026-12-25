# innovaccer-medical

Multi-tenant Express, TypeScript, and PostgreSQL backend for hospital member and claims data.

## Incremental build

1. **Tenant backend.** MVC `/v1` APIs, migrations, snapshot-safe member import, draft claims, auto/manual linking, outreach, and a member grid.
2. **Versions and evidence.** Import mismatches create member versions. Gap status moved to `member_gap_evidence`. Unlinked claims stay in `claims`. Merge writes version `1`.
3. **Tests.** Route suites for members, claims, and tenant config. Tenant totals come from import and ingest.
4. **Third-party sync.** `POST /v1/sync/members/:page` and `POST /v1/sync/claims` fetch provider JSON, store it in S3, and enqueue the object key. A consumer loads the full object by key, posts it into the existing import and recent-claims routes, then deletes the S3 object and acks the queue.
5. **Neon Postgres.** App traffic uses `DATABASE_URL`. Migrations use `DATABASE_URL_UNPOOLED` when present. Local `PG*` settings remain the fallback.

## Run

Set `DATABASE_URL` for Neon, or run local Postgres on `localhost:5432` with user, password, and database `postgres`. Keep `npm test` on local Postgres; the suite truncates tables. Third-party sync needs `S3_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` (default `ap-south-1`), `STREAM_AMQP_URL`, and `STREAM_AMQP_QUEUE`. After a successful import the consumer deletes the S3 object and acks the queue message. Tests use Docker RabbitMQ on `localhost:5672` with queue `inno-queue-test` and an in-memory S3 fake.

```bash
npm install
npm run dev
npm test
npm run build
npm start
```

Boot connects to Postgres, runs migrations, then serves APIs. Grid: `http://localhost:3000`.

Optional env: `CLAIM_LINKING_MODE` (`manual` default), `CLAIM_SYNC_THRESHOLD`, `MEMBER_SYNC_THRESHOLD`, `SYNTHETIC_ADMIN_TESTING`, `AWS_REGION`, `BASE_URL`. In development the ingest consumer posts to `http://localhost:<PORT>`. Any other `NODE_ENV` uses `https://innovaccer-medical.onrender.com` unless `BASE_URL` is set.

## API

Base URL: `http://localhost:3000`. Business routes live under `/v1`. Tenant comes from `X-Tenant-Id`, body/query `tenant_id`, else `HOSPITAL_A`. JSON body limit is 10 MB.

`GET /health` — no payload. Response: `{ "status": "ok" }`.

### Members

- `POST /v1/bulk/members/import` — payload: `{ snapshot_date, data: [...] }` or `{ data: [...] }`. `<=100` rows: `200` `{ message, imported, errors, gaps, versions }`. `>100`: `202` `{ message, job_id }`.
- `GET /v1/members/jobs/:jobId` — no payload. Response: `{ message, data }` with job `status`, `total`, `processed`, `result`.
- `GET /v1/members?page=1&records=10|20|50` — no payload. Default `records` is `10`. Response: `{ message, page, records, total, data }` with version-1 members and claims.
- `GET /v1/members/pending` — no payload. Response: `{ message, data }`.
- `POST /v1/members/merge` — payload: member fields plus `member_key`. Response: `{ message, member_key, version: 1 }`.
- `POST /v1/sync/members/:page` — payload: `{ url, token, page?, headers? }`. `page` comes from the body and defaults to `1`. Fetches that provider page, stores the JSON in S3, and enqueues the object key. Response: `202` `{ message, page, kind, chunk_index, fetch_id, key }`.
- `GET /v1/outreach?gap=CBP|COL-E&tenant_id=&page=1&records=50` — no payload. `tenant_id` is required unless `SYNTHETIC_ADMIN_TESTING=true`. Response: `{ message, gap, page, records, total, data }`.

### Claims

- `POST /v1/claims/recent` — payload: `{ data: [...] }` and optional `source_id`. `<=100`: `200` `{ message, processed, errors, data }`. `>100`: `202` `{ message, job_id }`.
- `GET /v1/claims/jobs/:jobId` — no payload. Response: `{ data }` job status.
- `GET /v1/claims` — no payload. Response: `{ message, data }`.
- `GET /v1/claims/drafts?page=1&records=10|20|50` — no payload. Default `records` is `50`. Response: `{ message, page, records, total, data }`.
- `POST /v1/claims/confirm-mappings` — payload: `{ tenant_id, mappings: [{ claim_id, golden_member_id }] }`. Response: `{ message, results }`.
- `POST /v1/sync/claims` — payload: `{ url, token, page?, headers? }`. `page` comes from the body and defaults to `1`. Fetches the provider, stores the JSON in S3, and enqueues the object key. Response: `202` `{ message, kind, chunk_index, fetch_id, key }`.

### Tenant

- `GET /v1/tenant/config` — no payload. Response: `{ message, tenant_id, config }` with `gaps`, `sources`, `total_members`, `draft_claims`.

## Architecture

Current scale work: imports or claim batches above the sync threshold (`100` by default) return `202` and a `job_id`. A worker thread records progress in `member_jobs` or `claim_jobs`, and the caller polls the job route. Member and draft lists page at 10/20/50 and read totals from `tenant_config`. Tenant-scoped indexes cover member lookup, pending status, drafts, and open-gap counts.

That offload keeps HTTP requests short for hundreds of rows. Five million records per tenant still need a durable queue and backpressure. Today each large request starts a worker immediately, holds the JSON body in process memory, and has no cap on concurrent jobs. A 5M payload cannot travel through the 10 MB JSON limit. Import and claim ingest still run one row at a time, with several queries per member. `incrementTotalMembers` and `adjustDraftClaims` serialize on one `tenant_config` row.

Chosen store: Neon Postgres through `DATABASE_URL`, with local `pg` fallback. Neon gives managed storage, SSL, pooling, and compute autoscaling. It gives up host access, the Postgres superuser, tablespaces, and instance-level parameter tuning. Compute size sets RAM and connection limits. Idle computes can suspend and add cold-start latency on the next query. Free-plan storage is 1 GB, which 5M member rows would exceed.

Open gaps at 5M users: unbounded `GET /v1/members/pending` and `GET /v1/claims`, `OFFSET` pagination, default `pg` pool with no `max`, and a single Node process. Fixture tests cover 112 members.

Future todo: persist job payloads in a queue with retries and a concurrency limit; return `429` when the queue is full; ingest streamed batches with bulk SQL; switch lists to keyset pagination; partition tables by `tenant_id`; cap the app pool; size Neon compute and keep production compute awake; load-test at 5M rows per tenant.

## Assumptions

- Default tenant is `HOSPITAL_A`. Outreach requires `tenant_id` unless admin testing is on.
- `member_key` is the golden id for this synthetic set. Auto-link needs a trusted source.
- Only a strictly later `closes_gap` claim on `CBP` or `COL-E` closes a gap.
- `data-src` JSON shapes stay unchanged.

## Data issues

- Sample claims omit `source_id`, so they store as untrusted `anonymous` and stay drafts until mapped.
- `outreach_opt_out` arrives as `Y`/`N`/`no`/`0` or blank. Blank becomes `null` and is excluded from outreach.
- Blank `preferred_language` must not erase a stored value.
- `members_page.json` can include `next_page` even when `total_pages` is `1`.
- Offset timestamps must convert to UTC before date storage.
- Tests use the 14-member `members_page.json` fixture.
