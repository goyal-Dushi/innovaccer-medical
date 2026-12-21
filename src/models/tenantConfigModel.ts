import { pool } from '../database.js';
import type { TenantConfig } from '../types.js';

const EMPTY_CONFIG: TenantConfig = { gaps: [], sources: {} };

export async function getTenantConfig(tenantId: string): Promise<TenantConfig> {
  const result = await pool.query<{ config: TenantConfig }>(
    'SELECT config FROM tenant_config WHERE tenant_id = $1',
    [tenantId],
  );

  if (result.rowCount === 0) {
    return { ...EMPTY_CONFIG, sources: {} };
  }

  const config = result.rows[0].config ?? EMPTY_CONFIG;
  return {
    gaps: Array.isArray(config.gaps) ? config.gaps : [],
    sources: config.sources ?? {},
  };
}

export async function ensureTenantConfig(tenantId: string): Promise<TenantConfig> {
  await pool.query(
    `INSERT INTO tenant_config (tenant_id, config)
     VALUES ($1, '{"gaps":[],"sources":{}}'::jsonb)
     ON CONFLICT (tenant_id) DO NOTHING`,
    [tenantId],
  );
  return getTenantConfig(tenantId);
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

export function sourceSharesNamespace(config: TenantConfig, sourceId: string): boolean {
  return config.sources?.[sourceId]?.shared_member_namespace === true;
}
