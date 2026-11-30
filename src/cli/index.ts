#!/usr/bin/env node
// jira-cli — shell client for Jira.
//
// All argv parsing, help rendering, bridge round-trip, install-skill
// dispatch, and the trimmed-summary + `ref:` stdout layout live in
// `ultra-mcp-toolkit/cli`. This file wires in the Jira-specific
// bits: the operation manifest, the direct-mode handler (which builds
// a JiraClient in-process when no socket is configured), the SKILL.md
// content, and the env vars to mention in the help text.

import { createCli } from "ultra-mcp-toolkit/cli";

import { operations } from "../core/operations.js";
import { findStaleSocket, staleSocketMessage } from "./connection.js";
import { callDirect } from "./direct.js";
import { SKILL_CONTENT } from "./install-skill.js";

const argv = process.argv.slice(2);

// A reused address after a server restart otherwise fails as a bare
// `SocketError: connect ENOENT`, which doesn't tell the agent what to do.
const stale = findStaleSocket(process.env, argv);
if (stale) {
  process.stderr.write(staleSocketMessage(stale));
  process.exit(1);
}

const cli = createCli({
  cliName: "jira-cli",
  socketEnvVar: "JIRA_MCP_SOCKET",
  manifest: operations,
  callDirect,
  skillContent: SKILL_CONTENT,
  skillSlug: "jira",
  directModeEnvVars: ["JIRA_HOST", "JIRA_EMAIL", "JIRA_API_TOKEN"],
});

void cli.run(argv).then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(
      `jira-cli: unexpected error: ${(err as Error).stack ?? err}\n`,
    );
    process.exit(1);
  },
);
