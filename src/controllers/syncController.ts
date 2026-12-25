import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { MESSAGES } from "../constants/messages.js";
import type { TenantRequest } from "../middleware/tenant.js";
import { publishIngestMessage } from "../queue/amqp.js";
import {
  ExternalApiError,
  fetchThirdPartyJson,
  withMemberPage,
  type ThirdPartyRequest,
} from "../services/externalApiService.js";
import {
  ingestBucketName,
  ingestObjectKey,
  putJson,
  type IngestKind,
} from "../services/s3IngestStore.js";

function parsePage(body: unknown): number {
  if (!body || typeof body !== "object") {
    return 1;
  }
  const page = Number((body as { page?: unknown }).page);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function parseSyncRequest(body: unknown): ThirdPartyRequest | null {
  if (!body || typeof body !== "object") {
    return null;
  }

  const record = body as { url?: unknown; token?: unknown; headers?: unknown };
  const url = (record?.url as string)?.trim() || "";
  const token = (record?.token as string)?.trim() || "";
  if (!url || !token) {
    return null;
  }

  const headers: Record<string, string> = {};
  if (
    record.headers &&
    typeof record.headers === "object" &&
    !Array.isArray(record.headers)
  ) {
    for (const [key, value] of Object.entries(
      record.headers as Record<string, unknown>,
    )) {
      if (typeof value === "string") {
        headers[key] = value;
      }
    }
  }

  return { url, token, headers };
}

function sendSyncError(res: Response, error: unknown): void {
  if (error instanceof ExternalApiError) {
    const message =
      error.status === 400
        ? MESSAGES.INVALID_PAYLOAD
        : error.message.includes("Local")
          ? MESSAGES.LOCAL_INGEST_FAILED
          : MESSAGES.THIRD_PARTY_REQUEST_FAILED;
    res.status(error.status).json({
      error: message,
      upstream_status: error.upstreamStatus,
    });
    return;
  }

  throw error;
}

async function enqueueFetchedPayload(
  tenantId: string,
  kind: IngestKind,
  chunkIndex: number,
  payload: unknown,
): Promise<{ fetch_id: string; key: string; bucket: string }> {
  const fetchId = randomUUID();
  const bucket = ingestBucketName();
  const key = ingestObjectKey(tenantId, kind, chunkIndex, fetchId);
  await putJson(bucket, key, payload);
  await publishIngestMessage({
    tenant_id: tenantId,
    kind,
    chunk_index: chunkIndex,
    bucket,
    key,
  });
  return { fetch_id: fetchId, key, bucket };
}

export async function syncMembersController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const input = parseSyncRequest(req.body);
  if (!input) {
    res.status(400).json({ error: MESSAGES.SYNC_CREDENTIALS_REQUIRED });
    return;
  }

  const page = parsePage(req.body);
  if (!Number.isInteger(page) || page < 1) {
    res.status(400).json({ error: MESSAGES.INVALID_PAYLOAD });
    return;
  }

  try {
    const url = withMemberPage(input.url, page);
    const payload = await fetchThirdPartyJson({
      ...input,
      url,
    });
    const queued = await enqueueFetchedPayload(
      req.tenantId as string,
      "members", // bucket category
      page, // chunk index
      payload, // payload to be stored in the s3 bucket
    );

    res.status(202).json({
      message: MESSAGES.MEMBERS_FETCHED,
      page,
      kind: "members",
      chunk_index: page,
      fetch_id: queued.fetch_id,
      key: queued.key,
    });
  } catch (error) {
    sendSyncError(res, error);
  }
}

export async function syncClaimsController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const input = parseSyncRequest(req.body);
  if (!input) {
    res.status(400).json({ error: MESSAGES.SYNC_CREDENTIALS_REQUIRED });
    return;
  }

  const page = parsePage(req.body);
  if (!Number.isInteger(page) || page < 1) {
    res.status(400).json({ error: MESSAGES.INVALID_PAYLOAD });
    return;
  }

  try {
    const url = input.url;
    const payload = await fetchThirdPartyJson({
      ...input,
      url,
    });
    const queued = await enqueueFetchedPayload(
      req.tenantId as string,
      "claims",
      page,
      payload,
    );

    res.status(202).json({
      message: MESSAGES.CLAIMS_FETCHED,
      kind: "claims",
      chunk_index: page,
      fetch_id: queued.fetch_id,
      key: queued.key,
    });
  } catch (error) {
    sendSyncError(res, error);
  }
}
