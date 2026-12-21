import type { Response } from 'express';
import { MESSAGES } from '../constants/messages.js';
import type { TenantRequest } from '../middleware/tenant.js';
import { ensureTenantConfig } from '../models/tenantConfigModel.js';

export async function tenantConfigController(req: TenantRequest, res: Response): Promise<void> {
  const config = await ensureTenantConfig(req.tenantId as string);
  res.status(200).json({
    message: MESSAGES.TENANT_CONFIG_LOADED,
    tenant_id: req.tenantId,
    config,
  });
}
