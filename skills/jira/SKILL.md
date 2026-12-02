---
name: jira
description: >-
  Query and update Jira tickets, comments, sprints, boards, and JQL searches
  via the bundled jira-cli shell binary. Use when the user mentions
  Jira/JIRA, asks to look up a ticket by key, references JQL, or asks about
  sprint or board state.
---
# Jira CLI

`jira-cli` reaches Jira one of two ways:

- **Through the jira MCP server**, when it is connected in this session (it
  exposes a `jira_code_api` tool, which returns the CLI path). `jira-cli`
  finds the running server by itself, including after a restart;
  `jira-cli status` shows how it would connect. If it reports that no server
  was found, prefix commands with the `JIRA_MCP_SOCKET=<socketAddress>` that
  `jira_code_api` returned.
- **Standalone**, with credentials in the environment (see Credentials):
  `jira-cli <op> [--flag=value ...]` after `npm install -g ultra-jira-mcp`,
  or `npx -y -p ultra-jira-mcp jira-cli <op> [--flag=value ...]` without
  installing.

When a call fails, read its error before reaching for a different Jira
client: it says whether the server or the credentials are missing.

## First call in a session

Run `jira-cli --help` once: it lists the categories (issue, search,
comment, sprint, ...) with their operation names, and doesn't change
between calls. `jira-cli issue --help` describes one category's
operations, and `jira-cli <op> --help` shows an operation's flags.

## Common operations

- `jira-cli issue.get --issueIdOrKey=KEY-123` — one ticket
- `jira-cli search.issues --jql='project = PROJ ORDER BY updated DESC' --fields=summary,status --maxResults=10` — JQL search
- `jira-cli comment.list --issueIdOrKey=KEY-123 --maxResults=20` — comments
- `jira-cli comment.add --issueIdOrKey=KEY-123 --body='Markdown is fine here.'` — add a comment

Load a reference when the task needs it:

- [references/writing.md](references/writing.md): create and update tickets,
  transition by status name, assign, custom fields, links, attachments.
- [references/jql.md](references/jql.md): JQL for common questions (my
  work, sprints, children of an epic, recent changes).
- [references/refs.md](references/refs.md): getting detail out of the full
  response without reading all of it.

## Output shape

Every successful call prints a trimmed summary as JSON (key, summary,
status, description, and so on), then a final line `ref: /path/to/full.json`
pointing at the complete Jira response on disk. When you need only a few
fields, ask for them:

```bash
jira-cli issue.get --issueIdOrKey=KEY-123 --select=key,status,assignee.displayName
```

`--select-from=ref` selects from the full response instead of the summary.
For anything else, see references/refs.md before reading the file.

## Several calls in one script

For loops, polling, or joining results across calls, import the script
module instead of running `jira-cli` once per call. `jira_code_api` returns
its path as `module`. `call(op, args)` takes the same operations and flags
(as object keys) and resolves to `{ summary, ref }`; independent calls can
run in parallel:

```bash
node --input-type=module -e '
import { call } from "<module>";
const keys = ["PROJ-1", "PROJ-2", "PROJ-3"];
const issues = await Promise.all(keys.map((k) => call("issue.get", { issueIdOrKey: k })));
for (const { summary } of issues) console.log(summary.key, summary.status, summary.assignee?.displayName);
'
```

Ten `issue.get` calls take about 0.5 s this way, against 3.5 s as ten
`jira-cli` runs. `readRef(ref)` parses a full response.

## Credentials

Standalone mode reads `JIRA_HOST`, `JIRA_EMAIL`, and `JIRA_API_TOKEN` from
its own environment (or a `.env.local` in the cwd). Never put them on the
command line. If a call fails with "No running jira MCP server was found for
this session ...": when the jira MCP server is connected, call
`jira_code_api` and rerun with the socket prefix it returns. Only when there
is no jira MCP server, ask the user to set the variables.

## Disabled actions

`JIRA_DISABLED_ACTIONS` (e.g. `issue.delete,project.delete`) is honored
end to end: a disabled operation errors before any request reaches Jira.
