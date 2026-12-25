import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export type IngestKind = "members" | "claims";

const memoryStore = new Map<string, Buffer>();
let s3Client: S3Client | null = null;

function isTestContext(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT);
}

export function ingestBucketName(): string {
  const bucket = process.env.S3_BUCKET_NAME?.trim();
  if (bucket) {
    return bucket;
  }
  if (isTestContext()) {
    return "inno-test-bucket";
  }
  throw new Error("S3_BUCKET_NAME is required");
}

export function s3Configured(): boolean {
  if (isTestContext()) {
    return true;
  }
  return Boolean(process.env.S3_BUCKET_NAME?.trim());
}

export function ingestObjectKey(
  tenantId: string,
  kind: IngestKind,
  chunkIndex: number,
  fetchId: string,
): string {
  return `${tenantId.toLowerCase()}/${kind}/${chunkIndex}/${fetchId}.json`;
}

function client(): S3Client {
  if (!s3Client) {
    s3Client = new S3Client({
      region: process.env.AWS_REGION?.trim() || "ap-south-1",
    });
  }
  return s3Client;
}

function memoryKey(bucket: string, key: string): string {
  return `${bucket}/${key}`;
}

export async function putJson(
  bucket: string,
  key: string,
  payload: unknown,
): Promise<void> {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  if (isTestContext()) {
    memoryStore.set(memoryKey(bucket, key), body);
    return;
  }

  await client().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: "application/json",
    }),
  );
}

export async function getJson(bucket: string, key: string): Promise<unknown> {
  if (isTestContext()) {
    const stored = memoryStore.get(memoryKey(bucket, key));
    if (!stored) {
      throw new Error("Ingest object not found");
    }
    return JSON.parse(stored.toString("utf8"));
  }

  const response = await client().send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    }),
  );
  if (!response.Body) {
    throw new Error("Ingest object body is empty");
  }
  const text = await response.Body.transformToString();
  return JSON.parse(text);
}

export async function deleteJson(bucket: string, key: string): Promise<void> {
  if (isTestContext()) {
    memoryStore.delete(memoryKey(bucket, key));
    return;
  }

  await client().send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: key,
    }),
  );
}

export function hasIngestObject(bucket: string, key: string): boolean {
  return memoryStore.has(memoryKey(bucket, key));
}

export function resetIngestStore(): void {
  memoryStore.clear();
}
