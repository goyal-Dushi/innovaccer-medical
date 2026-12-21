import { config } from '../config/index.js';
import { ingestClaims } from './claimIngestService.js';
import { linkClaimToGoldenMember, verifyClaimIdentity } from './claimIdentityService.js';
import { applyClaim } from './claimApplicationService.js';
import type { ClaimRecord, RowError } from '../types.js';

export async function processIngestedClaims(
  tenantId: string,
  claims: ClaimRecord[],
): Promise<ClaimRecord[]> {
  const processed: ClaimRecord[] = [];

  for (const claim of claims) {
    if (config.claimLinkingMode !== 'auto') {
      processed.push(claim);
      continue;
    }

    const identity = await verifyClaimIdentity(tenantId, claim);
    if (!identity.linked || !identity.goldenMemberId) {
      processed.push(claim);
      continue;
    }

    const linked = await linkClaimToGoldenMember(tenantId, claim.id, identity.goldenMemberId, 'auto');
    if (!linked.ok) {
      processed.push(claim);
      continue;
    }

    processed.push(await applyClaim(linked.claim));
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
