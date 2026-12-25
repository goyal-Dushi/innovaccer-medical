---
name: S3 queue ingest
overview: Change third-party member and claim sync so each fetched JSON page is stored in the existing S3 bucket, the object key is published through a single AMQP connection module, and an in-app consumer streams that object into the current import and claims routes, then deletes the S3 object and acks the queue message.
todos:
  - id: s3-queue-clients
    content: Add S3 store helpers and a dedicated AMQP connection/config module
    status: completed
  - id: sync-store-enqueue
    content: Change member and claim sync to fetch, store JSON in S3, enqueue the key, and return 202
    status: completed
  - id: consumer-process
    content: Consume queue messages, import via existing routes, delete the S3 object, then ack
    status: completed
  - id: tests-docs
    content: Point tests at local RabbitMQ, fake S3, update sync tests, and document env and cleanup
    status: completed
isProject: false
---

# Third-party ingest via S3 and AMQP

## Goal

Keep third-party fetch on [`POST /v1/sync/members/:page`](src/routes/v1/syncRoutes.ts) and [`POST /v1/sync/claims`](src/routes/v1/syncRoutes.ts). Stop posting the provider JSON straight into Postgres. After each fetch, store the raw JSON in S3, enqueue the object key, and let an in-app consumer process it through the existing routes:

- members: [`POST /v1/bulk/members/import`](src/routes/v1/memberRoutes.ts)
- claims: [`POST /v1/claims/recent`](src/routes/v1/claimRoutes.ts)

Do not change the supplied `data-src` JSON shapes. Do not put queue credentials, S3 secrets, or provider tokens in logs or queue payloads.

## Queue connection

Put all AMQP setup in one file, [`src/queue/amqp.ts`](src/queue/amqp.ts). Publish, consume, ack, and reconnect all go through that module so a later broker change is a one-file edit.

- Runtime: `STREAM_AMQP_URL` and `STREAM_AMQP_QUEUE` from `.env` (CloudAMQP).
- Tests: local Docker RabbitMQ at `amqp://localhost:5672`. Tests skip `.env` today ([`src/database.ts`](src/database.ts)), so the test queue URL is set explicitly and never uses CloudAMQP.
- Default test queue name: `inno-queue-test`, isolated from the CloudAMQP queue.

## Storage layout

Use the existing bucket from `S3_BUCKET_NAME`. Do not create per-tenant buckets.

Object key:

```text
{tenant_id}/{members|claims}/{chunk_index}/{fetch_id}.json
```

- `tenant_id`: request tenant, lowercased for the key
- `members` or `claims`: taken from which sync route ran
- `chunk_index`: member `page` param; claims use `1`
- `fetch_id`: UUID so a second fetch of the same page does not overwrite the first

Example: `hospital_a/members/2/3f2c....json`

Queue message body is only a pointer:

```json
{
  "tenant_id": "HOSPITAL_A",
  "kind": "members",
  "chunk_index": 2,
  "bucket": "<S3_BUCKET_NAME>",
  "key": "hospital_a/members/2/<fetch_id>.json"
}
```

## Flow

```mermaid
sequenceDiagram
  participant Caller
  participant SyncApi
  participant ThirdParty
  participant S3
  participant Queue
  participant Consumer
  participant ImportApi

  Caller->>SyncApi: POST sync members or claims
  SyncApi->>ThirdParty: GET provider JSON
  ThirdParty-->>SyncApi: page JSON
  SyncApi->>S3: PutObject raw JSON
  SyncApi->>Queue: publish S3 key
  SyncApi-->>Caller: 202 key and fetch_id
  Queue->>Consumer: deliver message
  Consumer->>S3: GetObject stream
  Consumer->>ImportApi: POST import or claims recent
  ImportApi-->>Consumer: 200 or 202
  Consumer->>S3: DeleteObject
  Consumer->>Queue: ack
```

## Acknowledgement and cleanup

After the local import or claims call returns `200` or `202`:

1. Delete the S3 object for that message key.
2. Ack the queue message so RabbitMQ removes it.

If import fails, do not delete the S3 object and nack/requeue the message. If import succeeds and S3 delete fails, nack/requeue; member and claim ingest stay idempotent on replay.

## Implementation

Add AWS SDK dependency `@aws-sdk/client-s3`. Keep [`amqplib`](package.json) and [`stream-json`](package.json).

Config in [`src/config/index.ts`](src/config/index.ts) for S3. Queue URL and name live in [`src/queue/amqp.ts`](src/queue/amqp.ts).

- `S3_BUCKET_NAME`
- `AWS_REGION` default `ap-south-1` from the bucket name
- AWS credentials via the standard `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` chain

New modules:

- [`src/queue/amqp.ts`](src/queue/amqp.ts): connect, assert queue, publish, consume, ack, nack, close
- [`src/services/s3IngestStore.ts`](src/services/s3IngestStore.ts): `putJson`, `getJsonStream`, `deleteJson`, key builder
- [`src/services/ingestConsumer.ts`](src/services/ingestConsumer.ts): prefetch `1`, download S3 object, parse with `stream-json`, call the matching local route through [`postLocalJson`](src/services/localIngestClient.ts), then delete the S3 object and ack
- [`src/controllers/syncController.ts`](src/controllers/syncController.ts): after `fetchThirdPartyJson`, store, enqueue, return `202` with `fetch_id`, `key`, `kind`, `chunk_index`

Start the consumer from [`src/index.ts`](src/index.ts) after the HTTP server listens, only when AMQP and S3 env vars are present.

Tests use local RabbitMQ on `localhost:5672` and an in-memory S3 fake, so `npm test` does not need CloudAMQP or AWS. Update [`tests/sync.routes.test.ts`](tests/sync.routes.test.ts): sync returns `202`; the consumer imports members or stores claim drafts; after success the S3 object is gone and the queue message is acked. Keep the mock provider and existing auth/header assertions.

Add short README/AGENTS notes for the new env vars, local test broker, `202` sync response, and S3 cleanup after ack. Do not commit `.env`.

## Out of scope

- Walking every third-party page in one request
- Replacing the current in-process member/claim job workers used by direct import routes
- Creating S3 buckets
- Changing import, linking, or gap-closure rules
