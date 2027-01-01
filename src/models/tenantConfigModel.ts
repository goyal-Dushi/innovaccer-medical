import type { PoolClient } from 'pg';
import { pool } from '../database.js';
import type { TenantConfig } from '../types.js';

const EMPTY_CONFIG: TenantConfig = {
  gaps: [],
  sources: {},
  total_members: 0,
  draft_claims: 0,
};

function mapConfig(config: Partial<TenantConfig> | null | undefined): TenantConfig {
  return {
    gaps: Array.isArray(config?.gaps) ? config.gaps : [],
    sources: config?.sources ?? {},
    total_members: Number(config?.total_members ?? 0),
    draft_claims: Number(config?.draft_claims ?? 0),
  };
}

export async function getTenantConfig(
  tenantId: string,
  client: PoolClient | typeof pool = pool,
): Promise<TenantConfig> {
  const result = await client.query<{ config: TenantConfig }>(
    'SELECT config FROM tenant_config WHERE tenant_id = $1',
    [tenantId],
  );

  if (result.rowCount === 0) {
    return { ...EMPTY_CONFIG, sources: {} };
  }

  return mapConfig(result.rows[0].config);
}

export async function ensureTenantConfig(tenantId: string): Promise<TenantConfig> {
  await pool.query(
    `INSERT INTO tenant_config (tenant_id, config)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [tenantId, JSON.stringify(EMPTY_CONFIG)],
  );

  const current = await pool.query<{ config: TenantConfig }>(
    'SELECT config FROM tenant_config WHERE tenant_id = $1',
    [tenantId],
  );
  const raw = (current.rows[0]?.config ?? {}) as Partial<TenantConfig>;
  const next: TenantConfig = {
    gaps: Array.isArray(raw.gaps) ? raw.gaps : [],
    sources: raw.sources ?? {},
    total_members: Number(
      raw.total_members ??
        (
          await pool.query<{ count: string }>(
            'SELECT COUNT(DISTINCT member_key)::text AS count FROM members WHERE tenant_id = $1',
            [tenantId],
          )
        ).rows[0]?.count ??
        0,
    ),
    draft_claims: Number(
      raw.draft_claims ??
        (
          await pool.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count FROM claims WHERE tenant_id = $1 AND status = 'draft'`,
            [tenantId],
          )
        ).rows[0]?.count ??
        0,
    ),
  };

  if (
    raw.total_members === undefined ||
    raw.draft_claims === undefined ||
    !Array.isArray(raw.gaps) ||
    raw.sources === undefined
  ) {
    await pool.query(
      `UPDATE tenant_config
       SET config = $2::jsonb,
           updated_at = now()
       WHERE tenant_id = $1`,
      [tenantId, JSON.stringify(next)],
    );
  }

  return next;
}

export async function recordTenantSource(tenantId: string, sourceId: string): Promise<void> {
  await pool.query(
    `UPDATE tenant_config
     SET config = jsonb_set(
           config,
           '{sources}',
           COALESCE(config->'sources', '{}'::jsonb) || jsonb_build_object(
             $2::text,
             jsonb_build_object('shared_member_namespace', $3::boolean)
           ),
           true
         ),
         updated_at = now()
     WHERE tenant_id = $1`,
    [tenantId, sourceId, sourceId === tenantId],
  );
}

export async function updateTenantGaps(tenantId: string, gaps: string[]): Promise<void> {
  await pool.query(
    `UPDATE tenant_config
     SET config = jsonb_set(config, '{gaps}', $2::jsonb, true),
         updated_at = now()
     WHERE tenant_id = $1`,
    [tenantId, JSON.stringify(gaps)],
  );
}

export async function applyImportTenantConfig(
  tenantId: string,
  input: { newMemberCount: number; gaps?: string[] },
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  if (input.newMemberCount === 0 && !input.gaps) {
    return;
  }

  await client.query(
    `UPDATE tenant_config
     SET config = jsonb_set(
           CASE
             WHEN $3::jsonb IS NULL THEN config
             ELSE jsonb_set(config, '{gaps}', $3::jsonb, true)
           END,
           '{total_members}',
           to_jsonb(COALESCE((config->>'total_members')::int, 0) + $2::int),
           true
         ),
         updated_at = now()
     WHERE tenant_id = $1`,
    [tenantId, input.newMemberCount, input.gaps ? JSON.stringify(input.gaps) : null],
  );
}

export async function incrementTotalMembers(
  tenantId: string,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `UPDATE tenant_config
     SET config = jsonb_set(
           config,
           '{total_members}',
           to_jsonb(COALESCE((config->>'total_members')::int, 0) + 1),
           true
         ),
         updated_at = now()
     WHERE tenant_id = $1`,
    [tenantId],
  );
}

export async function adjustDraftClaims(
  tenantId: string,
  delta: number,
  client: PoolClient | typeof pool = pool,
): Promise<void> {
  await client.query(
    `UPDATE tenant_config
     SET config = jsonb_set(
           config,
           '{draft_claims}',
           to_jsonb(GREATEST(COALESCE((config->>'draft_claims')::int, 0) + $2, 0)),
           true
         ),
         updated_at = now()
     WHERE tenant_id = $1`,
    [tenantId, delta],
  );
}

export function sourceSharesNamespace(config: TenantConfig, sourceId: string): boolean {
  return config.sources?.[sourceId]?.shared_member_namespace === true;
}
