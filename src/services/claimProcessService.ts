import { config } from "../config/index.js";
import { ingestClaims } from "./claimIngestService.js";
import { verifyClaimIdentity } from "./claimIdentityService.js";
import { linkAndApplyClaim } from "./claimMappingService.js";
import type { ClaimRecord, RowError } from "../types.js";

export async function processIngestedClaims(
  tenantId: string,
  claims: ClaimRecord[],
): Promise<ClaimRecord[]> {
  const processed: ClaimRecord[] = [];

  for (const claim of claims) {
    if (config.claimLinkingMode !== "auto") {
      processed.push(claim);
      continue;
    }

    const identity = await verifyClaimIdentity(tenantId, claim);
    if (!identity.linked || !identity.goldenMemberId) {
      processed.push(claim);
      continue;
    }

    const linked = await linkAndApplyClaim(
      tenantId,
      claim.id,
      identity.goldenMemberId,
      "auto",
    );
    if (!linked.ok) {
      processed.push(claim);
      continue;
    }

    processed.push(linked.claim);
  }

  return processed;
}

export async function processClaimsPayload(
  tenantId: string,
  body: unknown,
): Promise<{ claims: ClaimRecord[]; errors: RowError[] }> {
  const ingested = await ingestClaims(tenantId, body);
  const claims = await processIngestedClaims(tenantId, ingested.claims);
  return { claims, errors: ingested.errors };
}
