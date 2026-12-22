---
name: Medical tenant backend
overview: Build the versioned MVC Express TypeScript backend with configurable claim linking, service-date gap evidence, snapshot-safe member merges, and a consent-aware outreach API, without changing source payload shapes.
todos:
  - id: schema-mvc
    content: Add migration runner, DATE claim fields, per-gap evidence, indexes, MVC folders, shared messages, tenant middleware, and /v1 routing
    status: completed
  - id: normalize-import
    content: Implement snapshot-aware member merge, blank-value preservation, tenant gap catalog, and idempotent bulk import
    status: completed
  - id: claims-gaps
    content: Apply only closes_gap claims using service_date evidence, retain older claims, and honor auto/manual linking
    status: completed
  - id: linking-apis
    content: Add GET /v1/claims/drafts and POST /v1/claims/confirm-mappings with tenant checks and row-level results
    status: completed
  - id: outreach-read-ui
    content: Add GET /v1/outreach, existing read APIs, and the Tailwind grid UI
    status: completed
  - id: tests-build-verify
    content: Add fixture, linking, snapshot, outreach, and PHI-safe tests; measure member-lookup p95; verify APIs and UI
    status: completed
isProject: false
---

# Multi-hospital member and claims backend

## Assumptions

- Hospitals POST JSON to this service. Sample files in [`data-src/members_page_1.json`](data-src/members_page_1.json), [`data-src/members_page_2.json`](data-src/members_page_2.json), and [`data-src/recent_claims.json`](data-src/recent_claims.json) are payload examples only. Do not change those source data structures.
- Keep implementation simple: Express + TypeScript + PostgreSQL, MVC, existing migrations, auto/manual claim linking, draft claims, and manual confirmation.
- If a non-outreach request does not send a tenant, use default tenant `HOSPITAL_A`. Code still accepts `X-Tenant-Id` or body/query `tenant_id`.
- `GET /v1/outreach` does not inherit that default. Missing `tenant_id` is rejected unless synthetic admin-testing mode is explicitly enabled.
- Keep unversioned `GET /health`. All business APIs live under `/v1`. Existing member and claim endpoints remain available.
- Postgres connection remains the existing pool in [`src/database.ts`](src/database.ts).
- Boot order is: connect to Postgres, run migrations, then accept API traffic. This applies in both development and production.
- Claim mapping updates the golden member row in `members` itself. Gap values live on `members.gaps`, and member `status` is recomputed from that JSONB after each applied mapping.
- `(tenant_id, member_key)` is the member key for the current synthetic dataset only. Auto-linking assumes a shared identifier namespace for a trusted source. Independent golden-member IDs and cross-source identity matching are deferred.
- The existing `members` table is the golden-member record for this dataset. `golden_member_id` stores that `member_key` text value; `tenant_id` stays on the claim.
- No authentication or reviewer identity is required for now. `POST /v1/claims/confirm-mappings` receives `tenant_id` and mappings in the payload. The backend verifies both claim and golden member belong to that tenant. `linked_by` is stored as `manual` or `auto`.

## Data model

```mermaid
flowchart LR
  boot[Connect Postgres] --> migrate[Run migrations]
  migrate --> apis[Accept /v1 APIs]
  apis --> importMembers["POST /v1/bulk/members/import"]
  importMembers --> snapshotMerge[Merge by snapshot_date]
  snapshotMerge --> membersTable[members golden records]
  apis --> ingestClaims["POST /v1/claims/recent"]
  ingestClaims --> ingestFn[Ingest claims]
  ingestFn --> modeCheck{CLAIM_LINKING_MODE}
  modeCheck -->|manual| drafts[Store draft claims]
  modeCheck -->|auto trusted source| verifyFn[Verify source to golden member]
  verifyFn --> applyFn[Apply service_date gap merge]
  apis --> confirmApi["POST /v1/claims/confirm-mappings"]
  confirmApi --> verifyFn
  drafts --> draftsApi["GET /v1/claims/drafts"]
  membersTable --> outreachApi["GET /v1/outreach"]
```

### `tenant_config`

- `tenant_id` PK
- `config` JSONB, shape `{ "gaps": ["CBP", "COL-E"], "sources": { "HOSPITAL_A": { "shared_member_namespace": true } } }`
- `created_at` / `updated_at` default `now()`
- A source may auto-link only when `shared_member_namespace` is true. Missing source config, including default `anonymous`, is untrusted.

