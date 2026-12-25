import type { Response } from "express";
import { config } from "../config/index.js";
import { MESSAGES } from "../constants/messages.js";
import type { TenantRequest } from "../middleware/tenant.js";
import { extractMemberRows } from "../normalizers/memberNormalizer.js";
import {
  importMembers,
  mergeMemberVersion,
} from "../services/memberImportService.js";
import { enqueueMemberJob } from "../services/memberJobService.js";
import { listMembers, listPendingMembers } from "../models/memberModel.js";
import { listClaimsForMembers } from "../models/claimModel.js";
import { getMemberJob } from "../models/memberJobModel.js";
import {
  paginationOffset,
  parseMemberRecords,
  parsePage,
} from "../utils/pagination.js";
import type { ClaimRecord } from "../types.js";

function attachClaims(memberKey: string, claims: ClaimRecord[]): ClaimRecord[] {
  const byGolden = claims.filter(
    (claim) => claim.golden_member_id === memberKey,
  );
  if (byGolden.length > 0) {
    return byGolden;
  }
  return claims.filter((claim) => claim.member_key === memberKey);
}

export async function importMembersController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const tenantId = req.tenantId as string;
  const { rows } = extractMemberRows(req.body);

  if (rows.length > +config.memberSyncThreshold) {
    const jobId = await enqueueMemberJob(tenantId, req.body, rows.length);
    if (req.body?.fromQueue === true) {
      res.status(200).json({
        message: MESSAGES.MEMBERS_IMPORTED,
        job_id: jobId,
      });
      return;
    }
    res.status(202).json({
      message: MESSAGES.MEMBERS_IMPORT_SOON,
      job_id: jobId,
    });
    return;
  }

  const result = await importMembers(tenantId, req.body);
  res.status(200).json({
    message: MESSAGES.MEMBERS_IMPORTED,
    imported: result.imported,
    errors: result.errors,
    gaps: result.gaps,
    versions: result.versions,
  });
}

export async function memberJobController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const job = await getMemberJob(String(req.params.jobId));
  if (!job || job.tenant_id !== req.tenantId) {
    res.status(404).json({ error: MESSAGES.MEMBER_JOB_NOT_FOUND });
    return;
  }
  res.status(200).json({
    message:
      job.status === "completed"
        ? MESSAGES.MEMBERS_IMPORTED
        : MESSAGES.MEMBERS_IMPORT_SOON,
    data: job,
  });
}

export async function listMembersController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const tenantId = req.tenantId as string;
  const page = parsePage(req.query.page);
  const records = parseMemberRecords(req.query.records);
  const { rows, total } = await listMembers(
    tenantId,
    records,
    paginationOffset(page, records),
  );
  const memberKeys = rows.map((row) => row.member_key);
  const claims = await listClaimsForMembers(tenantId, memberKeys);

  res.status(200).json({
    message: MESSAGES.MEMBERS_SYNCED,
    page,
    records,
    total,
    data: rows.map((member) => ({
      ...member,
      claims: attachClaims(member.member_key, claims),
    })),
  });
}

export async function pendingMembersController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const tenantId = req.tenantId as string;
  const data = await listPendingMembers(tenantId);
  res.status(200).json({
    message: MESSAGES.PENDING_MEMBERS_LISTED,
    data,
  });
}

export async function mergeMemberController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const tenantId = req.tenantId as string;
  const result = await mergeMemberVersion(tenantId, req.body);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.status(200).json({
    message: MESSAGES.MEMBER_MERGED,
    member_key: result.member_key,
    version: result.version,
  });
}
