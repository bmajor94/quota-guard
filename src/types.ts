export type WindowLabel = "session" | "weekly" | "other";

export interface QuotaWindow {
  label: WindowLabel;
  windowMinutes: number;
  usedPercent: number;
  remainingPercent: number;
  resetsAt: string | null;
  resetDescription: string | null;
}

export interface ProviderQuota {
  provider: string;
  source: string;
  windows: QuotaWindow[];
  minRemainingPercent: number | null;
  updatedAt: string | null;
  error: string | null;
}

export type ProviderHealthStatus = "ok" | "low" | "frozen" | "error";

export interface ProviderStatus extends ProviderQuota {
  status: ProviderHealthStatus;
}

export interface TaskRouteConfig {
  primary: string;
  fallback?: string[];
  emergency?: string;
}

export interface PolicyConfig {
  threshold: number;
  warnThreshold: number;
  skipOnError: boolean;
  providers: string[];
  tasks: Record<string, TaskRouteConfig>;
}

export type RouteTier = "primary" | "fallback" | "emergency" | "none";

export interface RouteDecision {
  task: string;
  selectedAgent: string | null;
  selectedProvider: string | null;
  tier: RouteTier;
  reason: string;
  frozenProviders: string[];
}

export type AlertKind = "provider_frozen" | "provider_low" | "provider_recovered";

export interface ThresholdAlert {
  kind: AlertKind;
  provider: string;
  previousStatus: ProviderHealthStatus | null;
  currentStatus: ProviderHealthStatus;
  minRemainingPercent: number | null;
  timestamp: string;
}

export interface QuotaAdapter {
  name: string;
  fetchQuotas(providers?: string[]): Promise<ProviderQuota[]>;
}
