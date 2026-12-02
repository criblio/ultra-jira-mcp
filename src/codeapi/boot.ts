// Code-api startup glue.
//
// Three steps wrap together at server boot in code-api mode:
//
//   1. Sweep stale session dirs (>24h old) under the cache root.
//   2. Resolve the bundled `jira-cli` binary path relative to this
//      compiled module's location.
//   3. Start the IPC bridge, set `JIRA_MCP_SOCKET` in this process's
//      env, and publish the address for discovery so `jira-cli` finds
//      the bridge from a host shell, which doesn't inherit our env.
//
// The toolkit ships a `bootCodeApi` helper that does steps (1) and (3)
// generically, but jira-mcp's bridge needs an explicit socket-prefix
// override (preserving the v2 `jmcp-<hash>.sock` filename) that the
// toolkit's helper doesn't surface. So we orchestrate the steps
// ourselves and call jira-mcp's own `startBridge`, which handles the
// prefix and the agile-vs-platform routing executor.

import * as path from "node:path";
import { fileURLToPath } from "node:url";

import type { JiraClient } from "../auth/jira-client.js";
import { operations } from "../core/operations.js";
import { jiraSandbox } from "../core/sandbox.js";
import { publishBridgeAddress, type DiscoveryOpts } from "ultra-mcp-toolkit/bridge";

import { SOCKET_ENV } from "../cli/connection.js";
import { startBridge, type BridgeServer } from "./bridge.js";
import type { ConfirmTokens } from "ultra-mcp-toolkit/confirm";

import { JIRA_CODE_API_TOOL_NAME, type CodeApiToolContext } from "./tool.js";

// Resolves to build/cli/index.js at runtime. This module compiles to
// build/codeapi/boot.js, so "../cli/index.js" lands at build/cli/index.js.
// The CLI is what code-api mode hands to the agent — a single
// shell-callable binary that talks to the bridge over JIRA_MCP_SOCKET.
export function defaultCliPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", "cli", "index.js");
}

// build/script.js: the script module (src/script.ts) agents import to
// run several operations in one process.
export function defaultModulePath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", "script.js");
}

export interface BootedCodeApi {
  bridge: BridgeServer;
  ctx: CodeApiToolContext;
}

export interface BootCodeApiOpts {
  client: JiraClient;
  // Forwarded to startBridge so JIRA_DISABLED_ACTIONS rules apply to
  // bridge dispatch. Without this, an op disabled in classic mode
  // would still be reachable when a user opts into code-api.
  disabledActions?: readonly string[];
  // Operations the bridge refuses without a confirm token, and the
  // token store shared with the jira_code_api tool's confirm action.
  confirm?: { actions: readonly string[]; tokens: ConfirmTokens };
  // Override hook for tests. Production callers leave this unset.
  cliPath?: string;
  modulePath?: string;
  // Discovery overrides for tests, or false to skip publishing. The
  // namespace is always JIRA_MCP_SOCKET, matching jira-cli's lookup.
  discovery?: false | Omit<DiscoveryOpts, "namespace">;
  // When false (default true) skip the cleanup-stale-sessions sweep.
  // Tests turn this off to avoid touching siblings of their session
  // dir.
  cleanupSessions?: boolean;
}

export async function bootCodeApi(
  opts: BootCodeApiOpts,
): Promise<BootedCodeApi> {
  if (opts.cleanupSessions !== false) {
    await jiraSandbox.cleanupStaleSessions().catch(() => {
      // Best-effort. Permission failures on a stale dir shouldn't
      // block startup.
    });
  }

  const cliPath = opts.cliPath ?? defaultCliPath();

  const bridge = await startBridge({
    manifest: operations,
    client: opts.client,
    disabledActions: opts.disabledActions,
    ...(opts.confirm && opts.confirm.actions.length > 0
      ? { confirm: { ...opts.confirm, toolName: JIRA_CODE_API_TOOL_NAME } }
      : {}),
  });

  // Children of this process inherit the variable. Host shells
  // (Claude Code's Bash tool) are siblings, so they find the bridge
  // through the published discovery record instead; otherwise agents
  // had to prefix every command with JIRA_MCP_SOCKET=<address>.
  process.env[SOCKET_ENV] = bridge.address;

  if (opts.discovery !== false) {
    try {
      const published = await publishBridgeAddress(bridge.address, {
        ...opts.discovery,
        namespace: SOCKET_ENV,
      });
      const close = bridge.close.bind(bridge);
      bridge.close = async () => {
        await published.remove().catch(() => {});
        await close();
      };
    } catch (err) {
      // The explicit prefix still works without discovery.
      console.error(`jira-mcp: bridge discovery unavailable: ${(err as Error).message}`);
    }
  }

  return {
    bridge,
    ctx: { cliPath, socketAddress: bridge.address, modulePath: opts.modulePath ?? defaultModulePath() },
  };
}
