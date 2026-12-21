import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/index.js';
import { MESSAGES } from '../constants/messages.js';

export interface TenantRequest extends Request {
  tenantId?: string;
}

function firstString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') {
    return value.trim();
  }
  if (Array.isArray(value) && typeof value[0] === 'string' && value[0].trim() !== '') {
    return value[0].trim();
  }
  return undefined;
}

export function resolveTenantId(req: Request): string | undefined {
  return (
    firstString(req.header('x-tenant-id')) ??
    firstString((req.body as { tenant_id?: unknown } | undefined)?.tenant_id) ??
    firstString(req.query.tenant_id)
  );
}

export function tenantMiddleware(req: TenantRequest, _res: Response, next: NextFunction): void {
  req.tenantId = resolveTenantId(req) ?? config.defaultTenantId;
  next();
}

export function outreachTenantMiddleware(req: TenantRequest, res: Response, next: NextFunction): void {
  const tenantId = firstString(req.query.tenant_id) ?? firstString(req.header('x-tenant-id'));
  if (tenantId) {
    req.tenantId = tenantId;
    next();
    return;
  }

  if (config.syntheticAdminTesting) {
    req.tenantId = undefined;
    next();
    return;
  }

  res.status(400).json({ error: MESSAGES.OUTREACH_TENANT_REQUIRED });
}
