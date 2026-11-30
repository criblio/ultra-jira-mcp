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

import { JiraApiError, type JiraClient } from "./auth/jira-client.js";
import { SKILLS_DIR } from "./skill-dir.js";
import type { BridgeServer } from "./codeapi/bridge.js";
import {
  buildCodeApiToolResponse,
  jiraCodeApiToolDefinition,
  type CodeApiToolContext,
} from "./codeapi/tool.js";
import { resourceDefinitions, resourceTemplates, handleResource } from "./resources/index.js";
import { getV2Tools, handleV2Tool } from "./tools/v2/index.js";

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
}

export function createJiraServer(opts: JiraServerOptions): McpServer {
  const { modeState, getClient, disabledActions } = opts;
  const mcp = new McpServer({ name: "ultra-jira-mcp", version: SERVER_VERSION });

  // McpServer validates arguments against these schemas before the
  // handler runs, so they must accept every action's shape (see the
  // anyOf merge in tools/v2/dispatcher.ts). Unknown tools get -32602.
  if (modeState.mode === "code-api") {
    const def = jiraCodeApiToolDefinition;
    mcp.registerTool(
      def.name,
      { description: def.description, inputSchema: fromJsonSchema(def.inputSchema as JsonSchemaType) },
      async () => textResponse(buildCodeApiToolResponse(modeState.ctx)),
    );
  } else {
    for (const tool of modeState.tools) {
      mcp.registerTool(
        tool.name,
        { description: tool.description, inputSchema: fromJsonSchema(tool.inputSchema as JsonSchemaType) },
        async (args) => {
          try {
            return textResponse(
              await handleV2Tool(getClient(), tool.name, (args ?? {}) as Record<string, unknown>, disabledActions),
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

function textResponse(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function errorResponse(error: unknown) {
  if (error instanceof JiraApiError) {
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            { error: error.message, statusCode: error.statusCode, details: error.response },
            null,
            2,
          ),
        },
      ],
      isError: true,
    };
  }
  if (error instanceof Error) {
    return {
      content: [{ type: "text" as const, text: JSON.stringify({ error: error.message }, null, 2) }],
      isError: true,
    };
  }
  return {
    content: [
      { type: "text" as const, text: JSON.stringify({ error: "Unknown error occurred" }, null, 2) },
    ],
    isError: true,
  };
}
