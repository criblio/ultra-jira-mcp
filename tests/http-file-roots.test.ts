import { afterEach, describe, expect, it } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { HttpServerHandle } from "ultra-mcp-toolkit/http";

import type { JiraServerConfig } from "../src/config.js";
import { EMAIL_HEADER, TOKEN_HEADER, startJiraHttpServer } from "../src/http-server.js";

const BASE: JiraServerConfig = {
  host: "https://http-roots-test.atlassian.net",
  toolMode: "classic",
  toolFilter: { enabledCategories: [], disabledActions: [] },
};

describe("shared HTTP server: local file reads", () => {
  let handle: HttpServerHandle | undefined;
  const clients: Client[] = [];

  afterEach(async () => {
    await Promise.allSettled(clients.splice(0).map((c) => c.close()));
    await handle?.close();
    handle = undefined;
  });

  async function connect(h: HttpServerHandle): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(h.url), {
      requestInit: {
        headers: { [EMAIL_HEADER]: "alice@example.com", [TOKEN_HEADER]: "alice-token" },
      },
    });
    const client = new Client({ name: "test", version: "0" }, {});
    await client.connect(transport);
    clients.push(client);
    return client;
  }

  it("refuses a local attachment path when JIRA_MCP_FILE_ROOTS is unset", async () => {
    handle = await startJiraHttpServer(BASE, { port: 0 });
    const alice = await connect(handle);
    const result = await alice.callTool({
      name: "jira_attachment",
      arguments: { action: "add", issueIdOrKey: "PROJ-1", filePath: "/etc/hostname" },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("JIRA_MCP_FILE_ROOTS");
  });

  it("refuses a local attachment path outside the configured roots", async () => {
    handle = await startJiraHttpServer(BASE, { port: 0, fileRoots: ["/srv/pictures"] });
    const alice = await connect(handle);
    const result = await alice.callTool({
      name: "jira_attachment",
      arguments: { action: "add", issueIdOrKey: "PROJ-1", filePath: "/etc/hostname" },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("JIRA_MCP_FILE_ROOTS");
  });
});
