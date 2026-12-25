export type ClaimLinkingMode = "auto" | "manual";

function parseBooleanFlag(value: string | undefined): boolean {
  return value === "true" || value === "1";
}

function isDevelopmentEnv(): boolean {
  if (process.env.NODE_TEST_CONTEXT) {
    return true;
  }
  return process.env.NODE_ENV?.trim() === "development";
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/$/, "");
}

export function resolveBaseUrl(): string {
  const configured = process.env.BASE_URL?.trim();
  if (configured) {
    return trimTrailingSlash(configured);
  }
  if (isDevelopmentEnv()) {
    return `http://localhost:${process.env.PORT ?? 3000}`;
  }
  return "https://innovaccer-medical.onrender.com";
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
  s3BucketName: process.env.S3_BUCKET_NAME || "",
  awsRegion: process.env.AWS_REGION || "ap-south-1",
  get baseUrl(): string {
    return resolveBaseUrl();
  },
};
