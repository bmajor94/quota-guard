import type { QuotaAdapter } from "../types.js";
import { CodexBarAdapter } from "./codexbar.js";
import { MockAdapter } from "./mock.js";

export { CodexBarAdapter } from "./codexbar.js";
export { MockAdapter } from "./mock.js";
export { parseCodexBarJson } from "./codexbar.js";

export interface AdapterOptions {
  mock?: string;
}

export function createAdapter(options: AdapterOptions = {}): QuotaAdapter {
  if (options.mock) {
    return new MockAdapter(options.mock);
  }
  return new CodexBarAdapter();
}
