// Builds one Jira MCP server (an SDK v2 `McpServer`).
//
// The toolkit's boot helpers call this as a factory: stdio builds one
// per connection (plus one for a discarded `server/discover` probe),
// shared HTTP mode one per 2025 session or per 2026-07-28 request, each
// with a `JiraClient` for that caller's credentials. Keep it cheap and
// keep shared state (the client, the code-api bridge) outside.

import { createRequire } from "node:module";

import {
  fromJsonSchema,
  McpServer,
  ResourceTemplate,
  type JsonSchemaType,
  type ReadResourceResult,
} from "@modelcontextprotocol/server";

import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import {
  confirmForCodeApi,
  confirmGate,
  type CodeApiConfirmInput,
  type ConfirmPolicy,
  type ConfirmTokens,
} from "ultra-mcp-toolkit/confirm";

import { JiraApiError, type JiraClient } from "./auth/jira-client.js";
import { SKILLS_DIR } from "./skill-dir.js";
import type { BridgeServer } from "./codeapi/bridge.js";
import {
  buildCodeApiToolResponse,
  jiraCodeApiToolDefinition,
  type CodeApiToolContext,
} from "./codeapi/tool.js";
import { resourceDefinitions, resourceTemplates, handleResource } from "./resources/index.js";
import { getV2Tools, handleV2Tool, toolByName } from "./tools/v2/index.js";
import { operations } from "./core/operations.js";
import type { Operation } from "./core/manifest.js";

// Reported to clients in `initialize`. Read from package.json (one
// level up from both src/ and build/) so it can't drift from releases;
// it said "2.0.0" from 2.1 onward.
const SERVER_VERSION: string = (
  createRequire(import.meta.url)("../package.json") as { version: string }
).version;

export type ModeState =
  | { mode: "classic"; tools: ReturnType<typeof getV2Tools> }
  | { mode: "code-api"; bridge: BridgeServer; ctx: CodeApiToolContext };

export interface JiraServerOptions {
  modeState: ModeState;
  getClient: () => JiraClient;
  disabledActions: readonly string[];
  // The bundled skill, loaded once at startup (see loadJiraSkills).
  skills?: { attach(mcp: McpServer): void };
  // Operations that ask the user first (JIRA_CONFIRM_ACTIONS), and in
  // code-api mode the token store the bridge checks.
  confirm?: { actions: readonly string[]; tokens?: ConfirmTokens };
  // Local-file read policy for classic tool calls (see core/local-files.ts).
  // Undefined = stdio, paths read as given. Shared HTTP passes its
  // JIRA_MCP_FILE_ROOTS list, or [] to refuse every local path.
  localFileRoots?: readonly string[];
}

export function createJiraServer(opts: JiraServerOptions): McpServer {
  const { modeState, getClient, disabledActions } = opts;
  const policy: ConfirmPolicy = { actions: opts.confirm?.actions ?? [], configHint: "JIRA_CONFIRM_ACTIONS" };
  const mcp = new McpServer({ name: "ultra-jira-mcp", version: SERVER_VERSION });

  // McpServer validates arguments against these schemas before the
  // handler runs, so they must accept every action's shape (see the
  // anyOf merge in tools/v2/dispatcher.ts). Unknown tools get -32602.
  if (modeState.mode === "code-api") {
    const def = jiraCodeApiToolDefinition;
    mcp.registerTool(
      def.name,
      { description: def.description, inputSchema: fromJsonSchema(def.inputSchema as JsonSchemaType) },
      async (args, ctx) => {
        // The bridge refused an operation on the confirm list; ask the
        // user here and hand back a single-use token for --confirm-token.
        const confirm = (args as { confirm?: CodeApiConfirmInput } | undefined)?.confirm;
        if (confirm && opts.confirm?.tokens) {
          return confirmForCodeApi(mcp, ctx, confirm, { manifest: operations, tokens: opts.confirm.tokens, policy });
        }
        return textResponse(buildCodeApiToolResponse(modeState.ctx));
      },
    );
  } else {
    for (const tool of modeState.tools) {
      mcp.registerTool(
        tool.name,
        { description: tool.description, inputSchema: fromJsonSchema(tool.inputSchema as JsonSchemaType) },
        async (rawArgs, ctx) => {
          const args = (rawArgs ?? {}) as Record<string, unknown>;
          // Before anything with side effects: on a prompt round the SDK
          // runs this handler again with the user's answer.
          const op = operationFor(tool.name, args.action);
          if (op) {
            const { action: _action, full: _full, ...opArgs } = args;
            const gate = confirmGate(mcp, ctx, op, opArgs, policy);
            if (gate.kind === "ask") return gate.result;
            if (gate.kind === "stop") return { content: [{ type: "text" as const, text: gate.message }], isError: true };
          }
          try {
            return textResponse(
              await handleV2Tool(getClient(), tool.name, args, disabledActions, opts.localFileRoots),
            );
          } catch (error) {
            return errorResponse(error);
          }
        },
      );
    }
  }

  const read = async (uri: URL): Promise<ReadResourceResult> => {
    try {
      return await handleResource(getClient(), uri.href);
    } catch (error) {
      if (error instanceof JiraApiError) {
        throw new Error(`Jira API error (${error.statusCode}): ${error.message}`);
      }
      throw error;
    }
  };
  for (const r of resourceDefinitions) {
    mcp.registerResource(r.name, r.uri, { description: r.description, mimeType: r.mimeType }, read);
  }
  for (const t of resourceTemplates) {
    mcp.registerResource(
      t.name,
      new ResourceTemplate(t.uriTemplate, { list: undefined }),
      { description: t.description, mimeType: t.mimeType },
      (uri) => read(uri),
    );
  }

  // Serves skills/jira over the MCP skills extension: skills/list,
  // skill:// reads, and the capability, beside the jira:// resources.
  opts.skills?.attach(mcp);

  return mcp;
}

// The manifest operation behind a consolidated tool's action, if any.
function operationFor(toolName: string, action: unknown): Operation | undefined {
  if (typeof action !== "string") return undefined;
  const name = toolByName.get(toolName)?.actions[action]?.operation;
  return name ? operations.find((o) => o.name === name) : undefined;
}

// Loads skills/ once. The catalog is attached to every server the
// factory builds. A broken skill directory shouldn't stop the server,
// so failures are logged and the server runs without skills.
export async function loadJiraSkills(): Promise<{ attach(mcp: McpServer): void } | undefined> {
  try {
    return await loadSkills(SKILLS_DIR, { cacheHint: { ttlMs: 60 * 60 * 1000, cacheScope: "public" } });
  } catch (error) {
    console.error(`ultra-jira-mcp: skills not served: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

// --- Response helpers --------------------------------------------------

// Compact JSON: a model reads these, and indentation was 15-20% of each
// response.
function textResponse(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
}

function errorResponse(error: unknown) {
  if (error instanceof JiraApiError) {
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: error.message,
            statusCode: error.statusCode,
            details: error.response,
          }),
        },
      ],
      isError: true,
    };
  }
  if (error instanceof Error) {
    return {
      content: [{ type: "text" as const, text: JSON.stringify({ error: error.message }) }],
      isError: true,
    };
  }
  return {
    content: [
      { type: "text" as const, text: JSON.stringify({ error: "Unknown error occurred" }) },
    ],
    isError: true,
  };
}