### `members`

- Composite primary key / candidate key: `(tenant_id, member_key)` for the current synthetic dataset
- `name`, `first_name`, `last_name`
- `gender` (from `sex` / `gender`)
- `birth_year` as its own column
- `preferred_language` as its own column
- `contact_info` JSONB, e.g. `{ "phone": "(909) 555-0199" }`
- `last_contact_outcome`, `enrollment_status`
- `outreach_opt_out` boolean, nullable
- `last_contact_at` stored as UTC `timestamptz`
- `snapshot_date` DATE, the effective date of the latest authoritative member snapshot
- `gaps` JSONB, e.g. `{ "CBP": "open", "COL-E": null }`
- `status`: `pending` when any gap is `open`, otherwise `complete`
- Also persist useful sample fields `care_manager` and `risk_level`
- `created_at` / `updated_at` default `now()`

### `member_gap_evidence`

- Stores each gap's latest evidence date separately
- Primary key: `(tenant_id, member_key, gap_code)`
- `evidence_date` DATE
- `evidence_source`: `snapshot` or `claim`
- `claim_id` nullable
- Recency is compared independently for each member and gap
- The member gap outcome itself is still written on `members.gaps`

### `claims`

A member can have many claims from the same source, so `(tenant_id, member_key, source_id)` is not unique by itself.

- Surrogate unique `id` UUID used as `claim_id` in mapping APIs
- Composite unique key: `(tenant_id, member_key, source_id, code, service_date, received_date)`
- Composite index on `(tenant_id, member_key, source_id)` for fetching a member's claims for a tenant
- Preserve original `member_key` from the source payload
- `source_id` default `anonymous` when unknown
- `service_date` DATE
- `received_date` DATE
- `note`
- `status`: `draft` or `linked`
- `processing_status`: `unprocessed`, `applied`, `informational`, or `retained_history`
- `golden_member_id` text, nullable, same type as golden `members.member_key`
- `linked_at` timestamptz, nullable
- `linked_by` text, nullable
- `link_verified` boolean, default false
- `created_at` / `updated_at`

A linked claim is not automatically applied. Informational claims can be processed with `processing_status = informational` and no gap change. Older claims stay stored with `processing_status = retained_history`.

### `claim_history`

- Same identifying columns as claims, plus `archived_at`
- Optional archive of superseded claim rows; current claims remain queryable
- Indexed on `(tenant_id, member_key, source_id)`

### `claim_audit_events`

- Records gap-application and link events, including the evidence date used
- Unique idempotency key such as `(claim_id, event_type)` so reprocessing does not duplicate audit events
- Audit and error payloads must not contain PHI such as names, phone numbers, or addresses

### `claim_jobs`

- Tracks background claim batches: `id`, `tenant_id`, `status`, `total`, `processed`, `error`

### `schema_migrations`

- Records applied migration ids so startup can skip already-applied files

## Indexes

- `members (tenant_id, member_key)` primary key for tenant/member lookup
- `member_gap_evidence (tenant_id, member_key, gap_code)` primary key for per-member gap evidence
- `claims (tenant_id, status)` for draft listing
- `claims (tenant_id, member_key, source_id)` for member claim fetch
- `members (tenant_id, enrollment_status, outreach_opt_out, risk_level, member_key)` for outreach filtering and stable sort
- Optional GIN index on `members.gaps` if outreach gap filtering needs it

Target p95 member lookups under 200 ms, measured against the imported fixture rather than assumed.

## Migrations and boot

- Add [`src/db/migrations/`](src/db/migrations/) SQL files that create the required tables and indexes.
- Add a migration runner that applies pending files in order and records them in `schema_migrations`.
- [`src/index.ts`](src/index.ts) connects to Postgres, runs migrations, and only then starts listening.
- If migrations fail, the process exits and no business API is served.
- The same runner is used in development and production. Production start uses the compiled migration files copied into `dist/`.

## Shared messages

- Put every success and error string in [`src/constants/messages.ts`](src/constants/messages.ts) and export them from there.
- Controllers, services, workers, and migration/boot logs import those constants instead of inlining text.
- Example async claims response: `{ message: MESSAGES.CLAIMS_SYNC_SOON, job_id }`.
- Error reports identify rows by index, `claim_id`, or `member_key` only. Do not include patient names or other PHI.

