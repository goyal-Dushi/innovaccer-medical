import { pool } from '../database.js';
import { archiveClaim, recordAuditEvent } from '../models/auditModel.js';
import { updateClaimProcessing } from '../models/claimModel.js';
import { computeMemberStatus, getMember, upsertMember } from '../models/memberModel.js';
import { getGapEvidence, upsertGapEvidence } from '../models/gapEvidenceModel.js';
import { getTenantConfig } from '../models/tenantConfigModel.js';
import { compareDateOnly } from '../utils/dates.js';
import type { ClaimRecord } from '../types.js';

function claimWinsTie(incoming: ClaimRecord, evidenceReceived: string | null, evidenceClaimId: string | null): boolean {
  if (!evidenceReceived || !evidenceClaimId) {
    return true;
  }
  const receivedCmp = compareDateOnly(incoming.received_date, evidenceReceived);
  if (receivedCmp > 0) {
    return true;
  }
  if (receivedCmp < 0) {
    return false;
  }
  return incoming.id < evidenceClaimId;
}

export async function applyClaim(claim: ClaimRecord): Promise<ClaimRecord> {
  if (claim.status !== 'linked' || !claim.golden_member_id || !claim.link_verified) {
    return claim;
  }

  if (claim.processing_status !== 'unprocessed') {
    return claim;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const member = await getMember(claim.tenant_id, claim.golden_member_id, client);
    if (!member) {
      await client.query('ROLLBACK');
      return claim;
    }

    const tenantConfig = await getTenantConfig(claim.tenant_id);
    const supported = tenantConfig.gaps.includes(claim.code) || ['CBP', 'COL-E'].includes(claim.code);
    const qualifies = claim.note === 'closes_gap' && supported;

    if (!qualifies) {
      await updateClaimProcessing(claim.id, 'informational', client);
      await recordAuditEvent(
        {
          claimId: claim.id,
          eventType: 'informational',
          tenantId: claim.tenant_id,
          memberKey: claim.golden_member_id,
          gapCode: claim.code,
          evidenceDate: claim.service_date,
        },
        client,
      );
      await client.query('COMMIT');
      return { ...claim, processing_status: 'informational' };
    }

    const evidence = await getGapEvidence(claim.tenant_id, claim.golden_member_id, claim.code, client);
    let shouldApply = true;
    if (evidence) {
      const cmp = compareDateOnly(claim.service_date, evidence.evidence_date);
      if (cmp < 0) {
        shouldApply = false;
      } else if (cmp === 0) {
        if (evidence.claim_id === claim.id) {
          shouldApply = false;
        } else if (member.gaps[claim.code] === 'closed' && evidence.evidence_source === 'claim') {
          shouldApply = claimWinsTie(claim, evidence.evidence_received_date, evidence.claim_id);
        } else {
          shouldApply = claimWinsTie(claim, evidence.evidence_received_date, evidence.claim_id);
        }
      }
    }

    if (!shouldApply) {
      await updateClaimProcessing(claim.id, 'retained_history', client);
      await archiveClaim(
        {
          ...claim,
          processing_status: 'retained_history',
        },
        client,
      );
      await recordAuditEvent(
        {
          claimId: claim.id,
          eventType: 'retained_history',
          tenantId: claim.tenant_id,
          memberKey: claim.golden_member_id,
          gapCode: claim.code,
          evidenceDate: claim.service_date,
        },
        client,
      );
      await client.query('COMMIT');
      return { ...claim, processing_status: 'retained_history' };
    }

    const nextGaps = { ...member.gaps, [claim.code]: 'closed' as const };
    await upsertMember(
      {
        ...member,
        gaps: nextGaps,
        status: computeMemberStatus(nextGaps),
      },
      client,
    );
    await upsertGapEvidence(
      {
        tenant_id: claim.tenant_id,
        member_key: claim.golden_member_id,
        gap_code: claim.code,
        evidence_date: claim.service_date,
        evidence_source: 'claim',
        evidence_received_date: claim.received_date,
        claim_id: claim.id,
      },
      client,
    );
    await updateClaimProcessing(claim.id, 'applied', client);
    await recordAuditEvent(
      {
        claimId: claim.id,
        eventType: 'gap_closed',
        tenantId: claim.tenant_id,
        memberKey: claim.golden_member_id,
        gapCode: claim.code,
        evidenceDate: claim.service_date,
      },
      client,
    );
    await client.query('COMMIT');
    return { ...claim, processing_status: 'applied' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
