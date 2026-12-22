import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { pool } from '../src/database.js';
import {
  importFixtures,
  membersPage,
  recentClaims,
  request,
  resetDb,
  resetTestConfig,
  startTestServer,
  stopTestServer,
} from './helpers.js';

const membersPage1 = JSON.parse(fs.readFileSync(path.join('data-src', 'members_page_1.json'), 'utf8'));
const membersPage2 = JSON.parse(fs.readFileSync(path.join('data-src', 'members_page_2.json'), 'utf8'));

let mockServer: http.Server | undefined;
let mockBaseUrl = '';
let lastHeaders: http.IncomingHttpHeaders = {};
let lastUrl = '';
let memberPages: Record<string, unknown> = { '1': membersPage };

function startMockProvider(): Promise<void> {
  mockServer = http.createServer((req, res) => {
    lastHeaders = req.headers;
    lastUrl = req.url ?? '';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.setHeader('content-type', 'application/json');

    if (url.pathname === '/v1/members') {
      const page = url.searchParams.get('page') ?? '1';
      const payload = memberPages[page];
      if (!payload) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'page not found' }));
        return;
      }
      res.end(JSON.stringify(payload));
      return;
    }

    if (url.pathname === '/v1/claims/recent') {
      res.end(JSON.stringify(recentClaims));
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });

  return new Promise((resolve, reject) => {
    mockServer?.listen(0, '127.0.0.1', () => {
      const address = mockServer?.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to bind mock provider'));
        return;
      }
      mockBaseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
}

function stopMockProvider(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!mockServer) {
      resolve();
      return;
    }
    mockServer.close((error) => (error ? reject(error) : resolve()));
  });
}

before(async () => {
  await startTestServer();
  await startMockProvider();
});

beforeEach(async () => {
  resetTestConfig();
  await resetDb();
  lastHeaders = {};
  lastUrl = '';
  memberPages = { '1': membersPage };
});

after(async () => {
  await stopMockProvider();
  await stopTestServer();
});

describe('sync routes', () => {
  it('rejects sync requests without url or token', async () => {
    const members = await request('POST', '/v1/sync/members/1', { url: `${mockBaseUrl}/v1/members` });
    const claims = await request('POST', '/v1/sync/claims', { token: 'test-token' });
    assert.equal(members.status, 400);
    assert.equal(claims.status, 400);
  });

  it('fetches members from a third-party API and imports them', async () => {
    const synced = await request('POST', '/v1/sync/members/1', {
      url: `${mockBaseUrl}/v1/members`,
      token: 'member-token',
      headers: { 'x-provider-id': 'bluegrass' },
    });
    assert.equal(synced.status, 200);
    assert.equal(synced.body.page, 1);
    assert.equal(lastUrl, '/v1/members?page=1');
    assert.equal(lastHeaders.authorization, 'Bearer member-token');
    assert.equal(lastHeaders['x-provider-id'], 'bluegrass');

    const members = await pool.query(
      `SELECT COUNT(DISTINCT member_key)::int AS count FROM members WHERE tenant_id = 'HOSPITAL_A'`,
    );
    assert.equal(members.rows[0].count, 14);
  });

  it('fetches the requested third-party member page', async () => {
    memberPages = { '1': membersPage1, '2': membersPage2 };
    const synced = await request('POST', '/v1/sync/members/2', {
      url: `${mockBaseUrl}/v1/members`,
      token: 'member-token',
    });
    assert.equal(synced.status, 200);
    assert.equal(synced.body.page, 2);
    assert.equal(lastUrl, '/v1/members?page=2');

    const members = await pool.query(
      `SELECT COUNT(DISTINCT member_key)::int AS count FROM members WHERE tenant_id = 'HOSPITAL_A'`,
    );
    assert.equal(members.rows[0].count, 12);
  });

  it('fetches recent claims from a third-party API and stores drafts', async () => {
    await importFixtures();
    const synced = await request('POST', '/v1/sync/claims', {
      url: `${mockBaseUrl}/v1/claims/recent`,
      token: 'claim-token',
      headers: { 'x-provider-id': 'bluegrass' },
    });
    assert.equal(synced.status, 200);
    assert.equal(lastHeaders.authorization, 'Bearer claim-token');
    assert.equal(lastHeaders['x-provider-id'], 'bluegrass');
    assert.equal(synced.body.result.data.every((claim: { status: string }) => claim.status === 'draft'), true);

    const drafts = await request('GET', '/v1/claims/drafts?page=1&records=50');
    assert.equal(drafts.body.total, 8);
  });
});
