import type { ProviderQuota, QuotaAdapter } from "../types.js";

function isBetter(candidate: ProviderQuota, current: ProviderQuota): boolean {
  const candidateOk = candidate.error === null && candidate.minRemainingPercent !== null;
  const currentOk = current.error === null && current.minRemainingPercent !== null;

  if (candidateOk && !currentOk) return true;
  if (!candidateOk && currentOk) return false;

  // Both succeeded (or both failed): prefer the later adapter's result,
  // since it ran later in the configured adapter list (more specific/native wins).
  return true;
}

export class CompositeAdapter implements QuotaAdapter {
  name = "composite";

  constructor(private readonly adapters: QuotaAdapter[]) {}

  async fetchQuotas(providers?: string[]): Promise<ProviderQuota[]> {
    const results = await Promise.allSettled(
      this.adapters.map((adapter) => adapter.fetchQuotas(providers)),
    );

    const merged = new Map<string, ProviderQuota>();

    for (const result of results) {
      if (result.status !== "fulfilled") continue;

      for (const quota of result.value) {
        const existing = merged.get(quota.provider);
        if (!existing || isBetter(quota, existing)) {
          merged.set(quota.provider, quota);
        }
      }
    }

    return Array.from(merged.values());
  }
}
