import type { QuotaAdapter } from "../types.js";
import { CodexBarAdapter } from "./codexbar.js";
import { CompositeAdapter } from "./composite.js";
import { MockAdapter } from "./mock.js";
import { XaiAdapter } from "./xai.js";

export { CodexBarAdapter } from "./codexbar.js";
export { MockAdapter } from "./mock.js";
export { parseCodexBarJson } from "./codexbar.js";
export { CompositeAdapter } from "./composite.js";
export { XaiAdapter, parseXaiRateLimitHeaders } from "./xai.js";

export interface AdapterOptions {
  mock?: string;
}

export function createAdapter(options: AdapterOptions = {}): QuotaAdapter {
  if (options.mock) {
    return new MockAdapter(options.mock);
  }

  const xaiApiKey = process.env.XAI_API_KEY;
  if (xaiApiKey) {
    return new CompositeAdapter([new CodexBarAdapter(), new XaiAdapter(xaiApiKey)]);
  }

  return new CodexBarAdapter();
}
