---
name: Third-party sync APIs
overview: Add generic sync endpoints that pull members and claims from any third-party API using caller-supplied URL, bearer token, and headers, then persist them by HTTP-calling the existing bulk import and recent-claims routes.
todos:
  - id: external-fetch
    content: Add generic third-party GET helper with bearer token, extra headers, pagination, and 429 retry
    status: completed
  - id: sync-endpoints
    content: Add POST /v1/sync/members and POST /v1/sync/claims that HTTP-call existing import and recent-claims routes
    status: completed
  - id: sync-tests
    content: Add sync route tests against a local mock third-party server and rerun npm test
    status: completed
isProject: false
---

# Third-party member and claim sync

## Goal

Add two tenant-scoped endpoints that fetch third-party JSON and write it through the current ingest APIs:

- `POST /v1/sync/members` fetches paginated members, then `POST /v1/bulk/members/import` for each page
- `POST /v1/sync/claims` fetches recent claims, then `POST /v1/claims/recent`

The caller supplies the third-party `url`, `token`, and optional `headers`. Tokens stay in the request and are not stored.

## Request shape

Both endpoints accept:

```json
{
  "url": "https://example-provider/v1/members?page=1",
  "token": "bearer-token",
  "headers": { "Accept": "application/json" }
}
```

`url` and `token` are required. Extra headers are optional and merged with `Authorization: Bearer <token>`. Tenant comes from the current request (`X-Tenant-Id` / default `HOSPITAL_A`) and is forwarded on the local ingest calls.

## Fetch and persist flow

```mermaid
sequenceDiagram
  participant Caller
  participant SyncApi
  participant ThirdParty
  participant LocalIngest

  Caller->>SyncApi: POST /v1/sync/members with url token headers
  loop each member page
    SyncApi->>ThirdParty: GET page with Bearer token
    ThirdParty-->>SyncApi: snapshot_date plus data
    SyncApi->>LocalIngest: POST /v1/bulk/members/import
  end
  SyncApi-->>Caller: pages imported and ingest results

  Caller->>SyncApi: POST /v1/sync/claims with url token headers
  SyncApi->>ThirdParty: GET claims with Bearer token
  ThirdParty-->>SyncApi: data array
  SyncApi->>LocalIngest: POST /v1/claims/recent
  SyncApi-->>Caller: ingest result
```

Member pagination follows the export shape already used by [`data-src/members_page.json`](data-src/members_page.json) and [`data-src/members_page_1.json`](data-src/members_page_1.json):

- Continue while `page < total_pages`
- Resolve relative `next_page` against the original URL origin
- Stop on an empty `data` page so a leftover `next_page` on a one-page file does not loop
- Cap page count to avoid infinite pagination

On HTTP 429, retry using `Retry-After` when present. Non-2xx third-party or local ingest responses fail the sync with a 502-style error and the upstream status.

If a local import/ingest returns `202` because the payload is above `MEMBER_SYNC_THRESHOLD` / `CLAIM_SYNC_THRESHOLD`, the sync response includes that job id so the caller can poll the existing job routes.

## Implementation

Keep the current MVC layout.

- [`src/services/externalApiService.ts`](src/services/externalApiService.ts): generic GET helper for any third-party URL, bearer token, headers, 429 retry, and member page walking. Do not hardcode the Bluegrass host.
- [`src/services/localIngestClient.ts`](src/services/localIngestClient.ts): HTTP client that POSTs fetched JSON to this app’s own `/v1/bulk/members/import` and `/v1/claims/recent`, using the incoming request host and `X-Tenant-Id`.
- [`src/controllers/syncController.ts`](src/controllers/syncController.ts), [`src/routes/v1/syncRoutes.ts`](src/routes/v1/syncRoutes.ts): validate body, run the fetch/import sequence, return page counts and ingest results.
- Register the routes in [`src/routes/v1/index.ts`](src/routes/v1/index.ts) behind existing tenant middleware.
- Add sync success/error strings in [`src/constants/messages.ts`](src/constants/messages.ts).

Leave [`src/controllers/memberController.ts`](src/controllers/memberController.ts) and [`src/controllers/claimController.ts`](src/controllers/claimController.ts) unchanged so the new endpoints reuse those routes over HTTP.

## Tests

Add [`tests/sync.routes.test.ts`](tests/sync.routes.test.ts) using the existing helpers in [`tests/helpers.ts`](tests/helpers.ts):

- Start a local mock third-party server that serves member pages and [`data-src/recent_claims.json`](data-src/recent_claims.json)
- Assert missing `url`/`token` returns 400
- `POST /v1/sync/members` imports mock members into Postgres
- `POST /v1/sync/claims` stores mock claims as drafts in manual mode
- Follow a two-page mock (`members_page_1.json` then `members_page_2.json`) without changing those JSON files
- Confirm the mock received the supplied bearer token and extra headers

`npm test` already runs `tests/*.test.ts` serially.

## Out of scope

- Storing provider credentials in env or `tenant_config`
- Changing `data-src` JSON structures
- Changing current import, linking, or gap-closure behavior
