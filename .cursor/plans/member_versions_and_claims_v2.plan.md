---
name: Member versions and claims
overview: Add member versioning on import mismatches, move gap state into member_gap_evidence, store member/draft totals in tenant_config, switch sync to POST pending members, and tighten claim lookup, linking, and serializable gap-close transactions.
todos:
  - id: schema-config
    content: Add migration for member versions, gap-evidence status, and tenant_config totals; update ensureTenantConfig
    status: completed
  - id: member-versions
    content: Version members on import mismatch, return v1 from getMember, add merge endpoint
    status: completed
  - id: member-sync
    content: Switch sync to POST pending members, fix claim attachment, order pending by risk
    status: completed
  - id: claims-tx
    content: Tenant-scope claim lookup, latest-only apply against gap evidence status, serializable gap-close transaction, drop claim history/archive
    status: completed
  - id: tests-ui
    content: Update tests and UI sync call, then rerun tests and verify the grid
    status: completed
  - id: agents-md
    content: Add a brief AGENTS.md covering project purpose, layout, commands, and key rules
    status: completed
isProject: false
---

# Member versions, sync, and claim transaction updates

## Why the current claim pieces exist

- The unique constraint `claims_tenant_id_member_key_source_id_code_service_date_rec_key` keeps multiple claims for the same member/source while making an identical replay idempotent. Keep it. A member can have both `CBP` and `FLU` from one source, so lookup cannot collapse to only `tenant_id + member_key + source_id`.
- [`sourceSharesNamespace`](src/models/tenantConfigModel.ts) is the auto-link trust check. A source may auto-link only when tenant config marks `shared_member_namespace: true`. Untrusted sources, including default `anonymous`, stay drafts.
- The worker `error` handler in [`claimJobService.ts`](src/services/claimJobService.ts) only covers a crashed worker thread. Job success/failure is written by the worker into `claim_jobs`.
- `GET /v1/claims/jobs/:jobId` exists so a client can poll the `>100` claims background job after `POST /v1/claims/recent` returns `202`. Keep it.

## Schema

Add [`src/db/migrations/002_member_versions_and_counts.sql`](src/db/migrations/002_member_versions_and_counts.sql). Do not rewrite applied `001_init.sql`.

- Change `members` primary key from `(tenant_id, member_key)` to `(tenant_id, member_key, version)`.
- Backfill existing rows as `version = 1`.
- Store `tenant_config.config.total_members` and `tenant_config.config.draft_claims`.
- Initialize those counts for `HOSPITAL_A` from distinct member keys and current draft claims.
- Keep claim uniqueness on `(tenant_id, member_key, source_id, code, service_date, received_date)`.
- Drop `claim_history`. Unlinked claims stay in `claims` with `status = 'draft'` and no `golden_member_id`, so drafts and older unapplied claims can be queried from `claims` directly.
- Drop `members.gaps` and the GIN index on that column.
- Add `member_gap_evidence.status` with the same values previously stored in `members.gaps`: `open`, `closed`, or `null`.
- Backfill `member_gap_evidence.status` from the current `members.gaps` JSONB before dropping the column. Create evidence rows for any existing member gap keys that do not already have one.
- Keep `member_gap_evidence` primary key `(tenant_id, member_key, gap_code)`. Gap state belongs to the logical member, not to a member version.
- Add an index on `(tenant_id, member_key, status)` so open gaps for one member can be read from `member_gap_evidence` alone.
- Add an index on `(tenant_id, gap_code, status)` for tenant-wide open-gap counts.

## Tenant config

Update [`src/types.ts`](src/types.ts) and [`ensureTenantConfig`](src/models/tenantConfigModel.ts):

```ts
{
  gaps: string[],
  sources: Record<string, { shared_member_namespace?: boolean }>,
  total_members: number,
  draft_claims: number
}
```

- `ensureTenantConfig` inserts missing keys and returns the full config. Remove the extra `getTenantConfig` call after insert in [`memberImportService.ts`](src/services/memberImportService.ts).
- Increment `total_members` only when a brand-new `member_key` is inserted. Later versions of the same member do not change the count.
- [`listMembers`](src/models/memberModel.ts) reads `total` from `tenant_config.config.total_members` instead of `COUNT(*)` on `members`.
- [`listDraftClaims`](src/models/claimModel.ts) reads `total` from `tenant_config.config.draft_claims`.
- When [`ingestClaims`](src/services/claimIngestService.ts) stores a new draft, increment `draft_claims`. When a claim leaves draft during confirm/apply, decrement it.

## Member import and versions

Replace the field-by-field merge in [`memberImportService.ts`](src/services/memberImportService.ts).

- If the member key is new, insert `version = 1`.
- If the member exists, compare incoming normalized keys with the latest stored version.
- If every compared key matches, do nothing.
- If any key differs, insert a new row with the same `member_key` and the next version (`2`, `3`, ...). Do not overwrite earlier versions.
- Return version metadata from import so mismatches are visible: `member_key`, `version`, `mismatched_keys`.
- Add `POST /v1/members/merge` so an authorized user can submit `member_key` plus the exact merged field values. Store that payload as the next version. Do not auto-merge on import.
- On first import, write each member gap into [`member_gap_evidence`](src/models/gapEvidenceModel.ts) with `status` `open`, `closed`, or `null`. Newly seen gaps are inserted there. Do not write a `members.gaps` column.
- Snapshot gap updates still follow the existing evidence-date rules, but they update `member_gap_evidence.status` instead of `members.gaps`.
- Recompute `members.status` from evidence rows: `pending` if any gap for that member is `open`, otherwise `complete`.

