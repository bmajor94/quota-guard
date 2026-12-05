import { describe, expect, it } from "vitest";
import { parseCodexBarJson } from "../src/adapters/codexbar.js";

describe("parseCodexBarJson", () => {
  it("parses real codexbar schema with primary/secondary windows", () => {
    const raw = JSON.stringify([
      {
        provider: "codex",
        source: "oauth",
        usage: {
          primary: {
            windowMinutes: 300,
            resetDescription: "5:54 AM",
            resetsAt: "2026-12-05T20:54:25Z",
            usedPercent: 0,
          },
          secondary: {
            windowMinutes: 10080,
            resetDescription: "Dec 10 at 4:40 PM",
            resetsAt: "2026-12-10T07:40:08Z",
            usedPercent: 26,
          },
          tertiary: null,
          updatedAt: "2026-12-05T15:54:26Z",
        },
      },
    ]);

    const result = parseCodexBarJson(raw);
    expect(result).toHaveLength(1);

    const [codex] = result;
    expect(codex.provider).toBe("codex");
    expect(codex.windows).toHaveLength(2);
    expect(codex.windows[0].label).toBe("session");
    expect(codex.windows[0].remainingPercent).toBe(100);
    expect(codex.windows[1].label).toBe("weekly");
    expect(codex.windows[1].remainingPercent).toBe(74);
    expect(codex.minRemainingPercent).toBe(74);
    expect(codex.error).toBeNull();
  });

  it("captures provider errors with no usage", () => {
    const raw = JSON.stringify([
      {
        provider: "some-provider",
        source: "auto",
        error: {
          code: 1,
          kind: "provider",
          message: "No available fetch strategy",
        },
      },
    ]);

    const [result] = parseCodexBarJson(raw);
    expect(result.error).toBe("No available fetch strategy");
    expect(result.minRemainingPercent).toBeNull();
    expect(result.windows).toHaveLength(0);
  });

  it("filters out dummy epoch windows when a primary window exists", () => {
    const raw = JSON.stringify([
      {
        provider: "antigravity",
        source: "auto",
        usage: {
          primary: {
            windowMinutes: 300,
            resetDescription: "Soon",
            resetsAt: "2026-12-06T12:00:00Z",
            usedPercent: 50,
          },
          secondary: {
            windowMinutes: 10080,
            resetDescription: null,
            resetsAt: "1970-01-01T00:00:00Z",
            usedPercent: 0,
          },
          tertiary: null,
          updatedAt: "2026-12-06T10:00:00Z",
        },
      },
    ]);

    const [result] = parseCodexBarJson(raw);
    expect(result.windows).toHaveLength(1);
    expect(result.windows[0].label).toBe("session");
    expect(result.minRemainingPercent).toBe(50);
  });

  it("clamps remainingPercent into [0, 100]", () => {
    const raw = JSON.stringify([
      {
        provider: "weird",
        source: "auto",
        usage: {
          primary: {
            windowMinutes: 300,
            resetDescription: null,
            resetsAt: "2026-12-06T12:00:00Z",
            usedPercent: 150,
          },
          secondary: null,
          tertiary: null,
          updatedAt: "2026-12-06T10:00:00Z",
        },
      },
    ]);

    const [result] = parseCodexBarJson(raw);
    expect(result.windows[0].remainingPercent).toBe(0);
  });
});
