export interface ThirdPartyRequest {
  url: string;
  token: string;
  headers?: Record<string, string>;
}

export class ExternalApiError extends Error {
  status: number;
  upstreamStatus: number | null;

  constructor(
    message: string,
    status = 502,
    upstreamStatus: number | null = null,
  ) {
    super(message);
    this.status = status;
    this.upstreamStatus = upstreamStatus;
  }
}

const MAX_RATE_LIMIT_RETRIES = 3;

function retryDelayMs(retryAfter: string | null): number {
  if (!retryAfter) {
    return 1000;
  }

  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }

  return 1000;
}

function requestHeaders(input: ThirdPartyRequest): Record<string, string> {
  return {
    accept: "application/json",
    ...(input.headers ?? {}),
    authorization: `Bearer ${input.token}`,
  };
}

export async function fetchThirdPartyJson(
  input: ThirdPartyRequest,
): Promise<unknown> {
  for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt += 1) {
    const response = await fetch(input.url, {
      method: "GET",
      headers: requestHeaders(input),
    });

    if (response.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelayMs(response.headers.get("retry-after"))),
      );
      continue;
    }

    const text = await response.text();
    if (!response.ok) {
      throw new ExternalApiError(
        "Third-party request failed",
        502,
        response.status,
      );
    }

    if (!text) {
      return null;
    }

    try {
      return JSON.parse(text);
    } catch {
      throw new ExternalApiError(
        "Third-party response was not JSON",
        502,
        response.status,
      );
    }
  }

  throw new ExternalApiError("Third-party request failed", 502, 429);
}

export function withMemberPage(url: string, page: number): string {
  const parsed = new URL(url);
  parsed.searchParams.set("page", String(page));
  return parsed.toString();
}
