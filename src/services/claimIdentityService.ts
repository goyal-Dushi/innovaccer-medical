import { pool } from '../database.js';
import { getMember } from '../models/memberModel.js';
import { getClaimById, updateClaimLink } from '../models/claimModel.js';
import { recordAuditEvent } from '../models/auditModel.js';
import { getTenantConfig, sourceSharesNamespace } from '../models/tenantConfigModel.js';
import { MESSAGES } from '../constants/messages.js';
import type { ClaimRecord } from '../types.js';

export async function verifyClaimIdentity(
  tenantId: string,
  claim: ClaimRecord,
): Promise<{ linked: boolean; goldenMemberId: string | null; reason?: string }> {
  const tenantConfig = await getTenantConfig(tenantId);
  if (!sourceSharesNamespace(tenantConfig, claim.source_id)) {
    return { linked: false, goldenMemberId: null, reason: 'untrusted_source' };
  }

  const member = await getMember(tenantId, claim.member_key);
  if (!member) {
    return { linked: false, goldenMemberId: null, reason: 'member_not_found' };
  }

  return { linked: true, goldenMemberId: member.member_key };
}

export async function linkClaimToGoldenMember(
  tenantId: string,
  claimId: string,
  goldenMemberId: string,
  linkedBy: 'auto' | 'manual',
): Promise<{ ok: true; claim: ClaimRecord; idempotent: boolean } | { ok: false; error: string }> {
  const claim = await getClaimById(claimId);
  if (!claim) {
    return { ok: false, error: MESSAGES.CLAIM_NOT_FOUND };
  }
  if (claim.tenant_id !== tenantId) {
    return { ok: false, error: MESSAGES.CROSS_TENANT_MAPPING };
  }
  if (!goldenMemberId) {
    return { ok: false, error: MESSAGES.AMBIGUOUS_MAPPING };
  }

  const member = await getMember(tenantId, goldenMemberId);
  if (!member) {
    const other = await pool.query(
      'SELECT tenant_id FROM members WHERE member_key = $1 AND tenant_id <> $2 LIMIT 1',
      [goldenMemberId, tenantId],
    );
    if ((other.rowCount ?? 0) > 0) {
      return { ok: false, error: MESSAGES.CROSS_TENANT_MAPPING };
    }
    return { ok: false, error: MESSAGES.MEMBER_NOT_FOUND };
  }

  if (claim.status === 'linked' && claim.golden_member_id === goldenMemberId) {
    return { ok: true, claim, idempotent: true };
  }
  if (claim.status === 'linked' && claim.golden_member_id && claim.golden_member_id !== goldenMemberId) {
    return { ok: false, error: MESSAGES.CONFLICTING_REMAP };
  }

  const linked = await updateClaimLink(claim.id, goldenMemberId, linkedBy);
  await recordAuditEvent({
    claimId: linked.id,
    eventType: 'linked',
    tenantId,
    memberKey: goldenMemberId,
  });
  return { ok: true, claim: linked, idempotent: false };
}
