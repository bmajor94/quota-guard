import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { AdapterOptions } from "./adapters/index.js";
import { createAdapter } from "./adapters/index.js";
import { evaluateQuotas, loadPolicy, recommendAgent } from "./policy.js";
import type { PolicyConfig } from "./types.js";

export interface McpServerOptions {
  configPath?: string;
  mock?: string;
}

function log(...args: unknown[]): void {
  console.error("[quota-guard]", ...args);
}

async function getEvaluatedQuotas(
  adapterOptions: AdapterOptions,
  policy: PolicyConfig,
  providers?: string[],
) {
  const adapter = createAdapter(adapterOptions);
  const quotas = await adapter.fetchQuotas(providers);
  return evaluateQuotas(quotas, policy);
}

export async function startMcpServer(options: McpServerOptions = {}): Promise<void> {
  const adapterOptions: AdapterOptions = { mock: options.mock };

  const server = new McpServer({
    name: "quota-guard",
    version: "0.2.0",
  });

  server.registerTool(
    "check_quotas",
    {
      title: "Check Quotas",
      description: "Get a live quota snapshot across configured providers, including frozen and low lists.",
      inputSchema: {
        providers: z.array(z.string()).optional(),
        threshold: z.number().optional(),
      },
    },
    async ({ providers, threshold }) => {
      const policy = loadPolicy(options.configPath);
      if (threshold !== undefined) policy.threshold = threshold;

      const evaluated = await getEvaluatedQuotas(adapterOptions, policy, providers);
      const result = {
        providers: evaluated,
        frozenProviders: evaluated.filter((p) => p.status === "frozen").map((p) => p.provider),
        lowProviders: evaluated.filter((p) => p.status === "low").map((p) => p.provider),
        threshold: policy.threshold,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "recommend_agent",
    {
      title: "Recommend Agent",
      description: "Recommend the next fallback agent/provider for a given task based on current quotas and policy.",
      inputSchema: {
        task: z.string(),
        threshold: z.number().optional(),
      },
    },
    async ({ task, threshold }) => {
      const policy = loadPolicy(options.configPath);
      if (threshold !== undefined) policy.threshold = threshold;

      const evaluated = await getEvaluatedQuotas(adapterOptions, policy);
      const decision = recommendAgent(task, evaluated, policy);

      return {
        content: [{ type: "text", text: JSON.stringify(decision, null, 2) }],
      };
    },
  );

  server.registerTool(
    "check_threshold",
    {
      title: "Check Threshold",
      description: "Check whether any provider has breached the configured threshold.",
      inputSchema: {
        threshold: z.number().optional(),
      },
    },
    async ({ threshold }) => {
      const policy = loadPolicy(options.configPath);
      if (threshold !== undefined) policy.threshold = threshold;

      const evaluated = await getEvaluatedQuotas(adapterOptions, policy);
      const frozenProviders = evaluated.filter((p) => p.status === "frozen").map((p) => p.provider);
      const lowProviders = evaluated.filter((p) => p.status === "low").map((p) => p.provider);
      const breached = frozenProviders.length > 0;

      const result = {
        breached,
        threshold: policy.threshold,
        frozenProviders,
        lowProviders,
        summary: breached
          ? `${frozenProviders.length} provider(s) frozen: ${frozenProviders.join(", ")}`
          : "All providers above threshold.",
      };

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "get_policy",
    {
      title: "Get Policy",
      description: "Return the currently active quota-guard policy configuration.",
      inputSchema: {},
    },
    async () => {
      const policy = loadPolicy(options.configPath);
      return {
        content: [{ type: "text", text: JSON.stringify(policy, null, 2) }],
      };
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  log("MCP server started (stdio transport).");
}
