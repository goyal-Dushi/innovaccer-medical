import type { PoolClient } from "pg";
import { pool } from "../database.js";
import { recordAuditEvent } from "../models/auditModel.js";
import { updateClaimProcessing } from "../models/claimModel.js";
import {
  computeMemberStatus,
  getMember,
  updateMemberStatus,
} from "../models/memberModel.js";
import {
  gapsFromEvidence,
  getGapEvidence,
  listEvidenceForMember,
  upsertGapEvidence,
} from "../models/gapEvidenceModel.js";
import { getTenantConfig } from "../models/tenantConfigModel.js";
import { compareDateOnly } from "../utils/dates.js";
import type { ClaimRecord } from "../types.js";

export async function applyClaim(
  claim: ClaimRecord,
  client: PoolClient | typeof pool = pool,
): Promise<ClaimRecord> {
  if (
    claim.status !== "linked" ||
    !claim.golden_member_id ||
    !claim.link_verified
  ) {
    return claim;
  }

  if (claim.processing_status !== "unprocessed") {
    return claim;
  }

  const member = await getMember(
    claim.tenant_id,
    claim.golden_member_id,
    client,
  );
  if (!member) {
    return claim;
  }

  const tenantConfig = await getTenantConfig(claim.tenant_id, client);
  const supported =
    tenantConfig.gaps.includes(claim.code) ||
    ["CBP", "COL-E"].includes(claim.code);
  const qualifies = claim.note === "closes_gap" && supported;

  if (!qualifies) {
    await updateClaimProcessing(claim.id, "informational", client);
    return { ...claim, processing_status: "informational" };
  }

  const evidence = await getGapEvidence(
    claim.tenant_id,
    claim.golden_member_id,
    claim.code,
    client,
  );
  const shouldApply =
    !evidence || compareDateOnly(claim.service_date, evidence.evidence_date) > 0;

  if (!shouldApply) {
    await updateClaimProcessing(claim.id, "retained_history", client);
    return { ...claim, processing_status: "retained_history" };
  }

  const wasClosed = evidence?.status === "closed";
  await upsertGapEvidence(
    {
      tenant_id: claim.tenant_id,
      member_key: claim.golden_member_id,
      gap_code: claim.code,
      evidence_date: claim.service_date,
      evidence_source: "claim",
      evidence_received_date: claim.received_date,
      claim_id: claim.id,
      status: "closed",
    },
    client,
  );
  const nextGaps = gapsFromEvidence(
    await listEvidenceForMember(claim.tenant_id, claim.golden_member_id, client),
  );
  await updateMemberStatus(
    claim.tenant_id,
    claim.golden_member_id,
    computeMemberStatus(nextGaps),
    client,
  );
  await updateClaimProcessing(claim.id, "applied", client);
  if (!wasClosed) {
    await recordAuditEvent(
      {
        claimId: claim.id,
        eventType: "gap_closed",
        tenantId: claim.tenant_id,
        memberKey: claim.golden_member_id,
        gapCode: claim.code,
        evidenceDate: claim.service_date,
      },
      client,
    );
  }
  return { ...claim, processing_status: "applied" };
}
