import type { ProviderQuota, QuotaAdapter, QuotaWindow } from "../types.js";

type HeaderSource = Headers | Record<string, string | null>;

function getHeader(headers: HeaderSource, key: string): string | null {
  if (headers instanceof Headers) {
    return headers.get(key);
  }
  return headers[key] ?? null;
}

function toNumber(value: string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function buildWindow(
  label: "requests" | "tokens",
  limit: number | null,
  remaining: number | null,
  resetsAt: string | null,
): QuotaWindow | null {
  if (limit === null || remaining === null || limit <= 0) return null;

  const remainingPercent = Math.max(0, Math.min(100, Number(((remaining / limit) * 100).toFixed(2))));
  const usedPercent = Number((100 - remainingPercent).toFixed(2));

  return {
    label: "session",
    windowMinutes: 60,
    usedPercent,
    remainingPercent,
    resetsAt,
    resetDescription: label === "requests" ? "requests window" : "tokens window",
  };
}

export function parseXaiRateLimitHeaders(
  headers: HeaderSource,
  now: Date = new Date(),
): ProviderQuota {
  const limitRequests = toNumber(getHeader(headers, "x-ratelimit-limit-requests"));
  const remainingRequests = toNumber(getHeader(headers, "x-ratelimit-remaining-requests"));
  const limitTokens = toNumber(getHeader(headers, "x-ratelimit-limit-tokens"));
  const remainingTokens = toNumber(getHeader(headers, "x-ratelimit-remaining-tokens"));
  const resetRequests = getHeader(headers, "x-ratelimit-reset-requests");

  const resetsAt = resetRequests
    ? new Date(now.getTime() + Number(resetRequests) * 1000).toISOString()
    : null;

  const windows: QuotaWindow[] = [];
  const requestsWindow = buildWindow("requests", limitRequests, remainingRequests, resetsAt);
  if (requestsWindow) windows.push(requestsWindow);
  const tokensWindow = buildWindow("tokens", limitTokens, remainingTokens, resetsAt);
  if (tokensWindow) windows.push(tokensWindow);

  if (windows.length === 0) {
    return {
      provider: "grok",
      source: "xai-api",
      windows: [{ label: "session", windowMinutes: 60, usedPercent: 0, remainingPercent: 100, resetsAt: null, resetDescription: null }],
      minRemainingPercent: 100,
      updatedAt: now.toISOString(),
      error: null,
    };
  }

  return {
    provider: "grok",
    source: "xai-api",
    windows,
    minRemainingPercent: Math.min(...windows.map((w) => w.remainingPercent)),
    updatedAt: now.toISOString(),
    error: null,
  };
}

function frozenQuota(now: Date): ProviderQuota {
  return {
    provider: "grok",
    source: "xai-api",
    windows: [{ label: "session", windowMinutes: 60, usedPercent: 100, remainingPercent: 0, resetsAt: null, resetDescription: null }],
    minRemainingPercent: 0,
    updatedAt: now.toISOString(),
    error: null,
  };
}

function errorQuota(message: string): ProviderQuota {
  return {
    provider: "grok",
    source: "xai-api",
    windows: [],
    minRemainingPercent: null,
    updatedAt: null,
    error: message,
  };
}

export class XaiAdapter implements QuotaAdapter {
  name = "xai";

  constructor(private readonly apiKey: string) {}

  async fetchQuotas(providers?: string[]): Promise<ProviderQuota[]> {
    if (providers && providers.length > 0) {
      const wanted = new Set(providers);
      if (!wanted.has("grok") && !wanted.has("xai")) {
        return [];
      }
    }

    const now = new Date();

    try {
      const res = await fetch("https://api.x.ai/v1/models", {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(5000),
      });

      if (res.status === 429) {
        return [frozenQuota(now)];
      }

      if (res.status === 401 || res.status === 403) {
        return [errorQuota("xAI API authentication failed (check XAI_API_KEY)")];
      }

      if (!res.ok) {
        return [errorQuota(`xAI API returned HTTP ${res.status}`)];
      }

      return [parseXaiRateLimitHeaders(res.headers, now)];
    } catch {
      return [errorQuota("xAI API request failed (network error or timeout)")];
    }
  }
}
