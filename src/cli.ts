#!/usr/bin/env node
import { writeFileSync, existsSync } from "node:fs";
import { Command } from "commander";
import { createAdapter } from "./adapters/index.js";
import { sendWebhook, detectTransitions } from "./alerts.js";
import { startMcpServer } from "./mcp.js";
import { evaluateQuotas, loadPolicy, recommendAgent, getDefaultPolicyYaml } from "./policy.js";
import type { ProviderStatus } from "./types.js";

const program = new Command();

program
  .name("quota-guard")
  .description("Monitor AI coding agent/provider quotas and recommend fallback agents.")
  .version("0.1.0");

function printTable(evaluated: ProviderStatus[]): void {
  const headers = ["PROVIDER", "STATUS", "MIN REMAINING %", "SOURCE", "UPDATED AT"];
  const rows = evaluated.map((p) => [
    p.provider,
    p.status.toUpperCase(),
    p.minRemainingPercent === null ? "n/a" : `${p.minRemainingPercent}%`,
    p.source,
    p.updatedAt ?? (p.error ? `error: ${p.error}` : "n/a"),
  ]);

  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i]).length)),
  );

  const formatRow = (cells: string[]) =>
    cells.map((c, i) => c.padEnd(widths[i])).join("  ");

  console.log(formatRow(headers));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const row of rows) {
    console.log(formatRow(row));
  }
}

program
  .command("check")
  .description("Check current quota status across configured providers.")
  .option("--json", "Output JSON instead of a table")
  .option("--threshold <n>", "Override frozen threshold percent", Number)
  .option("--fail-below <n>", "Exit with code 2 if any provider is at or below this percent", Number)
  .option("--config <path>", "Path to quota-guard.yaml policy file")
  .option("--mock <file>", "Path to a mock quota JSON fixture")
  .action(async (opts) => {
    const policy = loadPolicy(opts.config);
    if (opts.threshold !== undefined) policy.threshold = opts.threshold;

    const adapter = createAdapter({ mock: opts.mock });
    const quotas = await adapter.fetchQuotas();
    const evaluated = evaluateQuotas(quotas, policy);

    if (opts.json) {
      console.log(JSON.stringify(evaluated, null, 2));
    } else {
      printTable(evaluated);
    }

    if (opts.failBelow !== undefined) {
      const breached = evaluated.some(
        (p) => p.minRemainingPercent !== null && p.minRemainingPercent <= opts.failBelow,
      );
      if (breached) {
        process.exitCode = 2;
      }
    }
  });

program
  .command("route <task>")
  .description("Recommend the next agent/provider for a given task.")
  .option("--json", "Output JSON instead of text")
  .option("--threshold <n>", "Override frozen threshold percent", Number)
  .option("--config <path>", "Path to quota-guard.yaml policy file")
  .option("--mock <file>", "Path to a mock quota JSON fixture")
  .action(async (task, opts) => {
    const policy = loadPolicy(opts.config);
    if (opts.threshold !== undefined) policy.threshold = opts.threshold;

    const adapter = createAdapter({ mock: opts.mock });
    const quotas = await adapter.fetchQuotas();
    const evaluated = evaluateQuotas(quotas, policy);
    const decision = recommendAgent(task, evaluated, policy);

    if (opts.json) {
      console.log(JSON.stringify(decision, null, 2));
    } else {
      console.log(`Task: ${decision.task}`);
      console.log(`Selected agent: ${decision.selectedAgent ?? "none"}`);
      console.log(`Provider: ${decision.selectedProvider ?? "none"}`);
      console.log(`Tier: ${decision.tier}`);
      console.log(`Reason: ${decision.reason}`);
      if (decision.frozenProviders.length > 0) {
        console.log(`Frozen providers: ${decision.frozenProviders.join(", ")}`);
      }
    }

    if (decision.selectedAgent === null) {
      process.exitCode = 1;
    }
  });

program
  .command("watch")
  .description("Poll quotas and alert on status transitions.")
  .option("--interval <sec>", "Polling interval in seconds", (v) => Number(v), 60)
  .option("--threshold <n>", "Override frozen threshold percent", Number)
  .option("--webhook <url>", "Webhook URL to POST alerts to")
  .option("--json", "Output JSON instead of text")
  .option("--config <path>", "Path to quota-guard.yaml policy file")
  .option("--mock <file>", "Path to a mock quota JSON fixture")
  .action(async (opts) => {
    const policy = loadPolicy(opts.config);
    if (opts.threshold !== undefined) policy.threshold = opts.threshold;

    const adapter = createAdapter({ mock: opts.mock });
    let previous: ProviderStatus[] = [];

    const poll = async () => {
      const quotas = await adapter.fetchQuotas();
      const evaluated = evaluateQuotas(quotas, policy);
      const alerts = detectTransitions(previous, evaluated);

      for (const alert of alerts) {
        if (opts.json) {
          console.log(JSON.stringify(alert));
        } else {
          console.log(
            `[${alert.timestamp}] ${alert.kind}: ${alert.provider} (${alert.previousStatus ?? "unknown"} -> ${alert.currentStatus}, min remaining: ${alert.minRemainingPercent ?? "n/a"}%)`,
          );
        }

        if (opts.webhook) {
          try {
            await sendWebhook(opts.webhook, alert);
          } catch (err) {
            console.error(`Failed to send webhook: ${(err as Error).message}`);
          }
        }
      }

      previous = evaluated;
    };

    console.log(`Watching quotas every ${opts.interval}s (threshold=${policy.threshold}%)...`);
    await poll();
    setInterval(() => {
      poll().catch((err) => console.error(`Poll failed: ${(err as Error).message}`));
    }, opts.interval * 1000);
  });

program
  .command("init")
  .description("Write a starter quota-guard.yaml in the current directory.")
  .option("--force", "Overwrite existing quota-guard.yaml")
  .action((opts) => {
    const path = "./quota-guard.yaml";
    if (existsSync(path) && !opts.force) {
      console.error(`${path} already exists. Use --force to overwrite.`);
      process.exitCode = 1;
      return;
    }

    writeFileSync(path, getDefaultPolicyYaml(), "utf-8");
    console.log(`Wrote ${path}`);
  });

program
  .command("mcp")
  .description("Start the quota-guard MCP server over stdio.")
  .option("--config <path>", "Path to quota-guard.yaml policy file")
  .option("--mock <file>", "Path to a mock quota JSON fixture")
  .action(async (opts) => {
    await startMcpServer({ configPath: opts.config, mock: opts.mock });
  });

program.parseAsync(process.argv);
