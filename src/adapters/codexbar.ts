import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ProviderQuota, QuotaAdapter, QuotaWindow, WindowLabel } from "../types.js";

const execFileAsync = promisify(execFile);

const DUMMY_EPOCH = "1970-01-01T00:00:00Z";

interface RawCodexBarWindow {
  windowMinutes: number;
  resetDescription: string | null;
  resetsAt: string | null;
  usedPercent: number;
}

interface RawCodexBarUsage {
  primary: RawCodexBarWindow | null;
  secondary: RawCodexBarWindow | null;
  tertiary: RawCodexBarWindow | null;
  updatedAt: string | null;
}

interface RawCodexBarEntry {
  provider: string;
  source: string;
  usage?: RawCodexBarUsage;
  error?: {
    code: number;
    kind: string;
    message: string;
  };
}

function clampRemainingPercent(usedPercent: number): number {
  return Math.max(0, Math.min(100, Number((100 - usedPercent).toFixed(2))));
}

function windowLabel(windowMinutes: number): WindowLabel {
  if (windowMinutes <= 360) return "session";
  if (windowMinutes >= 1440) return "weekly";
  return "other";
}

function isDummyWindow(raw: RawCodexBarWindow): boolean {
  return raw.resetsAt === DUMMY_EPOCH && raw.usedPercent === 0;
}

function toQuotaWindow(raw: RawCodexBarWindow): QuotaWindow {
  return {
    label: windowLabel(raw.windowMinutes),
    windowMinutes: raw.windowMinutes,
    usedPercent: raw.usedPercent,
    remainingPercent: clampRemainingPercent(raw.usedPercent),
    resetsAt: raw.resetsAt,
    resetDescription: raw.resetDescription,
  };
}

function collectWindows(usage: RawCodexBarUsage): QuotaWindow[] {
  const candidates = [usage.primary, usage.secondary, usage.tertiary];
  const hasPrimary = usage.primary != null;
  const windows: QuotaWindow[] = [];

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (isDummyWindow(candidate) && hasPrimary && candidate !== usage.primary) {
      continue;
    }
    windows.push(toQuotaWindow(candidate));
  }

  return windows;
}

export function parseCodexBarJson(raw: string): ProviderQuota[] {
  const parsed: RawCodexBarEntry[] = JSON.parse(raw);

  return parsed.map((entry) => {
    if (entry.error && !entry.usage) {
      return {
        provider: entry.provider,
        source: entry.source,
        windows: [],
        minRemainingPercent: null,
        updatedAt: null,
        error: entry.error.message,
      };
    }

    const usage = entry.usage as RawCodexBarUsage;
    const windows = collectWindows(usage);
    const minRemainingPercent =
      windows.length > 0 ? Math.min(...windows.map((w) => w.remainingPercent)) : null;

    return {
      provider: entry.provider,
      source: entry.source,
      windows,
      minRemainingPercent,
      updatedAt: usage.updatedAt,
      error: null,
    };
  });
}

export class CodexBarAdapter implements QuotaAdapter {
  name = "codexbar";

  async fetchQuotas(providers?: string[]): Promise<ProviderQuota[]> {
    const args = ["usage", "--format", "json"];
    if (providers && providers.length === 1) {
      args.push("--provider", providers[0]);
    }

    const { stdout } = await execFileAsync("codexbar", args);
    const all = parseCodexBarJson(stdout);

    if (providers && providers.length > 0) {
      const wanted = new Set(providers);
      return all.filter((p) => wanted.has(p.provider));
    }

    return all;
  }
}
