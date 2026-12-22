import { config } from '../config/index.js';

export function parsePage(value: unknown): number {
  const page = Number(value ?? 1);
  if (!Number.isInteger(page) || page < 1) {
    return 1;
  }
  return page;
}

export function parseRecords(value: unknown): number {
  const records = Number(value);
  if (config.allowedPageSizes.includes(records as 10 | 20 | 50)) {
    return records;
  }
  return config.defaultPageSize;
}

export function parseMemberRecords(value: unknown): number {
  const records = Number(value);
  if (config.allowedPageSizes.includes(records as 10 | 20 | 50)) {
    return records;
  }
  return 10;
}

export function paginationOffset(page: number, records: number): number {
  return (page - 1) * records;
}
