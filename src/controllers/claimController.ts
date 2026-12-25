import type { Response } from "express";
import { config } from "../config/index.js";
import { MESSAGES } from "../constants/messages.js";
import type { TenantRequest } from "../middleware/tenant.js";
import { extractClaimRows } from "../normalizers/claimNormalizer.js";
import { processClaimsPayload } from "../services/claimProcessService.js";
import { enqueueClaimJob } from "../services/claimJobService.js";
import { confirmMappings } from "../services/claimMappingService.js";
import { listClaims, listDraftClaims } from "../models/claimModel.js";
import { getClaimJob } from "../models/jobModel.js";
import {
  parsePage,
  parseRecords,
  paginationOffset,
} from "../utils/pagination.js";

export async function recentClaimsController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const tenantId = req.tenantId as string;
  const { rows } = extractClaimRows(req.body);

  // async handling of large data
  if (rows.length > +config.claimSyncThreshold) {
    const jobId = await enqueueClaimJob(tenantId, req.body, rows.length);
    if (req.body?.fromQueue === true) {
      res.status(200).json({
        message: MESSAGES.CLAIMS_PROCESSED,
        job_id: jobId,
      });
      return;
    }
    res.status(202).json({
      message: MESSAGES.CLAIMS_SYNC_SOON,
      job_id: jobId,
    });
    return;
  }

  // sync handling of claims
  const result = await processClaimsPayload(tenantId, req.body);
  res.status(200).json({
    message: MESSAGES.CLAIMS_PROCESSED,
    processed: result.claims.length,
    errors: result.errors,
    data: result.claims,
  });
}

export async function claimJobController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const job = await getClaimJob(String(req.params.jobId));
  if (!job || job.tenant_id !== req.tenantId) {
    res.status(404).json({ error: MESSAGES.CLAIM_JOB_NOT_FOUND });
    return;
  }
  res.status(200).json({ data: job });
}

export async function listClaimsController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const data = await listClaims(req.tenantId as string);
  res.status(200).json({
    message: MESSAGES.CLAIMS_LISTED,
    data,
  });
}

export async function draftClaimsController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const page = parsePage(req.query.page) || 1;
  const records = parseRecords(req.query.records) || 10;
  const result = await listDraftClaims(
    req.tenantId as string,
    records,
    paginationOffset(page, records),
  );
  res.status(200).json({
    message: MESSAGES.DRAFT_CLAIMS_LISTED,
    page,
    records,
    total: result.total,
    data: result.rows,
  });
}

export async function confirmMappingsController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const tenantId = req.body?.tenant_id?.trim() || "";
  if (!tenantId) {
    res.status(400).json({ error: MESSAGES.TENANT_REQUIRED });
    return;
  }

  const mappings = Array.isArray(req.body?.mappings) ? req.body.mappings : null;
  if (!mappings) {
    res.status(400).json({ error: MESSAGES.INVALID_PAYLOAD });
    return;
  }

  const result = await confirmMappings(tenantId, mappings);
  res.status(200).json({
    message: MESSAGES.MAPPINGS_PROCESSED,
    results: result.results,
  });
}
