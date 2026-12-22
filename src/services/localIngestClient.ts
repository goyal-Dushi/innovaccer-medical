import type { Request } from 'express';
import { ExternalApiError } from './externalApiService.js';

export interface LocalIngestResult {
  status: number;
  body: unknown;
}

export function localBaseUrl(req: Request): string {
  const host = req.get('host');
  if (!host) {
    throw new ExternalApiError('Local ingest host is missing', 500);
  }
  return `${req.protocol}://${host}`;
}

export async function postLocalJson(
  baseUrl: string,
  path: string,
  tenantId: string,
  body: unknown,
): Promise<LocalIngestResult> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tenant-id': tenantId,
    },
    body: JSON.stringify(body),
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }

  if (response.status !== 200 && response.status !== 202) {
    throw new ExternalApiError('Local ingest request failed', 502, response.status);
  }

  return { status: response.status, body: parsed };
}
