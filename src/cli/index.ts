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
import { SOCKET_ENV } from "./connection.js";
import { callDirect } from "./direct.js";
import { JIRA_SKILL_DIR } from "../skill-dir.js";

const argv = process.argv.slice(2);

const cli = createCli({
  cliName: "jira-cli",
  socketEnvVar: SOCKET_ENV,
  // Named in the toolkit's errors when no server can be reached.
  codeApiToolName: "jira_code_api",
  manifest: operations,
  callDirect,
  // Same directory the server serves over MCP; installs into
  // ~/.claude/skills/jira for hosts that don't load skills from servers.
  skillDir: JIRA_SKILL_DIR,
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
