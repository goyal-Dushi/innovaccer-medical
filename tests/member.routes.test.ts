import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { config } from '../src/config/index.js';
import { pool } from '../src/database.js';
import { getMember } from '../src/models/memberModel.js';
import { listOpenGapsForMember } from '../src/models/gapEvidenceModel.js';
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

describe('member routes', () => {
  it('does not let an older snapshot reopen a closed gap and keeps preferred_language', async () => {
    await importFixtures();
    const ingest = await request('POST', '/v1/claims/recent', {
      data: [{ member_key: 'SYN-M-626836', code: 'CBP', service_date: '2026-12-11', received_date: '2026-12-12', note: 'closes_gap' }],
    });
    await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings: [{ claim_id: ingest.body.data[0].id, golden_member_id: 'SYN-M-626836' }],
    });

    await request('POST', '/v1/bulk/members/import', {
      snapshot_date: '2026-12-10',
      data: [
        {
          member_key: 'SYN-M-626836',
          first_name: 'Stanley',
          last_name: 'Mayfield',
          preferred_language: '',
          open_gaps: ['CBP', 'COL-E'],
        },
      ],
    });
    const member = await getMember('HOSPITAL_A', 'SYN-M-626836');
    assert.equal(member?.version, 1);
    assert.equal(member?.gaps.CBP, 'closed');
    assert.equal(member?.preferred_language, 'zh');
  });

  it('keeps invalid rows from blocking valid rows and omits PHI from errors', async () => {
    const imported = await request('POST', '/v1/bulk/members/import', {
      snapshot_date: '2026-12-10',
      data: [
        { first_name: 'SecretName', last_name: 'Hidden', phone: '(909) 555-0199' },
        { member_key: 'SYN-M-VALID', first_name: 'Valid', last_name: 'Member', open_gaps: ['CBP'], outreach_opt_out: '' },
      ],
    });
    assert.equal(imported.body.imported, 1);
    assert.equal(imported.body.errors.length, 1);
    const serialized = JSON.stringify(imported.body.errors);
    assert.equal(serialized.includes('SecretName'), false);
    assert.equal(serialized.includes('555-0199'), false);

    const member = await getMember('HOSPITAL_A', 'SYN-M-VALID');
    assert.equal(member?.outreach_opt_out, null);
  });

  it('rejects outreach without tenant unless admin testing is enabled and paginates stably', async () => {
    await importFixtures();
    const rejected = await request('GET', '/v1/outreach?gap=CBP');
    assert.equal(rejected.status, 400);

    config.syntheticAdminTesting = true;
    const allowed = await request('GET', '/v1/outreach?gap=CBP&page=1&records=10');
    assert.equal(allowed.status, 200);
    const keys = allowed.body.data.map((row: { member_key: string }) => row.member_key);
    const sorted = [...allowed.body.data].sort((a: { risk_level: string; member_key: string }, b: { risk_level: string; member_key: string }) => {
      const rank: Record<string, number> = { 'Very High': 1, High: 2, Moderate: 3, Low: 4 };
      return (rank[a.risk_level] ?? 5) - (rank[b.risk_level] ?? 5) || a.member_key.localeCompare(b.member_key);
    });
    assert.deepEqual(keys, sorted.map((row: { member_key: string }) => row.member_key));
  });

  it('creates a new member version on mismatch and keeps totals and canonical v1', async () => {
    await importFixtures();
    const before = await pool.query(`SELECT config->>'total_members' AS total_members FROM tenant_config WHERE tenant_id = 'HOSPITAL_A'`);
    assert.equal(Number(before.rows[0].total_members), 14);

    const identical = await request('POST', '/v1/bulk/members/import', membersPage);
    assert.equal(identical.body.versions.every((row: { version: number; mismatched_keys: string[] }) => row.version === 1 && row.mismatched_keys.length === 0), true);

    const mismatched = await request('POST', '/v1/bulk/members/import', {
      snapshot_date: '2026-12-10',
      data: [
        {
          ...membersPage.data[0],
          first_name: 'Changed',
        },
      ],
    });
    assert.equal(mismatched.body.versions[0].version, 2);
    assert.equal(mismatched.body.versions[0].mismatched_keys.includes('first_name'), true);

    const versions = await pool.query(
      `SELECT COUNT(*)::int AS count FROM members WHERE tenant_id = 'HOSPITAL_A' AND member_key = $1`,
      [membersPage.data[0].member_key],
    );
    assert.equal(versions.rows[0].count, 2);

    const after = await pool.query(`SELECT config->>'total_members' AS total_members FROM tenant_config WHERE tenant_id = 'HOSPITAL_A'`);
    assert.equal(Number(after.rows[0].total_members), 14);

    const canonical = await getMember('HOSPITAL_A', membersPage.data[0].member_key);
    assert.equal(canonical?.version, 1);
    assert.equal(canonical?.first_name, membersPage.data[0].first_name);
  });

  it('merges member fields into version 1 and removes later versions', async () => {
    await importFixtures();
    await request('POST', '/v1/bulk/members/import', {
      snapshot_date: '2026-12-10',
      data: [
        {
          ...membersPage.data[0],
          first_name: 'Changed',
        },
      ],
    });

    const merged = await request('POST', '/v1/members/merge', {
      member_key: membersPage.data[0].member_key,
      first_name: 'Merged',
      last_name: membersPage.data[0].last_name,
      preferred_language: membersPage.data[0].preferred_language,
      open_gaps: membersPage.data[0].open_gaps,
    });
    assert.equal(merged.status, 200);
    assert.equal(merged.body.version, 1);

    const versions = await pool.query(
      `SELECT version, first_name FROM members WHERE tenant_id = 'HOSPITAL_A' AND member_key = $1 ORDER BY version`,
      [membersPage.data[0].member_key],
    );
    assert.equal(versions.rowCount, 1);
    assert.equal(versions.rows[0].version, 1);
    assert.equal(versions.rows[0].first_name, 'Merged');

    const canonical = await getMember('HOSPITAL_A', membersPage.data[0].member_key);
    assert.equal(canonical?.version, 1);
    assert.equal(canonical?.first_name, 'Merged');
  });

  it('reads member gap status from evidence and open gaps without joining members', async () => {
    await importFixtures();
    const gapsColumn = await pool.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'members' AND column_name = 'gaps'`,
    );
    assert.equal(gapsColumn.rowCount, 0);

    const member = await getMember('HOSPITAL_A', 'SYN-M-888465');
    const openGaps = await listOpenGapsForMember('HOSPITAL_A', 'SYN-M-888465');
    assert.deepEqual(
      openGaps.map((row) => row.gap_code).sort(),
      Object.entries(member?.gaps ?? {})
        .filter(([, status]) => status === 'open')
        .map(([code]) => code)
        .sort(),
    );
    assert.equal(openGaps.every((row) => row.status === 'open'), true);
  });

  it('queues large member imports on a worker and reports job status', async () => {
    config.memberSyncThreshold = 1;
    const queued = await request('POST', '/v1/bulk/members/import', {
      snapshot_date: '2026-12-10',
      data: [
        { member_key: 'SYN-M-JOB-1', first_name: 'Ada', last_name: 'Lee', open_gaps: ['CBP'] },
        { member_key: 'SYN-M-JOB-2', first_name: 'Ben', last_name: 'Ng', open_gaps: ['COL-E'] },
      ],
    });
    assert.equal(queued.status, 202);
    assert.equal(typeof queued.body.job_id, 'string');

    let job = await request('GET', `/v1/members/jobs/${queued.body.job_id}`);
    for (let i = 0; i < 40 && job.body.data?.status !== 'completed' && job.body.data?.status !== 'failed'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      job = await request('GET', `/v1/members/jobs/${queued.body.job_id}`);
    }
    assert.equal(job.status, 200);
    assert.equal(job.body.data.status, 'completed');
    assert.equal(job.body.data.processed, 2);
    const member = await getMember('HOSPITAL_A', 'SYN-M-JOB-1');
    assert.equal(member?.first_name, 'Ada');
  });

  it('measures p95 member lookup under 200ms and serves paginated GET members', async () => {
    await importFixtures();
    const listed = await request('GET', '/v1/members?page=1');
    assert.equal(listed.status, 200);
    assert.equal(listed.body.records, 10);
    assert.equal(listed.body.data.length, 10);
    assert.equal(listed.body.total, 14);
    assert.equal(listed.body.data[0].status, 'pending');

    const invalidRecords = await request('GET', '/v1/members?page=1&records=15');
    assert.equal(invalidRecords.body.records, 10);
    assert.equal(invalidRecords.body.data.length, 10);

    const pageSize50 = await request('GET', '/v1/members?page=1&records=50');
    assert.equal(pageSize50.body.records, 50);
    assert.equal(pageSize50.body.data.length, 14);

    const ordered = [...pageSize50.body.data].sort((
      a: { status: string; risk_level: string; enrollment_status: string; member_key: string },
      b: { status: string; risk_level: string; enrollment_status: string; member_key: string },
    ) => {
      const statusRank = (status: string) => (status === 'pending' ? 1 : 2);
      const risk: Record<string, number> = { 'Very High': 1, High: 2, Moderate: 3, Low: 4 };
      const enrollment: Record<string, number> = { active: 1, pending: 2, deceased: 3 };
      return statusRank(a.status) - statusRank(b.status)
        || (risk[a.risk_level] ?? 5) - (risk[b.risk_level] ?? 5)
        || (enrollment[a.enrollment_status] ?? 4) - (enrollment[b.enrollment_status] ?? 4)
        || a.member_key.localeCompare(b.member_key);
    });
    assert.deepEqual(
      pageSize50.body.data.map((row: { member_key: string }) => row.member_key),
      ordered.map((row: { member_key: string }) => row.member_key),
    );

    await request('POST', '/v1/bulk/members/import', {
      snapshot_date: '2026-12-10',
      data: [{ member_key: 'SYN-M-COMPLETE', first_name: 'Done', last_name: 'Member', open_gaps: [] }],
    });
    const lastPage = await request('GET', '/v1/members?page=1&records=50');
    assert.equal(lastPage.body.total, 15);
    assert.equal(lastPage.body.data.length, 15);
    assert.equal(lastPage.body.data.at(-1).member_key, 'SYN-M-COMPLETE');
    assert.equal(lastPage.body.data.at(-1).status, 'complete');

    const samples: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      const start = performance.now();
      await getMember('HOSPITAL_A', 'SYN-M-888465');
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.floor(samples.length * 0.95) - 1];
    assert.equal(p95 < 200, true);
  });

  it('applies outreach filters after fixture closures', async () => {
    await importFixtures();
    const ingest = await request('POST', '/v1/claims/recent', recentClaims);
    const mappings = ingest.body.data
      .filter((claim: { note: string }) => claim.note === 'closes_gap')
      .map((claim: { id: string; member_key: string }) => ({
        claim_id: claim.id,
        golden_member_id: claim.member_key,
      }));
    const confirmed = await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings,
    });
    assert.equal(confirmed.body.results.every((row: { success: boolean }) => row.success), true);

    const cbpOutreach = await request('GET', '/v1/outreach?gap=CBP&tenant_id=HOSPITAL_A&page=1&records=50');
    const coleOutreach = await request('GET', '/v1/outreach?gap=COL-E&tenant_id=HOSPITAL_A&page=1&records=50');
    assert.equal(cbpOutreach.body.total, 7);
    assert.equal(coleOutreach.body.total, 8);
    assert.equal(
      cbpOutreach.body.data.every(
        (row: { enrollment_status: string; outreach_opt_out: boolean; gap_status: string }) =>
          row.enrollment_status === 'active' && row.outreach_opt_out === false && row.gap_status === 'open',
      ),
      true,
    );
  });
});
