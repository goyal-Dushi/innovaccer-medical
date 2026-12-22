import type { PoolClient } from "pg";
import { pool } from "../database.js";
import { getMember } from "../models/memberModel.js";
import { getClaimById, updateClaimLink } from "../models/claimModel.js";
import { adjustDraftClaims } from "../models/tenantConfigModel.js";
import {
  getTenantConfig,
  sourceSharesNamespace,
} from "../models/tenantConfigModel.js";
import { MESSAGES } from "../constants/messages.js";
import type { ClaimRecord } from "../types.js";

export async function verifyClaimIdentity(
  tenantId: string,
  claim: ClaimRecord,
): Promise<{
  linked: boolean;
  goldenMemberId: string | null;
  reason?: string;
}> {
  const tenantConfig = await getTenantConfig(tenantId);
  if (!sourceSharesNamespace(tenantConfig, claim.source_id)) {
    return { linked: false, goldenMemberId: null, reason: "untrusted_source" };
  }

  const member = await getMember(tenantId, claim.member_key);
  if (!member) {
    return { linked: false, goldenMemberId: null, reason: "member_not_found" };
  }

  return { linked: true, goldenMemberId: member.member_key };
}

export async function linkClaimToGoldenMember(
  tenantId: string,
  claimId: string,
  goldenMemberId: string,
  linkedBy: "auto" | "manual",
  options: {
    client?: PoolClient | typeof pool;
    requireUnlinked?: boolean;
  } = {},
): Promise<
  | { ok: true; claim: ClaimRecord; idempotent: boolean }
  | { ok: false; error: string }
> {
  const client = options.client ?? pool;
  const claim = await getClaimById(tenantId, claimId, client);
  if (!claim) {
    return { ok: false, error: MESSAGES.CLAIM_NOT_FOUND };
  }
  if (!goldenMemberId) {
    return { ok: false, error: MESSAGES.AMBIGUOUS_MAPPING };
  }

  const member = await getMember(tenantId, goldenMemberId, client);
  if (!member) {
    return { ok: false, error: MESSAGES.MEMBER_NOT_FOUND };
  }

  if (claim.golden_member_id) {
    if (options.requireUnlinked) {
      return { ok: false, error: MESSAGES.MAPPING_ALREADY_LINKED };
    }
    if (claim.golden_member_id === goldenMemberId) {
      return { ok: true, claim, idempotent: true };
    }
    return { ok: false, error: MESSAGES.CONFLICTING_REMAP };
  }

  const wasDraft = claim.status === "draft";
  const linked = await updateClaimLink(
    tenantId,
    claim.id,
    goldenMemberId,
    linkedBy,
    client,
  );
  if (wasDraft) {
    await adjustDraftClaims(tenantId, -1, client);
  }
  return { ok: true, claim: linked, idempotent: false };
}
