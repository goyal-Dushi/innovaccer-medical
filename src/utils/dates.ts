const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isBlank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

export function toUtcDateOnly(value: unknown): string | null {
  if (isBlank(value)) {
    return null;
  }

  const raw = String(value).trim();
  if (DATE_ONLY.test(raw)) {
    return raw;
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString().slice(0, 10);
}

export function toUtcTimestamp(value: unknown): string | null {
  if (isBlank(value)) {
    return null;
  }

  const raw = String(value).trim();
  if (DATE_ONLY.test(raw)) {
    return `${raw}T00:00:00.000Z`;
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString();
}

export function compareDateOnly(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

export function todayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}
