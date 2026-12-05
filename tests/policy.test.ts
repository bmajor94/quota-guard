import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, evaluateQuotas, recommendAgent } from "../src/policy.js";
import type { ProviderQuota } from "../src/types.js";

function quota(provider: string, minRemainingPercent: number | null, error: string | null = null): ProviderQuota {
  return {
    provider,
    source: "oauth",
    windows: [],
    minRemainingPercent,
    updatedAt: "2026-12-06T00:00:00Z",
    error,
  };
}

describe("evaluateQuotas", () => {
  it("marks exactly threshold% remaining as frozen (boundary)", () => {
    const [result] = evaluateQuotas([quota("claude", 10)], DEFAULT_POLICY);
    expect(result.status).toBe("frozen");
  });

  it("marks just above threshold as low", () => {
    const [result] = evaluateQuotas([quota("claude", 11)], DEFAULT_POLICY);
    expect(result.status).toBe("low");
  });

  it("marks exactly warnThreshold% as low (boundary)", () => {
    const [result] = evaluateQuotas([quota("claude", 25)], DEFAULT_POLICY);
    expect(result.status).toBe("low");
  });

  it("marks above warnThreshold as ok", () => {
    const [result] = evaluateQuotas([quota("claude", 26)], DEFAULT_POLICY);
    expect(result.status).toBe("ok");
  });

  it("marks errored providers as error", () => {
    const [result] = evaluateQuotas([quota("grok", null, "fetch failed")], DEFAULT_POLICY);
    expect(result.status).toBe("error");
  });
});

describe("recommendAgent", () => {
  it("routes to primary when healthy", () => {
    const evaluated = evaluateQuotas(
      [quota("claude", 90), quota("codex", 90), quota("gemini", 90), quota("grok", 90)],
      DEFAULT_POLICY,
    );
    const decision = recommendAgent("coding", evaluated, DEFAULT_POLICY);
    expect(decision.selectedProvider).toBe("claude");
    expect(decision.tier).toBe("primary");
  });

  it("falls back to next candidate when primary is frozen", () => {
    const evaluated = evaluateQuotas(
      [quota("claude", 5), quota("codex", 90), quota("gemini", 90), quota("grok", 90)],
      DEFAULT_POLICY,
    );
    const decision = recommendAgent("coding", evaluated, DEFAULT_POLICY);
    expect(decision.selectedProvider).toBe("codex");
    expect(decision.tier).toBe("fallback");
    expect(decision.frozenProviders).toContain("claude");
  });

  it("uses emergency agent when primary and fallbacks are frozen", () => {
    const evaluated = evaluateQuotas(
      [quota("claude", 5), quota("codex", 5), quota("gemini", 5), quota("grok", 90)],
      DEFAULT_POLICY,
    );
    const decision = recommendAgent("coding", evaluated, DEFAULT_POLICY);
    expect(decision.selectedProvider).toBe("grok");
    expect(decision.tier).toBe("emergency");
  });

  it("returns tier none when all candidates are frozen", () => {
    const evaluated = evaluateQuotas(
      [quota("claude", 5), quota("codex", 5), quota("gemini", 5), quota("grok", 5)],
      DEFAULT_POLICY,
    );
    const decision = recommendAgent("coding", evaluated, DEFAULT_POLICY);
    expect(decision.selectedAgent).toBeNull();
    expect(decision.tier).toBe("none");
  });

  it("returns tier none for unknown task", () => {
    const evaluated = evaluateQuotas([quota("claude", 90)], DEFAULT_POLICY);
    const decision = recommendAgent("unknown-task", evaluated, DEFAULT_POLICY);
    expect(decision.selectedAgent).toBeNull();
    expect(decision.tier).toBe("none");
  });
});
