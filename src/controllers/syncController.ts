import type { Response } from "express";
import { MESSAGES } from "../constants/messages.js";
import type { TenantRequest } from "../middleware/tenant.js";
import {
  ExternalApiError,
  fetchThirdPartyJson,
  withMemberPage,
  type ThirdPartyRequest,
} from "../services/externalApiService.js";
import { localBaseUrl, postLocalJson } from "../services/localIngestClient.js";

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

export async function syncMembersController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const input = parseSyncRequest(req.body);
  if (!input) {
    res.status(400).json({ error: MESSAGES.SYNC_CREDENTIALS_REQUIRED });
    return;
  }

  const page = Number(req.params.page) || 1;
  if (!Number.isInteger(page) || page < 1) {
    res.status(400).json({ error: MESSAGES.INVALID_PAYLOAD });
    return;
  }

  try {
    const payload = await fetchThirdPartyJson({
      ...input,
      url: withMemberPage(input.url, page),
    });

    // make call to local server endpoint
    const result = await postLocalJson(
      localBaseUrl(req),
      "/v1/bulk/members/import",
      req.tenantId as string,
      payload,
    );
    const jobId =
      result.body && typeof result.body === "object"
        ? (result.body as { job_id?: unknown }).job_id
        : undefined;

    res.status(result.status).json({
      message: MESSAGES.MEMBERS_FETCHED,
      page,
      job_id: typeof jobId === "string" ? jobId : undefined,
      result: result.body,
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

  try {
    const payload = await fetchThirdPartyJson(input);
    const result = await postLocalJson(
      localBaseUrl(req),
      "/v1/claims/recent",
      req.tenantId as string,
      payload,
    );
    const jobId =
      result.body && typeof result.body === "object"
        ? (result.body as { job_id?: unknown }).job_id
        : undefined;

    res.status(result.status).json({
      message: MESSAGES.CLAIMS_FETCHED,
      job_id: typeof jobId === "string" ? jobId : undefined,
      result: result.body,
    });
  } catch (error) {
    sendSyncError(res, error);
  }
}
