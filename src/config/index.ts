export type ClaimLinkingMode = "auto" | "manual";

function parseBooleanFlag(value: string | undefined): boolean {
  return value === "true" || value === "1";
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  defaultTenantId: "HOSPITAL_A",
  claimLinkingMode: process.env.CLAIM_LINKING_MODE || "manual",
  syntheticAdminTesting: parseBooleanFlag(process.env.SYNTHETIC_ADMIN_TESTING),
  claimSyncThreshold: process.env.CLAIM_SYNC_THRESHOLD || 100,
  memberSyncThreshold: process.env.MEMBER_SYNC_THRESHOLD || 100,
  supportedOutreachGaps: ["CBP", "COL-E"] as const,
  allowedPageSizes: [10, 20, 50] as const,
  defaultPageSize: 50,
};
