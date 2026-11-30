import { describe, expect, it } from "vitest";

import { notConnectedMessage } from "../../src/cli/connection.js";

describe("notConnectedMessage", () => {
  it("leads with the missing server and the code-api tool, then standalone setup", () => {
    const msg = notConnectedMessage(["JIRA_EMAIL", "JIRA_API_TOKEN"]);
    expect(msg.split("\n").slice(0, 2)).toEqual([
      "No running jira MCP server was found for this session (JIRA_MCP_SOCKET is unset),",
      "and direct mode is missing JIRA_EMAIL, JIRA_API_TOKEN.",
    ]);
    expect(msg).toContain("jira_code_api tool");
    expect(msg).toContain("rather than switching to a different Jira client");
    expect(msg.indexOf("jira_code_api")).toBeLessThan(msg.indexOf("standalone use"));
  });
});
