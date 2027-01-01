import fs from "node:fs";
import path from "node:path";
import { Pool, types, type PoolConfig } from "pg";

types.setTypeParser(1082, (value) => value);

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function loadEnvFile(): void {
  const filePath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(filePath)) {
    return;
  }

  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const separator = trimmed.indexOf("=");
    if (separator < 1) {
      continue;
    }
    const key = trimmed.slice(0, separator).trim();
    const value = stripQuotes(trimmed.slice(separator + 1).trim());
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

if (!process.env.NODE_TEST_CONTEXT) {
  loadEnvFile();
}

const defaultConfig = {
  host: "localhost",
  port: 5432,
  user: "postgres",
  password: "postgres",
  database: "postgres",
};

function isDevelopmentMode(): boolean {
  if (process.env.NODE_TEST_CONTEXT) {
    return true;
  }

  const nodeEnv = process.env.NODE_ENV?.trim();
  if (nodeEnv) {
    return nodeEnv === "development";
  }

  return false;
}

function usesNeon(connectionString: string | undefined): boolean {
  return Boolean(
    connectionString &&
    (connectionString.includes("neon.tech") ||
      connectionString.includes("sslmode=require")),
  );
}

function localPoolConfig(): PoolConfig {
  return {
    host: process.env.PGHOST ?? defaultConfig.host,
    port: 5432,
    user: process.env.PGUSER ?? defaultConfig.user,
    password: process.env.PGPASSWORD ?? defaultConfig.password,
    database: process.env.PGDATABASE ?? defaultConfig.database,
  };
}

function neonPoolConfig(connectionString: string | undefined): PoolConfig {
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is required when NODE_ENV is not development",
    );
  }

  return {
    connectionString,
    ssl: usesNeon(connectionString) ? { rejectUnauthorized: false } : undefined,
  };
}

function poolConfig(connectionString: string | undefined): PoolConfig {
  return isDevelopmentMode()
    ? localPoolConfig()
    : neonPoolConfig(connectionString);
}

export const pool = new Pool({
  ...poolConfig(process.env.DATABASE_URL),
  application_name: "innovaccer-medical-api",
  max: 50,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
});

const migrationUrl =
  process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
export const migrationPool =
  !isDevelopmentMode() &&
  migrationUrl &&
  migrationUrl !== process.env.DATABASE_URL
    ? new Pool(neonPoolConfig(migrationUrl))
    : pool;

export async function connectDatabase(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("SELECT 1");
  } finally {
    client.release();
  }
}
