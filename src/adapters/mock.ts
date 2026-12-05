import { readFile } from "node:fs/promises";
import type { ProviderQuota, QuotaAdapter } from "../types.js";

export class MockAdapter implements QuotaAdapter {
  name = "mock";
  private data: ProviderQuota[] | null = null;
  private filePath: string | null = null;

  constructor(source: string | ProviderQuota[]) {
    if (typeof source === "string") {
      this.filePath = source;
    } else {
      this.data = source;
    }
  }

  async fetchQuotas(providers?: string[]): Promise<ProviderQuota[]> {
    let all: ProviderQuota[];

    if (this.data) {
      all = this.data;
    } else if (this.filePath) {
      const raw = await readFile(this.filePath, "utf-8");
      all = JSON.parse(raw) as ProviderQuota[];
    } else {
      all = [];
    }

    if (providers && providers.length > 0) {
      const wanted = new Set(providers);
      return all.filter((p) => wanted.has(p.provider));
    }

    return all;
  }
}