## Configuration

- Add `CLAIM_LINKING_MODE` in [`src/config/`](src/config/).
- Supported values: `auto`, `manual`.
- Default to `manual` when the value is missing or invalid.
- Add `SYNTHETIC_ADMIN_TESTING`, default false. Cross-tenant `GET /v1/outreach` is allowed only when this flag is explicitly true.

## Normalization and gap rules

Member normalizer accepts alias keys such as `patient_id` / `memberId`, `sex` / `gender`, `phone` / `contact`, `openGaps` / `open_gaps`. Import payloads keep `snapshot_date` from the supplied page wrapper.

`outreach_opt_out` coercion:

- `Y`, `yes`, `TRUE`, `1` become `true`
- `N`, `no`, `0` become `false`
- empty string, missing, or otherwise unknown become `null`

### Member import gap catalog

Inside the method that writes normalized members to Postgres:

1. Query `tenant_config.config.gaps` for the tenant.
2. Keep an in-memory set of every gap code seen on the members being processed.
3. Upsert the members with snapshot-aware merge.
4. Compare the in-memory set with the fetched config gaps.
5. If unique new gap codes exist, update `tenant_config.config.gaps`.

Invalid member rows are reported and skipped; valid rows in the same request still import.

### Snapshot merge

- Use page `snapshot_date` as the member snapshot's effective date.
- Repeated imports of the same snapshot are idempotent.
- Missing or blank incoming values must not erase valid existing values.
- Preserve existing `preferred_language` when the incoming value is missing or blank.
- For each gap independently, compare `snapshot_date` with that gap's `member_gap_evidence.evidence_date`.
- Never let an older snapshot overwrite a newer claim closure.
- Apply snapshot gap updates only when the snapshot is authoritative: `snapshot_date` is newer than the stored gap evidence date, or there is no claim evidence yet.
- On an equal date, keep an existing claim closure and do not reopen the gap from the snapshot.
- Listed `open_gaps` become `"open"` only when the snapshot is authoritative for that gap.
- Other tenant-known gaps stay `null` unless already `closed` by newer claim evidence.
- Recompute member `status` from remaining open gaps.

Claim normalizer accepts `source` / `source_id`, `gap_code` / `code`, `patient_id` / `member_key`. Missing source becomes `anonymous`. Incoming payload field names stay unchanged.

### Date and timestamp handling

- Store `service_date` and `received_date` as PostgreSQL `DATE`.
- Store snapshot dates as `DATE`.
- Use `service_date`, not `received_date`, to decide whether a claim may update a care-gap status.
- If a source sends an actual timestamp with an offset, convert it to UTC first, then persist the UTC calendar date for `DATE` columns.
- Convert `last_contact_at` and other true timestamps to UTC `timestamptz` before storage.
- Date-only values such as `2026-12-11` are stored as that calendar date.
- Never compare raw local-time strings.

## Member identity limitations

- Retain `(tenant_id, member_key)` as the member key for the current synthetic dataset only.
- Document the shared identifier namespace assumption: within one tenant, a trusted source uses the same `member_key` values as the imported golden members.
- Never automatically link claims from untrusted sources.
- Keep untrusted claims as drafts.
- Preserve `CLAIM_LINKING_MODE=auto|manual`.
- Use `POST /v1/claims/confirm-mappings` for explicit mapping.
- Reject ambiguous or cross-tenant mappings.
- Defer independent golden-member IDs and cross-source identity matching to a future production improvement.

## Claim services

Split claim handling into reusable functions:

- `ingestClaims`: normalize and persist incoming claims with tenant, source, original `member_key`, and claim details
- `verifyClaimIdentity`: resolve whether a claim may link to a golden member
- `applyClaim`: run service-date merge and write processing/audit state

`POST /v1/claims/recent` always ingests first, then branches on `CLAIM_LINKING_MODE`. Invalid claim rows do not block valid rows.

### Manual mode, the default

- Store incoming claims with `status = draft`
- Preserve `tenant_id`, `source_id` when known, original `member_key`, and all claim details
- Do not automatically link claims
- Do not update member gaps
- Later member imports do not auto-link existing drafts

### Auto mode

