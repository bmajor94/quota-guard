# quota-guard

[![CI](https://github.com/bmajor94/quota-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/bmajor94/quota-guard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

![quota-guard demo](assets/demo.svg)

**Never let a dead quota stall your AI coding agent.** `quota-guard` watches usage
across Claude, Codex, Gemini, Antigravity, Grok (and anything else you plug in),
flags providers that are about to run dry, and tells your supervisor agent which
one to fall back to — automatically.

## Demo

```text
$ quota-guard check --mock examples/mock-quotas.json
PROVIDER     STATUS  MIN REMAINING %  SOURCE  UPDATED AT
-----------  ------  ---------------  ------  ----------------------------------
claude       FROZEN  5%               oauth   2026-12-06T15:00:00Z
codex        OK      74%              oauth   2026-12-06T15:00:00Z
gemini       LOW     18%              oauth   2026-12-06T15:00:00Z
antigravity  OK      90%              auto    2026-12-06T15:00:00Z
grok         ERROR   n/a              auto    error: No available fetch strategy

$ quota-guard route coding --mock examples/mock-quotas.json
Task: coding
Selected agent: codex
Provider: codex
Tier: fallback
Reason: Primary/earlier candidates unavailable; selected fallback provider "codex" (status: ok).
Frozen providers: claude
```

## The problem

You're running a multi-agent setup (Claude Code, Cursor, Antigravity, Grok Build...)
and one provider's quota silently hits zero mid-task. The agent either fails hard
or keeps retrying a provider that can't respond. There's no shared, declarative
source of truth for "who's healthy right now, and who do I call next?"

## The solution

`quota-guard` is a small CLI + [MCP](https://modelcontextprotocol.io) server that:

- Polls provider quotas (via `codexbar` CLI, a native xAI/Grok adapter, or a mock fixture)
- Classifies each provider as `ok`, `low`, `frozen`, or `error` against a YAML policy
- Recommends the next agent for a task (`primary` → `fallback` → `emergency`)
- Emits alerts/webhooks on state transitions (`ok → low → frozen → recovered`)
- Exposes all of this as MCP tools so any MCP-aware agent can call it directly

## Architecture

```mermaid
flowchart LR
    A[codexbar usage --format json] -->|adapter| B(quota-guard core)
    M[mock fixture JSON] -->|adapter| B
    B --> C{policy.yaml}
    C --> D[evaluateQuotas]
    D --> E[recommendAgent]
    D --> F[detectTransitions]
    E --> G[CLI: route]
    D --> H[CLI: check / watch]
    F --> I[webhook / stderr alert]
    B --> J[MCP Server: check_quotas, recommend_agent, check_threshold, get_policy]
    J --> K[Claude Code / Cursor / Antigravity / Grok Build]
```

## Quickstart

The package is published as [`quota-guard-mcp`](https://www.npmjs.com/package/quota-guard-mcp)
on npm (the plain `quota-guard` name was already taken). Installing it gives
you **two** equivalent binaries: `quota-guard` and `quota-guard-mcp`.

```bash
npm install -g quota-guard-mcp

# Try it instantly with bundled mock data — no real provider needed
npx quota-guard-mcp check --mock examples/mock-quotas.json
npx quota-guard-mcp route coding --mock examples/mock-quotas.json

# Write a starter policy file in the current directory
npx quota-guard-mcp init

# Live check against real codexbar data (+ native xAI/Grok if XAI_API_KEY is set)
quota-guard check --json
quota-guard route coding
quota-guard watch --interval 30 --webhook https://example.com/hooks/quota
```

### `check`

```
quota-guard check [--json] [--threshold <n>] [--fail-below <n>] [--config <path>] [--mock <file>]
```

Prints a quota table (or JSON). `--fail-below <n>` exits with code `2` if any
provider's remaining quota drops to or below `n`% — handy as a CI/pipeline gate.

### `route <task>`

```
quota-guard route <task> [--json] [--threshold <n>] [--config <path>] [--mock <file>]
```

Prints the recommended agent/provider for `<task>` (e.g. `coding`, `architecture`,
`review`, `lightweight`), the routing tier it was picked from, and why.

### `watch`

```
quota-guard watch [--interval <sec>] [--threshold <n>] [--webhook <url>] [--json] [--config <path>] [--mock <file>]
```

Polls on an interval and prints/POSTs an alert whenever a provider crosses into
`low`, `frozen`, or recovers to `ok`.

### `init`

```
quota-guard init [--force]
```

Writes a well-commented `quota-guard.yaml` starter policy to the current directory.

## MCP Server setup

`quota-guard mcp` starts a stdio MCP server (never writes to stdout — only stderr —
so it's safe to pipe directly into any MCP client). It exposes:

| Tool | Description |
|---|---|
| `check_quotas` | Live snapshot + frozen/low provider lists |
| `recommend_agent` | Routing decision for a task |
| `check_threshold` | `{ breached, threshold, frozenProviders, lowProviders, summary }` |
| `get_policy` | The active policy config |

### Claude Code

```json
{
  "mcpServers": {
    "quota-guard": {
      "command": "npx",
      "args": ["quota-guard-mcp", "mcp"]
    }
  }
}
```

### Cursor

Add to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "quota-guard": {
      "command": "npx",
      "args": ["quota-guard-mcp", "mcp"]
    }
  }
}
```

### Antigravity / Grok Build

Point your agent's MCP server config at the same `npx quota-guard mcp` command
(or a global install's `quota-guard mcp` binary) — stdio transport works
identically across MCP-compliant clients.

## Native xAI / Grok adapter

Set `XAI_API_KEY` and `quota-guard` automatically layers a native Grok quota
check on top of `codexbar`, no extra config needed:

```bash
export XAI_API_KEY=xai-...
quota-guard check
```

It calls `GET https://api.x.ai/v1/models` and reads the standard
`x-ratelimit-*` response headers to compute live request/token remaining
percentages for `grok`. A `429` is reported as `frozen` (0% remaining); auth
failures and network errors are reported as `error` without ever leaking the
API key. If both `codexbar` and the native adapter report on `grok`, the
`CompositeAdapter` prefers the successful, more specific result.

## Example `quota-guard.yaml`

```yaml
threshold: 10
warnThreshold: 25
skipOnError: true

providers:
  - claude
  - codex
  - gemini
  - antigravity
  - grok

tasks:
  coding:
    primary: claude
    fallback:
      - codex
      - gemini
    emergency: grok
```

See [`examples/quota-guard.yaml`](examples/quota-guard.yaml) for the full
annotated version covering `architecture`, `review`, and `lightweight` tasks.

## Extending with custom adapters

`quota-guard` reads quotas through the `QuotaAdapter` interface
(`src/types.ts`) — implement `fetchQuotas(providers?)` returning
`ProviderQuota[]` and register it in `src/adapters/index.ts` to support a new
quota source beyond CodexBar.

## Contributing

Issues and PRs welcome. Run `npm run typecheck && npm test` before submitting.

## License

MIT © 2026 quota-guard contributors
