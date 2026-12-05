import { describe, expect, it } from "vitest";
import { detectTransitions } from "../src/alerts.js";
import type { ProviderStatus } from "../src/types.js";

function status(provider: string, status: ProviderStatus["status"], minRemainingPercent: number | null): ProviderStatus {
  return {
    provider,
    source: "oauth",
    windows: [],
    minRemainingPercent,
    updatedAt: "2026-12-06T00:00:00Z",
    error: null,
    status,
  };
}

describe("detectTransitions", () => {
  it("detects ok -> low transition", () => {
    const prev = [status("claude", "ok", 90)];
    const next = [status("claude", "low", 20)];
    const alerts = detectTransitions(prev, next);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].kind).toBe("provider_low");
    expect(alerts[0].previousStatus).toBe("ok");
    expect(alerts[0].currentStatus).toBe("low");
  });

  it("detects low -> frozen transition", () => {
    const prev = [status("claude", "low", 20)];
    const next = [status("claude", "frozen", 5)];
    const alerts = detectTransitions(prev, next);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].kind).toBe("provider_frozen");
  });

  it("detects frozen -> ok recovery", () => {
    const prev = [status("claude", "frozen", 5)];
    const next = [status("claude", "ok", 95)];
    const alerts = detectTransitions(prev, next);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].kind).toBe("provider_recovered");
  });

  it("emits no alert when status is unchanged", () => {
    const prev = [status("claude", "ok", 90)];
    const next = [status("claude", "ok", 85)];
    const alerts = detectTransitions(prev, next);
    expect(alerts).toHaveLength(0);
  });

  it("handles full ok -> low -> frozen -> ok cycle", () => {
    const states: Array<[ProviderStatus["status"], number]> = [
      ["ok", 90],
      ["low", 20],
      ["frozen", 5],
      ["ok", 95],
    ];

    let prev: ProviderStatus[] = [];
    const kinds: string[] = [];

    for (const [s, pct] of states) {
      const next = [status("claude", s, pct)];
      const alerts = detectTransitions(prev, next);
      kinds.push(...alerts.map((a) => a.kind));
      prev = next;
    }

    expect(kinds).toEqual(["provider_low", "provider_frozen", "provider_recovered"]);
  });
});
