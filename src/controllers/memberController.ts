import type { Response } from "express";
import { MESSAGES } from "../constants/messages.js";
import type { TenantRequest } from "../middleware/tenant.js";
import { importMembers } from "../services/memberImportService.js";
import { listMembers, listPendingMembers } from "../models/memberModel.js";
import { listClaimsForMembers } from "../models/claimModel.js";
import {
  parsePage,
  parseRecords,
  paginationOffset,
} from "../utils/pagination.js";

export async function importMembersController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const tenantId = req.tenantId as string;
  const result = await importMembers(tenantId, req.body);
  res.status(200).json({
    message: MESSAGES.MEMBERS_IMPORTED,
    imported: result.imported,
    errors: result.errors,
    gaps: result.gaps,
  });
}

export async function syncMembersController(
  req: TenantRequest,
  res: Response,
): Promise<void> {
  const tenantId = req.tenantId as string;
  const page = parsePage(req.query.page) || 1;
  const records = parseRecords(req.query.records) || 10;
  const { rows, total } = await listMembers(
    tenantId,
    records,
    paginationOffset(page, records),
  );
  const claims = await listClaimsForMembers(
    tenantId,
    rows.map((row) => row.member_key),
  );

  res.status(200).json({
    message: MESSAGES.MEMBERS_SYNCED,
    page,
    records,
    total,
    data: rows.map((member) => ({
      ...member,
      claims: claims.filter(
        (claim) =>
          claim.member_key === member.member_key ||
          claim.golden_member_id === member.member_key,
      ),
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