- Link only when the claim source is configured with `shared_member_namespace = true`
- Treat the trusted source `member_key` as the golden `member_key` for that tenant
- Resolve the matching golden member; if none exists, leave the claim `draft`
- On a verified match, set `golden_member_id`, `linked_at`, `linked_by = auto`, `link_verified = true`, `status = linked`
- Then apply qualifying care-gap updates onto the `members` row

Untrusted sources in auto mode follow the same store-as-draft path as manual mode.

### Event-time merge

Used only after a claim is linked and verified. Mapping writes the result onto the golden member record in `members`:

- Compare the claim `service_date` with that member and gap's stored `member_gap_evidence.evidence_date`
- Recency is independent per member and gap; a later `CBP` claim must not change `COL-E`, and a later `FLU` claim must not block `CBP`
- Only `note = closes_gap` with a supported gap code may close that gap
- Supported gap codes are the tenant catalog codes, initially `CBP` and `COL-E`
- Informational claims must not modify gap status
- Do not infer gap reopening from other claim values
- If this claim is newer than current evidence and qualifies, set `members.gaps[code] = "closed"`, update that gap's evidence date, recompute `members.status`, and set `processing_status = applied`
- If this claim is older than current evidence, retain the claim, do not overwrite `members.gaps`, and set `processing_status = retained_history`
- Equal `service_date` behavior is deterministic:
  - replaying the same claim is idempotent and does not change gaps or duplicate audit events
  - if a claim closure is already stored for that date, keep the closure
  - if two different qualifying claims share the same `service_date`, the later `received_date` wins; if `received_date` also ties, the lexicographically smaller `claim_id` wins
- Preserve evidence for every applied change in `member_gap_evidence` and `claim_audit_events`
- Repeating apply is a no-op for audit and gap state

## API (`/v1`)

Existing endpoints stay in place:

- `POST /v1/bulk/members/import` — body may be the supplied page object `{ snapshot_date, data: [...] }` or `{ data: [...] }`; upsert members
- `POST /v1/claims/recent` — body `{ data: [...] }` plus optional `source_id`
  - `<= 100` claims: process in the request
  - `> 100` claims: enqueue a worker thread and return `202` with the shared sync-soon message and `job_id`
- `GET /v1/claims/jobs/:jobId` — background job status
- `GET /v1/members/sync?page={N}&records={10|20|50}` — paginated members from Postgres, including `gaps`, `status`, and related claims; invalid/missing `records` defaults to `50`
- `GET /v1/claims` — current claims for the tenant
- `GET /v1/members/pending` — members whose status is `pending`
- `GET /v1/tenant/config` — current tenant gap catalog and source-linking config
- `GET /v1/claims/drafts?page={N}&records={10|20|50}` — list `status = draft` claims for the request tenant, with the same pagination defaults as members sync
- `POST /v1/claims/confirm-mappings` — body includes `tenant_id` and `mappings: [{ claim_id, golden_member_id }]`
  - Validate every mapping independently
  - Reject a mapping when the claim or golden member is missing, belongs to another tenant, or is ambiguous
  - Link approved claims in a transaction per successful mapping, keeping row-level isolation
  - After a successful link, apply qualifying care-gap changes by updating the mapped row in `members`
  - Record `linked_by = manual` and `linked_at`
  - Return row-level successes and failures
  - Repeated approval of an already linked claim to the same golden member is idempotent success; a conflicting remap is a row-level failure

New read-only endpoint:

- `GET /v1/outreach?gap={CBP|COL-E}&tenant_id=&page=1&records=50`
  - `gap` is required and must be `CBP` or `COL-E`
  - If `tenant_id` is provided, filter by that tenant
  - If `tenant_id` is missing, allow cross-tenant results only when `SYNTHETIC_ADMIN_TESTING=true`
  - Otherwise reject requests without `tenant_id`
  - Include only members with the requested gap `open`
  - Include only `enrollment_status = "active"`
  - Include only `outreach_opt_out = false`
  - Exclude pending, deceased, opted-out, and unknown-consent members
  - Sort by risk: `Very High` > `High` > `Moderate` > `Low`
  - Use `member_key` as a stable secondary sort key, with `tenant_id` as a tie-breaker for cross-tenant results
  - Support pagination with that stable ordering
  - Return relevant member information, `preferred_language`, `care_manager`, `risk_level`, and open-gap status
  - Keep the endpoint strictly read-only
  - Bookmark/query URLs may use gap codes such as `CBP` and `COL-E`; do not put patient names or gap display names in URLs

