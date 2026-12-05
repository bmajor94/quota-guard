import type { ProviderStatus, ThresholdAlert } from "./types.js";

export function detectTransitions(
  prev: ProviderStatus[],
  next: ProviderStatus[],
): ThresholdAlert[] {
  const prevByProvider = new Map(prev.map((p) => [p.provider, p]));
  const alerts: ThresholdAlert[] = [];
  const timestamp = new Date().toISOString();

  for (const current of next) {
    const previous = prevByProvider.get(current.provider);
    const previousStatus = previous?.status ?? null;

    if (previousStatus === current.status) {
      continue;
    }

    if (current.status === "frozen" && previousStatus !== "frozen") {
      alerts.push({
        kind: "provider_frozen",
        provider: current.provider,
        previousStatus,
        currentStatus: current.status,
        minRemainingPercent: current.minRemainingPercent,
        timestamp,
      });
      continue;
    }

    if (current.status === "low" && previousStatus !== "low" && previousStatus !== "frozen") {
      alerts.push({
        kind: "provider_low",
        provider: current.provider,
        previousStatus,
        currentStatus: current.status,
        minRemainingPercent: current.minRemainingPercent,
        timestamp,
      });
      continue;
    }

    if (
      current.status === "ok" &&
      (previousStatus === "low" || previousStatus === "frozen" || previousStatus === "error")
    ) {
      alerts.push({
        kind: "provider_recovered",
        provider: current.provider,
        previousStatus,
        currentStatus: current.status,
        minRemainingPercent: current.minRemainingPercent,
        timestamp,
      });
    }
  }

  return alerts;
}

export async function sendWebhook(url: string, payload: unknown): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`Webhook POST to ${url} failed with status ${response.status}`);
  }
}
