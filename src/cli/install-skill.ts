// `jira-cli install-skill` — write a Claude Code skill that teaches
// the agent how to call this CLI.
//
// Without a skill the agent has no in-band way to discover that the
// CLI exists in standalone (no-MCP) deployments. The MCP path
// teaches the agent via the `jira_code_api` tool's response; the
// standalone path needs an out-of-band hint, and a skill is the
// idiomatic shape — loaded on demand by the harness when the user
// mentions Jira, rather than burning context every session like a
// CLAUDE.md entry would.
//
// The subcommand is intentionally small: render a fixed SKILL.md
// string to ~/.claude/skills/jira/SKILL.md, refusing to overwrite
// unless --force is passed. --print dumps to stdout for users who
// want to inspect or hand-place the file.

import {
  installSkill as toolkitInstallSkill,
  type InstallSkillResult,
} from "ultra-mcp-toolkit/cli";

// SKILL.md body. The trigger description is deliberately conservative:
// "explicit mention of Jira / JQL / ticket lookup" rather than "any
// PROJ-123 sighting" — non-Jira codebases use ticket-shaped strings
// for unrelated identifiers, and false-positive activations are more
// annoying than missed ones.
//
// The body teaches the *shape* of the CLI, not the operations:
// `jira-cli --help` is the source of truth for the operation list,
// and re-listing it here would rot fast. Naming a few common ops
// keeps first-call discovery cheap without setting up a maintenance
// burden.
export const SKILL_CONTENT = `---
name: jira
description: >-
  Query Jira tickets, comments, sprints, boards, and JQL searches via the
  bundled jira-cli shell binary. Use when the user mentions Jira/JIRA,
  asks to look up a ticket by key, references JQL, or asks about sprint
  or board state.
---
# Jira CLI

Query Jira from the shell with \`jira-cli\`. It reaches Jira one of two ways:

- **Through the jira MCP server**, when it is connected in this session
  (it exposes a \`jira_code_api\` tool). Call that tool once: it returns
  the CLI path and a socket address. Prefix every command with
  \`JIRA_MCP_SOCKET=<socketAddress>\`; each shell command starts fresh, so
  the prefix does not carry over. If a command says the socket no longer
  exists, the server restarted: call \`jira_code_api\` again.
- **Standalone**, with credentials in the environment (see Credentials):

  \`\`\`bash
  npx -y -p github:criblio/ultra-jira-mcp jira-cli <op> [--flag=value ...]
  \`\`\`

When a call fails, read its error before reaching for a different Jira
client: it says whether the socket or the credentials are missing.

## First call in a session

Run \`jira-cli --help\` once to see every operation. The list is stable
across calls — don't re-fetch it on every Jira task.

For a specific operation's flags: \`jira-cli <op> --help\`.

## Common operations

- \`issue.get --issueIdOrKey=KEY-123\` — fetch one ticket
- \`search.issues --jql='project = PROJ ORDER BY updated DESC' --fields=summary,status --maxResults=10\` — JQL search
- \`comment.list --issueIdOrKey=KEY-123 --maxResults=100\` — list comments
- \`comment.add --issueIdOrKey=KEY-123 --body='Markdown is fine here.'\` — add a comment
- \`issue.create --fields=@/tmp/issue.json\` — create a ticket (see below)

## Creating and updating tickets

\`issue.create\` and \`issue.update\` take Jira's \`fields\` object. Write it
to a file and pass \`--fields=@<path>\`; the file's JSON is parsed.
\`description\` and comment \`body\` accept markdown, which is converted to
Atlassian Document Format for you. Use a quoted heredoc (\`<<'EOF'\`) so
the shell leaves \`$\`, backticks, and \`!\` alone:

\`\`\`bash
cat > /tmp/issue.json <<'EOF'
{
  "project": { "key": "PROJ" },
  "issuetype": { "name": "Task" },
  "summary": "Short summary",
  "description": "What and why, in **markdown**.\\n\\n- first point\\n- second point"
}
EOF
jira-cli issue.create --fields=@/tmp/issue.json
\`\`\`

Add \`"parent": { "key": "EPIC-1" }\` to put the ticket under an epic. The
summary printed on success includes the new ticket's \`key\`.

## Subtasks

Subtasks aren't a JQL link type. To find children of KEY-123, use
\`parent = "KEY-123"\` in JQL on \`search.issues\`. The parent's own
\`fields.subtasks\` array (visible in \`issue.get\`'s response) is also fine.

## Output shape

Every successful call prints:

1. A trimmed summary as JSON on stdout (the fields agents usually need —
   key, summary, status, description, etc.)
2. A final line of the form \`ref: /path/to/full.json\` pointing at the
   complete untrimmed Jira response on disk. \`cat\` that file when the
   summary leaves out detail you need.

## Credentials

Standalone mode reads \`JIRA_HOST\`, \`JIRA_EMAIL\`, and \`JIRA_API_TOKEN\`
from its own environment (or a \`.env.local\` in the cwd). The agent never
sees these; never put them on the command line.

If a call fails with "No JIRA_MCP_SOCKET is set, and direct mode is
missing ...": when the jira MCP server is connected, call
\`jira_code_api\` and rerun with the socket prefix. Only when there is no
jira MCP server, ask the user to set the variables.

## Disabled actions

\`JIRA_DISABLED_ACTIONS\` (e.g. \`issue.delete,project.delete\`) is honored
end-to-end. Calls to disabled operations error before any HTTP request.
`;

export interface InstallSkillOpts {
  // Force overwrite if SKILL.md already exists. Without this, an
  // existing file aborts the install — protects the user from
  // accidentally clobbering customizations they made to the skill.
  force?: boolean;
  // Print the rendered SKILL.md to stdout instead of writing it.
  // Useful for piping into another location, or just inspecting
  // before installing.
  print?: boolean;
  // Override target dir. Production uses ~/.claude/skills/jira;
  // tests pass a tmpdir. Not a public CLI flag — the CLI builds the
  // production path from os.homedir().
  targetDir?: string;
}

export type { InstallSkillResult };

// Wraps the toolkit's generic skill installer with the Jira slug + the
// local SKILL_CONTENT pre-baked. Public surface unchanged so the test
// continues to call `installSkill({ targetDir })` and assert on
// SKILL_CONTENT roundtrip.
export async function installSkill(
  opts: InstallSkillOpts = {},
): Promise<InstallSkillResult> {
  return toolkitInstallSkill({
    content: SKILL_CONTENT,
    slug: "jira",
    force: opts.force,
    print: opts.print,
    targetDir: opts.targetDir,
  });
}
