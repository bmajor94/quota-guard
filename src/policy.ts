import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import type {
  PolicyConfig,
  ProviderQuota,
  ProviderStatus,
  RouteDecision,
  RouteTier,
} from "./types.js";

export const DEFAULT_POLICY: PolicyConfig = {
  threshold: 10,
  warnThreshold: 25,
  skipOnError: true,
  providers: ["claude", "codex", "gemini", "antigravity", "grok"],
  tasks: {
    coding: {
      primary: "claude",
      fallback: ["codex", "gemini"],
      emergency: "grok",
    },
    architecture: {
      primary: "claude",
      fallback: ["gemini"],
      emergency: "codex",
    },
    review: {
      primary: "codex",
      fallback: ["claude", "gemini"],
      emergency: "grok",
    },
    lightweight: {
      primary: "gemini",
      fallback: ["antigravity", "grok"],
      emergency: "codex",
    },
  },
};

function userConfigPath(): string {
  return join(homedir(), ".config", "quota-guard", "policy.yaml");
}

export function loadPolicy(configPath?: string): PolicyConfig {
  const candidates = [configPath, "./quota-guard.yaml", userConfigPath()].filter(
    (p): p is string => Boolean(p),
  );

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const raw = readFileSync(candidate, "utf-8");
      const parsed = parseYaml(raw) as Partial<PolicyConfig>;
      return {
        threshold: parsed.threshold ?? DEFAULT_POLICY.threshold,
        warnThreshold: parsed.warnThreshold ?? DEFAULT_POLICY.warnThreshold,
        skipOnError: parsed.skipOnError ?? DEFAULT_POLICY.skipOnError,
        providers: parsed.providers ?? DEFAULT_POLICY.providers,
        tasks: parsed.tasks ?? DEFAULT_POLICY.tasks,
      };
    }
  }

  return DEFAULT_POLICY;
}

export function evaluateQuotas(
  quotas: ProviderQuota[],
  policy: PolicyConfig,
): ProviderStatus[] {
  return quotas.map((quota) => {
    if (quota.error) {
      return { ...quota, status: "error" };
    }

    if (quota.minRemainingPercent === null) {
      return { ...quota, status: "error" };
    }

    if (quota.minRemainingPercent <= policy.threshold) {
      return { ...quota, status: "frozen" };
    }

    if (quota.minRemainingPercent <= policy.warnThreshold) {
      return { ...quota, status: "low" };
    }

    return { ...quota, status: "ok" };
  });
}

function isUsable(
  provider: string,
  statusByProvider: Map<string, ProviderStatus>,
  skipOnError: boolean,
): boolean {
  const status = statusByProvider.get(provider);
  if (!status) return false;
  if (status.status === "frozen") return false;
  if (status.status === "error" && skipOnError) return false;
  return true;
}

export function recommendAgent(
  task: string,
  evaluatedQuotas: ProviderStatus[],
  policy: PolicyConfig,
): RouteDecision {
  const statusByProvider = new Map(evaluatedQuotas.map((q) => [q.provider, q]));
  const frozenProviders = evaluatedQuotas
    .filter((q) => q.status === "frozen")
    .map((q) => q.provider);

  const taskConfig = policy.tasks[task];
  if (!taskConfig) {
    return {
      task,
      selectedAgent: null,
      selectedProvider: null,
      tier: "none",
      reason: `No route configured for task "${task}". Known tasks: ${Object.keys(policy.tasks).join(", ")}.`,
      frozenProviders,
    };
  }

  const candidates: Array<{ provider: string; tier: RouteTier }> = [
    { provider: taskConfig.primary, tier: "primary" },
    ...(taskConfig.fallback ?? []).map((provider) => ({ provider, tier: "fallback" as RouteTier })),
    ...(taskConfig.emergency ? [{ provider: taskConfig.emergency, tier: "emergency" as RouteTier }] : []),
  ];

  for (const candidate of candidates) {
    if (isUsable(candidate.provider, statusByProvider, policy.skipOnError)) {
      const status = statusByProvider.get(candidate.provider);
      const reason =
        candidate.tier === "primary"
          ? `Primary provider "${candidate.provider}" for task "${task}" is healthy (status: ${status?.status ?? "unknown"}).`
          : `Primary/earlier candidates unavailable; selected ${candidate.tier} provider "${candidate.provider}" (status: ${status?.status ?? "unknown"}).`;

      return {
        task,
        selectedAgent: candidate.provider,
        selectedProvider: candidate.provider,
        tier: candidate.tier,
        reason,
        frozenProviders,
      };
    }
  }

  return {
    task,
    selectedAgent: null,
    selectedProvider: null,
    tier: "none",
    reason: `All candidates (${candidates.map((c) => c.provider).join(", ")}) for task "${task}" are frozen or errored. No usable provider.`,
    frozenProviders,
  };
}

export function getDefaultPolicyYaml(): string {
  return `# quota-guard policy configuration
# Threshold (%) below which a provider is considered "frozen" and skipped for routing.
threshold: 10

# Threshold (%) below which a provider is considered "low" (warning, still usable).
warnThreshold: 25

# If true, providers that failed to fetch (error) are treated like frozen providers
# and skipped during routing. If false, errored providers are still eligible.
skipOnError: true

# Providers tracked by quota-guard. Must match the provider names returned by your
# quota adapter (e.g. codexbar's provider field).
providers:
  - claude
  - codex
  - gemini
  - antigravity
  - grok

# Task -> routing policy. Each task has a primary agent, an ordered list of
# fallback agents, and an optional emergency agent used as a last resort.
tasks:
  coding:
    primary: claude
    fallback:
      - codex
      - gemini
    emergency: grok

  architecture:
    primary: claude
    fallback:
      - gemini
    emergency: codex

  review:
    primary: codex
    fallback:
      - claude
      - gemini
    emergency: grok

  lightweight:
    primary: gemini
    fallback:
      - antigravity
      - grok
    emergency: codex
`;
}
