import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createApp } from '../src/index.js';
import { config } from '../src/config/index.js';
import { connectDatabase, migrationPool, pool } from '../src/database.js';
import { runMigrations } from '../src/db/migrate.js';

export const membersPage = JSON.parse(fs.readFileSync(path.join('data-src', 'members_page.json'), 'utf8'));
export const recentClaims = JSON.parse(fs.readFileSync(path.join('data-src', 'recent_claims.json'), 'utf8'));

let server: http.Server | undefined;
let baseUrl = '';

export async function resetDb(): Promise<void> {
  await pool.query(`
    TRUNCATE claim_audit_events, claims, member_gap_evidence, members, claim_jobs, member_jobs, tenant_config
    RESTART IDENTITY CASCADE
  `);
}

export function resetTestConfig(): void {
  config.claimLinkingMode = 'manual';
  config.syntheticAdminTesting = false;
  config.memberSyncThreshold = 100;
  config.claimSyncThreshold = 100;
}

export async function request(method: string, url: string, body?: unknown, headers?: Record<string, string>) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(headers ?? {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
  };
}

export async function importFixtures(): Promise<void> {
  await request('POST', '/v1/bulk/members/import', membersPage);
}

export async function startTestServer(): Promise<void> {
  await connectDatabase();
  await runMigrations();
  const app = createApp();
  server = app.listen(0);
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
}

export async function stopTestServer(): Promise<void> {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => (error ? reject(error) : resolve()));
    });
    server = undefined;
  }
  await pool.end();
  if (migrationPool !== pool) {
    await migrationPool.end();
  }
}
