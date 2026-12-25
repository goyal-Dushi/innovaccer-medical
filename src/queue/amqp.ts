import amqp, {
  type Channel,
  type ChannelModel,
  type ConsumeMessage,
} from "amqplib";

export interface IngestQueueMessage {
  tenant_id: string;
  kind: "members" | "claims";
  chunk_index: number;
  bucket: string;
  key: string;
}

type MessageHandler = (
  message: IngestQueueMessage,
  raw: ConsumeMessage,
) => Promise<void>;

let connection: ChannelModel | null = null;
let channel: Channel | null = null;
let consumerTag: string | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let closing = false;
let activeHandler: MessageHandler | null = null;

function isTestContext(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT);
}

export function amqpUrl(): string {
  if (isTestContext()) {
    return process.env.STREAM_AMQP_URL?.trim() || "amqp://localhost:5672";
  }
  const url = process.env.STREAM_AMQP_URL?.trim();
  if (!url) {
    throw new Error("STREAM_AMQP_URL is required");
  }
  return url;
}

export function amqpQueueName(): string {
  if (isTestContext()) {
    return process.env.STREAM_AMQP_QUEUE?.trim() || "inno-queue-test";
  }
  return process.env.STREAM_AMQP_QUEUE?.trim() || "inno-queue";
}

export function amqpConfigured(): boolean {
  if (isTestContext()) {
    return true;
  }
  return Boolean(
    process.env.STREAM_AMQP_URL?.trim() &&
    process.env.STREAM_AMQP_QUEUE?.trim(),
  );
}

// establishing a connection to the AMQP server and creating a channel
async function ensureChannel(): Promise<Channel> {
  if (channel) {
    return channel;
  }

  connection = await amqp.connect(amqpUrl());
  connection.on("error", () => {
    // Reconnect is handled by the close listener.
  });
  connection.on("close", () => {
    channel = null;
    connection = null;
    consumerTag = null;
    if (!closing && activeHandler) {
      scheduleReconnect();
    }
  });

  channel = await connection.createChannel();
  // durable queue will survive a server restart
  await channel.assertQueue(amqpQueueName(), { durable: true });
  // broker will only send one message to the consumer at a time
  await channel.prefetch(1);
  return channel;
}

function scheduleReconnect(): void {
  if (reconnectTimer || closing) {
    return;
  }
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (activeHandler) {
      void startConsumer(activeHandler).catch(() => {
        scheduleReconnect();
      });
    }
  }, 1000);
}

export async function publishIngestMessage(
  message: IngestQueueMessage,
): Promise<void> {
  const current = await ensureChannel();
  const sent = current.sendToQueue(
    amqpQueueName(),
    Buffer.from(JSON.stringify(message)),
    {
      persistent: true,
      contentType: "application/json",
    },
  );
  if (!sent) {
    await new Promise<void>((resolve) =>
      current.once("drain", () => resolve()),
    );
  }
}

export async function startConsumer(handler: MessageHandler): Promise<void> {
  closing = false;
  activeHandler = handler;
  const current = await ensureChannel();
  if (consumerTag) {
    return;
  }

  const consumed = await current.consume(amqpQueueName(), (raw) => {
    if (!raw) {
      return;
    }
    void (async () => {
      try {
        // s3 data key fetched from queue
        const parsed = JSON.parse(
          raw.content.toString("utf8"),
        ) as IngestQueueMessage;
        await handler(parsed, raw);
      } catch {
        current.nack(raw, false, false);
      }
    })();
  });
  consumerTag = consumed.consumerTag;
}

export function ackMessage(raw: ConsumeMessage): void {
  channel?.ack(raw);
}

export function nackMessage(raw: ConsumeMessage, requeue = true): void {
  channel?.nack(raw, false, requeue);
}

export async function purgeQueue(): Promise<void> {
  const current = await ensureChannel();
  await current.purgeQueue(amqpQueueName());
}

export async function queueMessageCount(): Promise<number> {
  const current = await ensureChannel();
  const status = await current.checkQueue(amqpQueueName());
  return status.messageCount;
}

export async function closeAmqp(): Promise<void> {
  closing = true;
  activeHandler = null;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (channel && consumerTag) {
    try {
      await channel.cancel(consumerTag);
    } catch {
      // Channel may already be closed.
    }
  }
  consumerTag = null;
  if (channel) {
    try {
      await channel.close();
    } catch {
      // Ignore close races during shutdown.
    }
  }
  channel = null;
  if (connection) {
    try {
      await connection.close();
    } catch {
      // Ignore close races during shutdown.
    }
  }
  connection = null;
}
