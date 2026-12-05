import { describe, expect, it } from "vitest";
import { parseXaiRateLimitHeaders } from "../src/adapters/xai.js";
import { CompositeAdapter } from "../src/adapters/composite.js";
import type { ProviderQuota, QuotaAdapter } from "../src/types.js";

describe("parseXaiRateLimitHeaders", () => {
  const now = new Date("2026-12-06T12:00:00Z");

  it("parses normal rate-limit headers into windows", () => {
    const headers = {
      "x-ratelimit-limit-requests": "100",
      "x-ratelimit-remaining-requests": "80",
      "x-ratelimit-limit-tokens": "10000",
      "x-ratelimit-remaining-tokens": "5000",
      "x-ratelimit-reset-requests": "60",
    };

    const result = parseXaiRateLimitHeaders(headers, now);

    expect(result.provider).toBe("grok");
    expect(result.source).toBe("xai-api");
    expect(result.error).toBeNull();
    expect(result.windows).toHaveLength(2);
    expect(result.windows[0].remainingPercent).toBe(80);
    expect(result.windows[1].remainingPercent).toBe(50);
    expect(result.minRemainingPercent).toBe(50);
  });

  it("returns 100% remaining when headers are missing (200 response)", () => {
    const result = parseXaiRateLimitHeaders({}, now);

    expect(result.provider).toBe("grok");
    expect(result.minRemainingPercent).toBe(100);
    expect(result.error).toBeNull();
    expect(result.windows).toEqual([
      { label: "session", windowMinutes: 60, usedPercent: 0, remainingPercent: 100, resetsAt: null, resetDescription: null },
    ]);
  });

  it("supports a native Headers object", () => {
    const headers = new Headers({
      "x-ratelimit-limit-requests": "10",
      "x-ratelimit-remaining-requests": "0",
    });

    const result = parseXaiRateLimitHeaders(headers, now);
    expect(result.minRemainingPercent).toBe(0);
  });
});

describe("XaiAdapter error handling", () => {
  it("never leaks the API key in error messages", async () => {
    const { XaiAdapter } = await import("../src/adapters/xai.js");
    const adapter = new XaiAdapter("super-secret-key");

    const original = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("network down");
    };

    try {
      const [result] = await adapter.fetchQuotas();
      expect(result.minRemainingPercent).toBeNull();
      expect(result.error).toBeTruthy();
      expect(result.error).not.toContain("super-secret-key");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("flags frozen (0% remaining) on a 429 response", async () => {
    const { XaiAdapter } = await import("../src/adapters/xai.js");
    const adapter = new XaiAdapter("super-secret-key");

    const original = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(null, { status: 429 }) as unknown as Response;

    try {
      const [result] = await adapter.fetchQuotas();
      expect(result.minRemainingPercent).toBe(0);
      expect(result.error).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });

  it("reports an auth error without leaking the key on 401", async () => {
    const { XaiAdapter } = await import("../src/adapters/xai.js");
    const adapter = new XaiAdapter("super-secret-key");

    const original = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(null, { status: 401 }) as unknown as Response;

    try {
      const [result] = await adapter.fetchQuotas();
      expect(result.minRemainingPercent).toBeNull();
      expect(result.error).not.toContain("super-secret-key");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("returns [] when providers filter excludes grok/xai", async () => {
    const { XaiAdapter } = await import("../src/adapters/xai.js");
    const adapter = new XaiAdapter("super-secret-key");
    const result = await adapter.fetchQuotas(["claude", "codex"]);
    expect(result).toEqual([]);
  });
});

function makeAdapter(name: string, quotas: ProviderQuota[]): QuotaAdapter {
  return {
    name,
    fetchQuotas: async () => quotas,
  };
}

function quota(overrides: Partial<ProviderQuota> & { provider: string }): ProviderQuota {
  return {
    provider: overrides.provider,
    source: overrides.source ?? "test",
    windows: overrides.windows ?? [],
    minRemainingPercent: overrides.minRemainingPercent ?? null,
    updatedAt: overrides.updatedAt ?? null,
    error: overrides.error ?? null,
  };
}

describe("CompositeAdapter", () => {
  it("merges results from multiple adapters by provider", async () => {
    const a = makeAdapter("a", [quota({ provider: "claude", minRemainingPercent: 50 })]);
    const b = makeAdapter("b", [quota({ provider: "grok", minRemainingPercent: 80 })]);

    const composite = new CompositeAdapter([a, b]);
    const result = await composite.fetchQuotas();

    expect(result).toHaveLength(2);
    const providers = result.map((r) => r.provider).sort();
    expect(providers).toEqual(["claude", "grok"]);
  });

  it("prefers a successful result over an errored one for the same provider", async () => {
    const failing = makeAdapter("failing", [
      quota({ provider: "grok", error: "boom", minRemainingPercent: null }),
    ]);
    const succeeding = makeAdapter("succeeding", [
      quota({ provider: "grok", minRemainingPercent: 90, source: "xai-api" }),
    ]);

    const composite = new CompositeAdapter([failing, succeeding]);
    const result = await composite.fetchQuotas();

    expect(result).toHaveLength(1);
    expect(result[0].error).toBeNull();
    expect(result[0].minRemainingPercent).toBe(90);
  });

  it("prefers the later adapter when both succeed for the same provider", async () => {
    const first = makeAdapter("first", [quota({ provider: "grok", minRemainingPercent: 40, source: "codexbar" })]);
    const second = makeAdapter("second", [quota({ provider: "grok", minRemainingPercent: 90, source: "xai-api" })]);

    const composite = new CompositeAdapter([first, second]);
    const result = await composite.fetchQuotas();

    expect(result).toHaveLength(1);
    expect(result[0].source).toBe("xai-api");
  });

  it("tolerates a rejected adapter", async () => {
    const rejecting: QuotaAdapter = {
      name: "rejecting",
      fetchQuotas: async () => {
        throw new Error("adapter crashed");
      },
    };
    const ok = makeAdapter("ok", [quota({ provider: "claude", minRemainingPercent: 50 })]);

    const composite = new CompositeAdapter([rejecting, ok]);
    const result = await composite.fetchQuotas();

    expect(result).toHaveLength(1);
    expect(result[0].provider).toBe("claude");
  });
});
