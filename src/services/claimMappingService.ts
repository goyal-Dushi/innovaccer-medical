import { pool } from '../database.js';
import { MESSAGES } from '../constants/messages.js';
import { applyClaim } from './claimApplicationService.js';
import { linkClaimToGoldenMember } from './claimIdentityService.js';

export interface MappingInput {
  claim_id?: string;
  golden_member_id?: string;
}

export interface MappingResult {
  claim_id?: string;
  golden_member_id?: string;
  success: boolean;
  error?: string;
  message?: string;
}

export async function confirmMappings(
  tenantId: string,
  mappings: MappingInput[],
): Promise<{ results: MappingResult[] }> {
  const results: MappingResult[] = [];

  for (const mapping of mappings) {
    const claimId = mapping.claim_id?.trim();
    const goldenMemberId = mapping.golden_member_id?.trim();

    if (!claimId || !goldenMemberId) {
      results.push({
        claim_id: claimId,
        golden_member_id: goldenMemberId,
        success: false,
        error: MESSAGES.AMBIGUOUS_MAPPING,
      });
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const linked = await linkClaimToGoldenMember(tenantId, claimId, goldenMemberId, 'manual');
      if (!linked.ok) {
        await client.query('ROLLBACK');
        results.push({
          claim_id: claimId,
          golden_member_id: goldenMemberId,
          success: false,
          error: linked.error,
        });
        continue;
      }

      await applyClaim(linked.claim);
      await client.query('COMMIT');
      results.push({
        claim_id: claimId,
        golden_member_id: goldenMemberId,
        success: true,
        message: linked.idempotent ? MESSAGES.MAPPING_IDEMPOTENT : MESSAGES.MAPPING_LINKED,
      });
    } catch {
      await client.query('ROLLBACK');
      results.push({
        claim_id: claimId,
        golden_member_id: goldenMemberId,
        success: false,
        error: MESSAGES.INTERNAL_ERROR,
      });
    } finally {
      client.release();
    }
  }

  return { results };
}