Tenant resolution middleware: `X-Tenant-Id` header, else body/query `tenant_id`, else `HOSPITAL_A`, except `GET /v1/outreach`, which uses the outreach tenant rules above. Confirm-mappings uses payload `tenant_id` as the tenant to validate against.

No `/v1` route is registered for traffic until migrations have completed.

## MVC layout

Replace the single-file server with:

- [`src/index.ts`](src/index.ts): boot, DB connect, run migrations, then listen
- `src/app.ts`: Express app, JSON body parser, static UI, `/v1` router
- `src/config/`, including `CLAIM_LINKING_MODE` and `SYNTHETIC_ADMIN_TESTING`
- `src/db/migrations/`, `src/db/migrate.ts`, `src/middleware/tenant.ts`
- `src/constants/messages.ts`
- `src/routes/v1/`
- `src/controllers/`, `src/services/`, `src/models/`
- `src/services/claimIngestService.ts`, `src/services/claimIdentityService.ts`, `src/services/claimApplicationService.ts`
- `src/normalizers/memberNormalizer.ts`, `src/normalizers/claimNormalizer.ts`
- `src/workers/claims.worker.ts`
- `public/index.html`: Tailwind CDN grid of patient details plus associated claims and statuses
- `tests/` for claim-linking, snapshot, outreach, and fixture coverage

Update `npm run build` so esbuild emits both the server and worker bundles, and copy `public/` plus migration SQL into `dist/`. Add a `test` script.

## UI

Minimal page served by Express. Load members from `/v1/members/sync` and claims from `/v1/claims`, then render a Tailwind grid with one row per patient: identity/contact/status columns and a claims column showing code, source, note, claim status, and processing status. Any outreach links use gap codes in the query string, not patient names or gap display names.

## Tests

Use the supplied fixtures: 112 members and 8 claims.

Cover at least:

- Auto mode with trusted identifiers links and can apply gaps
- Manual mode stores drafts and leaves claims as drafts until confirmation
- Draft claims do not change care gaps
- Manual approval of a correct member mapping
- Rejection of cross-tenant mappings
- Uncertain or ambiguous mappings remain unlinked
- Bulk verification with partial failures
- Repeated approval requests and claim replays
- After linking and applying all 4 qualifying gap closures: `CBP` open = 84 and `COL-E` open = 64
- Under conservative outreach rules: `CBP` eligible = 54 and `COL-E` eligible = 44
- Older claims not overwriting newer evidence
- Equal `service_date` uses the deterministic tie-break rules
- Offset timestamps are converted to UTC before date extraction
- An older snapshot does not reopen a newer claim closure
- Repeated member imports are idempotent and preserve `preferred_language`
- Informational claims not changing gaps
- Consent filtering excludes opted-out, unknown-consent, pending, and deceased members
- Outreach pagination keeps stable risk / `member_key` / `tenant_id` ordering
- Invalid records do not block valid records
- Error reports contain no PHI
- Measure p95 member lookup latency against the imported fixture and assert it is under 200 ms

## Verification

- Start Postgres and the app, confirm migrations run before APIs become available
- POST the sample member pages and claims payloads with default manual mode and confirm claims remain drafts
- Confirm unmatched or unconfirmed claims stay `draft` and do not change gaps
- Confirm a successful mapping writes closed gap values onto the `members` row
- Confirm mixed-timezone timestamps are converted to UTC before comparison
- Confirm empty `outreach_opt_out` is stored as `null`
- Confirm `/v1/members/sync` pagination and default `records=50`
- Confirm `/v1/claims/drafts`, mapping confirmation, `/v1/outreach`, `/v1/members/pending`, and the browser grid

## Remaining assumptions

- Fixture claims do not include `source_id`. Default ingest stores `anonymous`, which is untrusted, so fixture gap-closure tests must either confirm mappings or ingest with a trusted configured source.
- Sample `service_date` and `received_date` values are date-only. Offset handling still applies if a later payload sends a timestamp.
- `CBP` and `COL-E` are the only outreach gap filters for now.
- `(tenant_id, member_key)` is sufficient for this synthetic dataset and is not a production identity model.
- `GET /v1/outreach` without `tenant_id` stays disabled unless synthetic admin-testing mode is explicitly turned on.
