import type { ConsumeMessage } from "amqplib";
import {
  ackMessage,
  nackMessage,
  startConsumer,
  type IngestQueueMessage,
} from "../queue/amqp.js";
import { postLocalJson } from "./localIngestClient.js";
import { deleteJson, getJson } from "./s3IngestStore.js";

let ingestBaseUrl = "";

export function setIngestBaseUrl(url: string): void {
  ingestBaseUrl = url.replace(/\/$/, "");
}

export function getIngestBaseUrl(): string {
  return ingestBaseUrl;
}

function routeForKind(kind: IngestQueueMessage["kind"]): string {
  return kind === "claims" ? "/v1/claims/recent" : "/v1/bulk/members/import";
}

function withQueuePayload(payload: unknown): Record<string, unknown> {
  const body =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? { ...payload }
      : { data: payload };

  return {
    ...body,
    fromQueue: true,
  };
}

// validationg the message consumed from queue for further processing
function isIngestMessage(value: unknown): value is IngestQueueMessage {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.tenant_id === "string" &&
    (record.kind === "members" || record.kind === "claims") &&
    typeof record.chunk_index === "number" &&
    typeof record.bucket === "string" &&
    typeof record.key === "string"
  );
}

export async function processIngestMessage(
  message: IngestQueueMessage,
  raw: ConsumeMessage, // only to requeue the message back to the queue on any failure
): Promise<void> {
  if (!isIngestMessage(message) || !ingestBaseUrl) {
    // requeue the raw message
    nackMessage(raw, false);
    return;
  }

  try {
    const fetched = await getJson(message.bucket, message.key);
    const payload = withQueuePayload(fetched);
    const route = routeForKind(message.kind);

    const result = await postLocalJson(
      ingestBaseUrl,
      route,
      message.tenant_id,
      payload,
    );
    if (result.status !== 200) {
      throw new Error("Local ingest did not complete");
    }

    await deleteJson(message.bucket, message.key);
    ackMessage(raw);
  } catch {
    // requeue raw message back to the queue on any failure
    nackMessage(raw, true);
  }
}

export async function startIngestConsumer(): Promise<void> {
  await startConsumer(processIngestMessage);
}
