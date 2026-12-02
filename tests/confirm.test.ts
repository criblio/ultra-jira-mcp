// Deletes on JIRA_CONFIRM_ACTIONS ask the user first: through the
// jira_issue tool in classic mode, and through a --confirm-token round
// trip in code-api mode. Uses a stub JiraClient; no live Jira.

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { callBridge } from "ultra-mcp-toolkit/bridge";
import { createConfirmTokens } from "ultra-mcp-toolkit/confirm";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { JiraClient } from "../src/auth/jira-client.js";
import { bootCodeApi, type BootedCodeApi } from "../src/codeapi/boot.js";
import { DEFAULT_CONFIRM_ACTIONS } from "../src/config.js";
import { createJiraServer } from "../src/server.js";
import { getV2Tools } from "../src/tools/v2/index.js";

function stubClient() {
  const del = vi.fn(async () => ({}));
  const get = vi.fn(async () => ({ key: "PROJ-1", fields: { summary: "S" } }));
  const client = {
    get,
    post: vi.fn(async () => ({})),
    put: vi.fn(async () => ({})),
    delete: del,
    agileGet: vi.fn(async () => ({})),
    agilePost: vi.fn(async () => ({})),
    agilePut: vi.fn(async () => ({})),
    agileDelete: vi.fn(async () => ({})),
  } as unknown as JiraClient;
  return { client, del, get };
}

type Answer = { action: "accept"; content: Record<string, unknown> } | { action: "decline" };

async function connect(mcp: ReturnType<typeof createJiraServer>, answer?: Answer) {
  let prompts = 0;
  let lastMessage = "";
  const client = new Client({ name: "c", version: "0" }, { capabilities: answer ? { elicitation: { form: {} } } : {} });
  if (answer) {
    client.setRequestHandler("elicitation/create", async (req) => {
      prompts++;
      lastMessage = (req.params as { message: string }).message;
      return answer;
    });
  }
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcp.connect(st), client.connect(ct)]);
  return { client, prompts: () => prompts, lastMessage: () => lastMessage };
}

const text = (r: unknown) => ((r as { content: Array<{ text: string }> }).content[0] ?? { text: "" }).text;

describe("classic mode: jira_issue delete", () => {
  function server(client: JiraClient) {
    return createJiraServer({
      modeState: { mode: "classic", tools: getV2Tools() },
      getClient: () => client,
      disabledActions: [],
      confirm: { actions: [...DEFAULT_CONFIRM_ACTIONS] },
    });
  }

  it("deletes after the user types the issue key back", async () => {
    const { client, del } = stubClient();
    const c = await connect(server(client), { action: "accept", content: { confirmation: "PROJ-1" } });
    const r = await c.client.callTool({ name: "jira_issue", arguments: { action: "delete", issueIdOrKey: "PROJ-1" } });
    expect(r.isError).toBeFalsy();
    expect(c.prompts()).toBe(1);
    expect(c.lastMessage()).toContain("issue.delete");
    expect(del).toHaveBeenCalledTimes(1);
    await c.client.close();
  });

  it("does not delete on a wrong key or a decline", async () => {
    for (const answer of [
      { action: "accept" as const, content: { confirmation: "PROJ-2" } },
      { action: "decline" as const },
    ]) {
      const { client, del } = stubClient();
      const c = await connect(server(client), answer);
      const r = await c.client.callTool({ name: "jira_issue", arguments: { action: "delete", issueIdOrKey: "PROJ-1" } });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain("issue.delete was not run");
      expect(del).not.toHaveBeenCalled();
      await c.client.close();
    }
  });

  it("deletes as before when the client can't show a prompt", async () => {
    const { client, del } = stubClient();
    const c = await connect(server(client));
    const r = await c.client.callTool({ name: "jira_issue", arguments: { action: "delete", issueIdOrKey: "PROJ-1" } });
    expect(r.isError).toBeFalsy();
    expect(del).toHaveBeenCalledTimes(1);
    await c.client.close();
  });

  it("never asks for reads", async () => {
    const { client, get } = stubClient();
    const c = await connect(server(client), { action: "decline" });
    const r = await c.client.callTool({ name: "jira_issue", arguments: { action: "get", issueIdOrKey: "PROJ-1" } });
    expect(r.isError).toBeFalsy();
    expect(c.prompts()).toBe(0);
    expect(get).toHaveBeenCalled();
    await c.client.close();
  });
});

describe("code-api mode: --confirm-token round trip", () => {
  let booted: BootedCodeApi | undefined;
  afterEach(async () => {
    await booted?.bridge.close();
    booted = undefined;
  });

  it("refuses the delete over the bridge, then runs it with a token from jira_code_api", async () => {
    const { client, del } = stubClient();
    const tokens = createConfirmTokens();
    const confirm = { actions: [...DEFAULT_CONFIRM_ACTIONS], tokens };
    booted = await bootCodeApi({ client, cleanupSessions: false, discovery: false, confirm });

    const refused = await callBridge(booted.bridge.address, "issue.delete", { issueIdOrKey: "PROJ-1" }).catch(
      (e: Error) => e,
    );
    expect((refused as Error).name).toBe("ConfirmationRequired");
    expect((refused as Error).message).toContain('Call the jira_code_api tool with {"confirm":{"operation":"issue.delete"');
    expect(del).not.toHaveBeenCalled();

    const mcp = createJiraServer({
      modeState: { mode: "code-api", bridge: booted.bridge, ctx: booted.ctx },
      getClient: () => client,
      disabledActions: [],
      confirm,
    });
    const c = await connect(mcp, { action: "accept", content: { confirmation: "PROJ-1" } });
    const r = await c.client.callTool({
      name: "jira_code_api",
      arguments: { confirm: { operation: "issue.delete", args: { issueIdOrKey: "PROJ-1" } } },
    });
    expect(c.prompts()).toBe(1);
    const { confirmToken } = JSON.parse(text(r)) as { confirmToken: string };

    await callBridge(booted.bridge.address, "issue.delete", { issueIdOrKey: "PROJ-1" }, { confirmToken });
    expect(del).toHaveBeenCalledTimes(1);
    await c.client.close();
  });

  it("still returns the CLI path and socket when called without confirm", async () => {
    const { client } = stubClient();
    booted = await bootCodeApi({ client, cleanupSessions: false, discovery: false });
    const mcp = createJiraServer({
      modeState: { mode: "code-api", bridge: booted.bridge, ctx: booted.ctx },
      getClient: () => client,
      disabledActions: [],
    });
    const c = await connect(mcp);
    const r = await c.client.callTool({ name: "jira_code_api", arguments: {} });
    expect(JSON.parse(text(r))).toMatchObject({ socketEnv: "JIRA_MCP_SOCKET" });
    await c.client.close();
  });
});
