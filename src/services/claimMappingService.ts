import { pool } from "../database.js";
import { MESSAGES } from "../constants/messages.js";
import { applyClaim } from "./claimApplicationService.js";
import { linkClaimToGoldenMember } from "./claimIdentityService.js";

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

function isSerializationFailure(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: string }).code === "40001",
  );
}

export async function linkAndApplyClaim(
  tenantId: string,
  claimId: string,
  goldenMemberId: string,
  linkedBy: "auto" | "manual",
  requireUnlinked = false,
): Promise<
  | { ok: true; claim: import("../types.js").ClaimRecord; idempotent: boolean }
  | { ok: false; error: string }
> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE");
      const linked = await linkClaimToGoldenMember(
        tenantId,
        claimId,
        goldenMemberId,
        linkedBy,
        { client, requireUnlinked },
      );
      if (!linked.ok) {
        await client.query("ROLLBACK");
        return linked;
      }

      const applied = await applyClaim(linked.claim, client);
      await client.query("COMMIT");
      return { ok: true, claim: applied, idempotent: linked.idempotent };
    } catch (error) {
      await client.query("ROLLBACK");
      if (isSerializationFailure(error) && attempt < 2) {
        continue;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  return { ok: false, error: MESSAGES.INTERNAL_ERROR };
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

    try {
      const linked = await linkAndApplyClaim(
        tenantId,
        claimId,
        goldenMemberId,
        "manual",
        true,
      );
      if (!linked.ok) {
        results.push({
          claim_id: claimId,
          golden_member_id: goldenMemberId,
          success: false,
          error: linked.error,
        });
        continue;
      }

      results.push({
        claim_id: claimId,
        golden_member_id: goldenMemberId,
        success: true,
        message: MESSAGES.MAPPING_LINKED,
      });
    } catch {
      results.push({
        claim_id: claimId,
        golden_member_id: goldenMemberId,
        success: false,
        error: MESSAGES.INTERNAL_ERROR,
      });
    }
  }

  return { results };
}
