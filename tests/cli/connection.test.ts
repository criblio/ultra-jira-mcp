import { describe, expect, it } from "vitest";

import { findStaleSocket, notConnectedMessage, staleSocketMessage } from "../../src/cli/connection.js";

describe("findStaleSocket", () => {
  const gone = () => false;
  const there = () => true;
  const env = { JIRA_MCP_SOCKET: "/tmp/s/ipc.sock" };

  it("reports a socket path that no longer exists for an operation", () => {
    expect(findStaleSocket(env, ["issue.get", "--issueIdOrKey=A-1"], gone)).toBe("/tmp/s/ipc.sock");
  });

  it("is quiet when the socket exists or isn't set", () => {
    expect(findStaleSocket(env, ["issue.get"], there)).toBeUndefined();
    expect(findStaleSocket({}, ["issue.get"], gone)).toBeUndefined();
    expect(findStaleSocket({ JIRA_MCP_SOCKET: "" }, ["issue.get"], gone)).toBeUndefined();
  });

  it("skips help, meta commands, empty argv, and TCP addresses", () => {
    expect(findStaleSocket(env, [], gone)).toBeUndefined();
    expect(findStaleSocket(env, ["--help"], gone)).toBeUndefined();
    expect(findStaleSocket(env, ["issue.get", "--help"], gone)).toBeUndefined();
    expect(findStaleSocket(env, ["issue.get", "-h"], gone)).toBeUndefined();
    expect(findStaleSocket(env, ["install-skill", "--force"], gone)).toBeUndefined();
    expect(findStaleSocket({ JIRA_MCP_SOCKET: "tcp:127.0.0.1:5000" }, ["issue.get"], gone)).toBeUndefined();
  });
});

describe("messages", () => {
  it("lead with the socket and the code-api tool, then standalone setup", () => {
    const msg = notConnectedMessage(["JIRA_EMAIL", "JIRA_API_TOKEN"]);
    expect(msg.split("\n")[0]).toBe("No JIRA_MCP_SOCKET is set, and direct mode is missing JIRA_EMAIL, JIRA_API_TOKEN.");
    expect(msg).toContain("jira_code_api tool");
    expect(msg).toContain("rather than switching to a different Jira client");
    expect(msg.indexOf("jira_code_api")).toBeLessThan(msg.indexOf("standalone use"));
  });

  it("tell the agent to fetch a fresh address for a stale socket", () => {
    expect(staleSocketMessage("/x/ipc.sock")).toMatch(
      /^jira-cli: JIRA_MCP_SOCKET points at \/x\/ipc\.sock, which no longer exists\..*jira_code_api tool again/,
    );
  });
});
