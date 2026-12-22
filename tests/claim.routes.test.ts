import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { config } from '../src/config/index.js';
import { pool } from '../src/database.js';
import { getMember } from '../src/models/memberModel.js';
import { toUtcDateOnly } from '../src/utils/dates.js';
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

describe('claim routes', () => {
  it('stores claims as drafts in manual mode and does not change gaps', async () => {
    await importFixtures();
    const beforeMember = await getMember('HOSPITAL_A', 'SYN-M-626836');
    const ingest = await request('POST', '/v1/claims/recent', recentClaims);
    assert.equal(ingest.status, 200);
    assert.equal(ingest.body.data.every((claim: { status: string }) => claim.status === 'draft'), true);

    const afterMember = await getMember('HOSPITAL_A', 'SYN-M-626836');
    assert.equal(afterMember?.gaps.CBP, beforeMember?.gaps.CBP);
    const drafts = await request('GET', '/v1/claims/drafts?page=1&records=50');
    assert.equal(drafts.body.total, 8);
    const configRow = await pool.query(`SELECT config->>'draft_claims' AS draft_claims FROM tenant_config WHERE tenant_id = 'HOSPITAL_A'`);
    assert.equal(Number(configRow.rows[0].draft_claims), 8);
  });

  it('links trusted identifiers in auto mode and applies qualifying closures', async () => {
    config.claimLinkingMode = 'auto';
    await importFixtures();
    const ingest = await request('POST', '/v1/claims/recent', {
      ...recentClaims,
      source_id: 'HOSPITAL_A',
    });
    assert.equal(ingest.status, 200);
    const member = await getMember('HOSPITAL_A', 'SYN-M-626836');
    assert.equal(member?.gaps.CBP, 'closed');
    assert.equal(member?.gaps['COL-E'], 'open');
  });

  it('confirms a correct manual mapping and rejects a repeat after golden_member_id is set', async () => {
    await importFixtures();
    const ingest = await request('POST', '/v1/claims/recent', recentClaims);
    const claim = ingest.body.data.find((row: { member_key: string; code: string }) => row.member_key === 'SYN-M-585062' && row.code === 'CBP');
    const first = await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings: [{ claim_id: claim.id, golden_member_id: 'SYN-M-585062' }],
    });
    assert.equal(first.body.results[0].success, true);
    const member = await getMember('HOSPITAL_A', 'SYN-M-585062');
    assert.equal(member?.gaps.CBP, 'closed');

    const second = await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings: [{ claim_id: claim.id, golden_member_id: 'SYN-M-585062' }],
    });
    assert.equal(second.body.results[0].success, false);
  });

  it('rejects cross-tenant mappings and reports bulk partial failures', async () => {
    await importFixtures();
    await request('POST', '/v1/bulk/members/import', {
      snapshot_date: '2026-12-10',
      data: [{ member_key: 'OTHER-1', first_name: 'Pat', last_name: 'Lee', open_gaps: ['CBP'] }],
    }, { 'x-tenant-id': 'HOSPITAL_B' });

    const ingest = await request('POST', '/v1/claims/recent', recentClaims);
    const claim = ingest.body.data[2];
    const result = await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings: [
        { claim_id: claim.id, golden_member_id: 'OTHER-1' },
        { claim_id: claim.id, golden_member_id: claim.member_key },
        { claim_id: 'not-a-claim', golden_member_id: claim.member_key },
      ],
    });
    assert.equal(result.body.results[0].success, false);
    assert.equal(result.body.results[1].success, true);
    assert.equal(result.body.results[2].success, false);
  });

  it('applies all qualifying fixture closures', async () => {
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

    const cbpOpen = await pool.query(`SELECT COUNT(*)::int AS count FROM member_gap_evidence WHERE tenant_id = 'HOSPITAL_A' AND gap_code = 'CBP' AND status = 'open'`);
    const coleOpen = await pool.query(`SELECT COUNT(*)::int AS count FROM member_gap_evidence WHERE tenant_id = 'HOSPITAL_A' AND gap_code = 'COL-E' AND status = 'open'`);
    assert.equal(cbpOpen.rows[0].count, 10);
    assert.equal(coleOpen.rows[0].count, 10);
  });

  it('does not let older claims or informational claims overwrite newer evidence', async () => {
    await importFixtures();
    const newer = await request('POST', '/v1/claims/recent', {
      source_id: 'HOSPITAL_A',
      data: [
        {
          member_key: 'SYN-M-626836',
          code: 'CBP',
          service_date: '2026-12-13',
          received_date: '2026-12-14',
          note: 'closes_gap',
        },
      ],
    });
    await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings: [{ claim_id: newer.body.data[0].id, golden_member_id: 'SYN-M-626836' }],
    });

    const older = await request('POST', '/v1/claims/recent', {
      source_id: 'HOSPITAL_A',
      data: [
        {
          member_key: 'SYN-M-626836',
          code: 'CBP',
          service_date: '2026-12-11',
          received_date: '2026-12-12',
          note: 'closes_gap',
        },
        {
          member_key: 'SYN-M-626836',
          code: 'FLU',
          service_date: '2026-12-20',
          received_date: '2026-12-21',
          note: 'informational',
        },
      ],
    });
    await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings: older.body.data.map((claim: { id: string }) => ({
        claim_id: claim.id,
        golden_member_id: 'SYN-M-626836',
      })),
    });

    const claims = await request('GET', '/v1/claims');
    const retained = claims.body.data.find((claim: { service_date: string; code: string }) => claim.code === 'CBP' && claim.service_date === '2026-12-11');
    const informational = claims.body.data.find((claim: { code: string }) => claim.code === 'FLU');
    assert.equal(retained.processing_status, 'retained_history');
    assert.equal(informational.processing_status, 'informational');
    const history = await pool.query(`SELECT to_regclass('public.claim_history') AS table_name`);
    assert.equal(history.rows[0].table_name, null);
    const member = await getMember('HOSPITAL_A', 'SYN-M-626836');
    assert.equal(member?.gaps.CBP, 'closed');
    assert.equal(member?.gaps['COL-E'], 'open');
  });

  it('applies a claim only when its service_date is the latest evidence and extracts UTC dates', async () => {
    assert.equal(toUtcDateOnly('2026-12-11T23:30:00-06:00'), '2026-12-12');
    await importFixtures();
    const first = await request('POST', '/v1/claims/recent', {
      data: [{ member_key: 'SYN-M-870608', code: 'CBP', service_date: '2026-12-11', received_date: '2026-12-12', note: 'closes_gap' }],
    });
    const second = await request('POST', '/v1/claims/recent', {
      data: [{ member_key: 'SYN-M-870608', code: 'CBP', service_date: '2026-12-11', received_date: '2026-12-13', note: 'closes_gap' }],
    });
    await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings: [{ claim_id: first.body.data[0].id, golden_member_id: 'SYN-M-870608' }],
    });
    await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings: [{ claim_id: second.body.data[0].id, golden_member_id: 'SYN-M-870608' }],
    });
    const evidence = await pool.query(
      `SELECT claim_id FROM member_gap_evidence WHERE tenant_id = 'HOSPITAL_A' AND member_key = 'SYN-M-870608' AND gap_code = 'CBP'`,
    );
    assert.equal(evidence.rows[0].claim_id, first.body.data[0].id);
    const claims = await request('GET', '/v1/claims');
    const laterSameDate = claims.body.data.find((claim: { id: string }) => claim.id === second.body.data[0].id);
    assert.equal(laterSameDate.status, 'linked');
  });

  it('audits only the claim that closed a member gap', async () => {
    await importFixtures();
    const ingest = await request('POST', '/v1/claims/recent', recentClaims);
    const mappings = ingest.body.data.map((claim: { id: string; member_key: string }) => ({
      claim_id: claim.id,
      golden_member_id: claim.member_key,
    }));
    await request('POST', '/v1/claims/confirm-mappings', {
      tenant_id: 'HOSPITAL_A',
      mappings,
    });

    const audits = await pool.query(`SELECT event_type, claim_id FROM claim_audit_events WHERE tenant_id = 'HOSPITAL_A'`);
    assert.equal(audits.rowCount, 4);
    assert.equal(audits.rows.every((row: { event_type: string }) => row.event_type === 'gap_closed'), true);
  });
});
