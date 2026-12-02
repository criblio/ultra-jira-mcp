// MCP SDK v2's McpServer validates tool arguments against the listed
// inputSchema before the handler runs (v1 never did). These checks run
// jira-mcp's real schemas through the SDK's own validator.

import { fromJsonSchema, type JsonSchemaType } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";

import { allConsolidatedTools, getV2Tools } from "../../../src/tools/v2/index.js";

const tools = getV2Tools();

async function validate(toolName: string, args: Record<string, unknown>) {
  const tool = tools.find((t) => t.name === toolName)!;
  const result = await fromJsonSchema(tool.inputSchema as JsonSchemaType)["~standard"].validate(args);
  return "issues" in result && result.issues ? result.issues.map((i) => i.message) : [];
}

describe("v2 tool schemas under SDK v2 argument validation", () => {
  it("accept every action of every tool", async () => {
    const failures: string[] = [];
    for (const tool of allConsolidatedTools) {
      for (const action of Object.keys(tool.actions)) {
        const issues = await validate(tool.name, { action });
        if (issues.length) failures.push(`${tool.name}.${action}: ${issues.join("; ")}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("accept jira_issue fields as a string for get and an object for create and update", async () => {
    expect(await validate("jira_issue", { action: "get", issueIdOrKey: "P-1", fields: "summary,status" })).toEqual([]);
    expect(
      await validate("jira_issue", {
        action: "create",
        fields: { project: { key: "P" }, issuetype: { name: "Task" }, summary: "S" },
      }),
    ).toEqual([]);
    expect(await validate("jira_issue", { action: "update", issueIdOrKey: "P-1", fields: { summary: "S2" } })).toEqual(
      [],
    );
  });

  it("still reject wrong types and unknown actions", async () => {
    expect(await validate("jira_issue", { action: "get", issueIdOrKey: 42 })).not.toEqual([]);
    expect(await validate("jira_issue", { action: "nope" })).not.toEqual([]);
  });
});
