import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { config } from '../src/config/index.js';
import { connectDatabase, pool } from '../src/database.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  importFixtures,
  recentClaims,
  request,
  resetDb,
  resetTestConfig,
  startTestServer,
  stopTestServer,
} from './helpers.js';

before(async () => {
  await startTestServer();
});

beforeEach(async () => {
  resetTestConfig();
  await resetDb();
});

after(async () => {
  await stopTestServer();
});

describe('tenant config routes', () => {
  it('connects to the database and applies migrations', async () => {
    await connectDatabase();
    const ping = await pool.query('SELECT 1 AS ok');
    assert.equal(ping.rows[0].ok, 1);
    await runMigrations();
  });

  it('returns HOSPITAL_A tenant config after the first tenant lookup', async () => {
    const response = await request('GET', '/v1/tenant/config');
    assert.equal(response.status, 200);
    assert.equal(response.body.tenant_id, 'HOSPITAL_A');
    assert.deepEqual(response.body.config.gaps, []);
    assert.deepEqual(response.body.config.sources, {});
    assert.equal(response.body.config.total_members, 0);
    assert.equal(response.body.config.draft_claims, 0);
  });

  it('updates tenant totals after member import and claim ingest', async () => {
    await importFixtures();
    await request('POST', '/v1/claims/recent', recentClaims);

    const response = await request('GET', '/v1/tenant/config');
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.config.gaps, ['CBP', 'COL-E']);
    assert.equal(response.body.config.total_members, 14);
    assert.equal(response.body.config.draft_claims, 8);
  });

  it('records trusted HOSPITAL_A source after auto claim ingest', async () => {
    config.claimLinkingMode = 'auto';
    await importFixtures();
    const ingest = await request('POST', '/v1/claims/recent', {
      ...recentClaims,
      source_id: 'HOSPITAL_A',
    });
    assert.equal(ingest.status, 200);

    const response = await request('GET', '/v1/tenant/config');
    assert.equal(response.status, 200);
    assert.equal(response.body.config.sources.HOSPITAL_A.shared_member_namespace, true);
    assert.equal(response.body.config.total_members, 14);
    assert.equal(response.body.config.draft_claims, 0);
  });
});