[`getMember`](src/models/memberModel.ts) returns the oldest row for that tenant/member, version `1`. Claim linking and gap closing use that v1 record.

To find open gaps for a particular member, query `member_gap_evidence` directly:

```sql
SELECT gap_code, status, evidence_date, claim_id
FROM member_gap_evidence
WHERE tenant_id = $1 AND member_key = $2 AND status = 'open'
```

Do not join `members` to `member_gap_evidence` for that lookup. The evidence table already stores `member_key` and gap `status`. Member API responses can still include a `gaps` object by reading those evidence rows for the member keys already loaded.

List/sync/pending queries use `version = 1` so one logical member is not returned once per version. Tenant-wide open-gap counts also query `member_gap_evidence` with `status = 'open'`. Outreach still loads member demographics from `members`, but it identifies members with the requested open gap from `member_gap_evidence` rather than from a `members.gaps` column.

## Member read APIs

- Change [`memberRoutes.ts`](src/routes/v1/memberRoutes.ts) sync to `POST /v1/members/sync`.
- Body: `{ "member_ids": ["SYN-M-..."] }` or `{ "member_ids": "all" }`.
- Remove page/records parsing from [`memberController.ts`](src/controllers/memberController.ts).
- Sync SQL returns only members with `status = 'pending'`. Specific ids are intersected with that pending set.
- Build `memberKeys` in a variable, then pass it to `listClaimsForMembers`.
- Attach claims by `golden_member_id === member.member_key` first. Only if none match, fall back to `claim.member_key === member.member_key`.
- Order pending members by risk: `Very High` > `High` > `Moderate` > `Low`, then `member_key`.
- Update [`public/index.html`](public/index.html) to POST sync with `member_ids: "all"`.

## Claims

- [`getClaimById`](src/models/claimModel.ts) takes `(tenantId, claimId)` and queries both columns.
- Remove the post-fetch tenant check in [`claimIdentityService.ts`](src/services/claimIdentityService.ts).
- If the golden member is not found for that tenant, return member-not-found. Do not search other tenants.
- Confirm mapping succeeds only when the claim currently has no `golden_member_id`. If one is already present, return a row-level failure.
- Apply a claim only when its event date is the latest for that member/gap. Remove `claimWinsTie` and the extra equal-date claim-id checks.
- Keep the existing close rule: only `note = closes_gap` on a supported gap code closes the gap by setting `member_gap_evidence.status = 'closed'` for that member and gap. Do not update a `members.gaps` column.
- If a linked claim is older or otherwise not applied, leave it in `claims`. Do not archive it and do not write an audit event for that path.
- Remove [`archiveClaim`](src/models/auditModel.ts) and stop using `claim_history`.
- Combine link + apply into one `SERIALIZABLE` transaction used by confirm-mappings and auto-link. The current outer transaction in [`claimMappingService.ts`](src/services/claimMappingService.ts) does not actually wrap `linkClaimToGoldenMember` / `applyClaim`, because those methods use separate pool connections.
- Audit only a successful member gap closure. The audit row links the closed member gap to the claim that closed it. Do not audit claim linking, informational processing, retained older claims, or other claim-table status changes.

```mermaid
flowchart TD
  importMembers[POST members import] --> exists{Member key exists?}
  exists -->|no| insertV1[Insert version 1 and increment total_members]
  exists -->|yes| compare{Incoming keys match latest version?}
  compare -->|yes| skip[Keep existing versions]
  compare -->|no| insertNext[Insert next version]
  confirm[POST confirm-mappings] --> serial[SERIALIZABLE transaction]
  serial --> linkCheck{golden_member_id empty?}
  linkCheck -->|yes| linkAndApply[Set golden member and close evidence status if latest]
  linkAndApply --> auditGap[Audit closed gap to claim]
  ingest[POST claims recent] --> drafts[Keep unlinked claims in claims as draft]
  importMembers --> evidenceRows[Write member gap status on member_gap_evidence]
```

## Tests and verification

Update [`tests/backend.test.ts`](tests/backend.test.ts) for:

- mismatched reimport creating version 2 without changing `total_members`
- identical reimport creating no new version
- `getMember` returning version 1
- POST sync with `all` and specific ids, pending-only
- claim lookup remaining tenant-scoped
- confirm mapping rejected when `golden_member_id` is already set
- latest-claim application and serializable gap close
- older or unapplied claims remain in `claims` with no `claim_history` archive
- audit rows exist only for member gap closures and name the closing claim
- draft count coming from tenant config
- member gap status read from `member_gap_evidence`, with `members.gaps` removed
- open gaps for one member come from `member_gap_evidence` by `tenant_id`, `member_key`, and `status = 'open'`, with no members join
- open-gap counts and outreach still match the fixture totals after gap closures

Re-run `npm test`. Update the UI sync call and verify the grid still loads.

## Project guide

Add a brief [`AGENTS.md`](AGENTS.md) at the repo root so later work can understand the project quickly. Keep it short and include:

- What the service does: multi-tenant Express + TypeScript + PostgreSQL backend for hospital member and claims data
- How to run: `npm run dev`, `npm test`, `npm run build`, `npm start`
- Boot rule: connect to Postgres, run migrations, then serve APIs
- Layout: `src/routes/v1`, controllers, services, models, normalizers, migrations, `public/` UI
- Core rules: tenant default `HOSPITAL_A`, `CLAIM_LINKING_MODE` default `manual`, member versions on import mismatch, v1 as the canonical member record, gap status lives on `member_gap_evidence`, unlinked claims stay in `claims` as drafts, only latest `closes_gap` claims close supported gaps, audit only the claim that closed a member gap
- Do not change the supplied `data-src` JSON structures
