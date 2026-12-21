export type ClaimLinkingMode = 'auto' | 'manual';

function parseClaimLinkingMode(value: string | undefined): ClaimLinkingMode {
  if (value === 'auto' || value === 'manual') {
    return value;
  }
  return 'manual';
}

function parseBooleanFlag(value: string | undefined): boolean {
  return value === 'true' || value === '1';
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  defaultTenantId: 'HOSPITAL_A',
  claimLinkingMode: parseClaimLinkingMode(process.env.CLAIM_LINKING_MODE),
  syntheticAdminTesting: parseBooleanFlag(process.env.SYNTHETIC_ADMIN_TESTING),
  claimSyncThreshold: 100,
  supportedOutreachGaps: ['CBP', 'COL-E'] as const,
  allowedPageSizes: [10, 20, 50] as const,
  defaultPageSize: 50,
};
