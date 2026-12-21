import type { Response } from 'express';
import { config } from '../config/index.js';
import { MESSAGES } from '../constants/messages.js';
import type { TenantRequest } from '../middleware/tenant.js';
import { listOutreachMembers } from '../services/outreachService.js';
import { parsePage, parseRecords } from '../utils/pagination.js';

export async function outreachController(req: TenantRequest, res: Response): Promise<void> {
  const gap = typeof req.query.gap === 'string' ? req.query.gap : '';
  if (!config.supportedOutreachGaps.includes(gap as 'CBP' | 'COL-E')) {
    res.status(400).json({ error: MESSAGES.INVALID_GAP });
    return;
  }

  const page = parsePage(req.query.page);
  const records = parseRecords(req.query.records ?? config.defaultPageSize);
  const result = await listOutreachMembers({
    gap,
    tenantId: req.tenantId,
    page,
    records,
  });

  res.status(200).json({
    message: MESSAGES.OUTREACH_LISTED,
    gap,
    page,
    records,
    total: result.total,
    data: result.rows,
  });
}
