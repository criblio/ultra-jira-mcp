# Ultra Jira MCP Server/CLI

A token-efficient **Jira MCP server** and CLI for Claude, ChatGPT, Cursor, Cline, and any other Model Context Protocol (MCP) client. Gives AI agents full access to **Jira Cloud** via the REST API v3 and Agile API 1.0 — without burning your context window on Jira's verbose JSON.

Built for the way real teams use AI agents with Jira: triaging tickets, planning sprints, summarizing comment threads, drafting status updates, running JQL searches, moving issues through workflows — not just for engineers writing code. If your agent talks to Jira, this server keeps it fast and cheap.

**Keywords:** Jira MCP server, Jira Cloud MCP, Claude Jira integration, ChatGPT Jira, Cursor Jira, Cline Jira, Atlassian MCP, AI agent for Jira, JQL agent, sprint management AI, ticket triage AI.

## Why this over other Jira MCP servers

Most Jira MCP servers wrap the REST API one endpoint per tool and pass raw responses straight to the agent. That works on toy tickets and falls over the moment you point it at a real backlog. Here's what `ultra-jira-mcp` does differently:

- **~17× smaller per-call responses.** A real "investigate this ticket with its comments" call drops from **270 KB (~67k tokens)** of raw Jira JSON to **15 KB (~3,900 tokens)** — same description, comments, subtasks, and links, just without Jira's `self` URLs, icon URLs, nested schema metadata, and ADF rich-text ASTs. See [docs/BENCHMARK.md](docs/BENCHMARK.md) for the full table.
- **Up to 99× smaller tool-list cost** (the bytes paid into your context window on *every* conversation, before the agent has done anything). 16 consolidated tools instead of 80+ thin ones; optional `code-api` mode collapses that to a single tool that hands the agent a shell binary.
- **Full responses are never lost** — they're written to a session-scoped temp dir and referenced by path. The agent reads the trimmed summary by default and `cat`s the full payload only when it actually needs the detail.
- **ADF flattening built in.** Atlassian Document Format trees become plain text on the way out, so a 500-byte comment doesn't arrive as a 4 KB nested AST.
- **Works as a standalone CLI too.** The same `jira-cli` binary runs without any MCP server in the picture — drop it in a script, a CI job, or a non-MCP agent framework.
- **Deletes ask first.** Hosts grant permissions per tool, so allowing `jira_issue` (or `jira-cli`) allows its deletes too. By default the server asks you to confirm every delete and removal through the client's prompt (`JIRA_CONFIRM_ACTIONS`); in code-api mode the CLI gets a one-time `--confirm-token` after you agree.
- **Tool surface you can prune.** `JIRA_ENABLED_CATEGORIES` and `JIRA_DISABLED_ACTIONS` let you whitelist only the operations your agent should see (and *block* destructive ones like `issue.delete` at the dispatch layer, not just hide them from the schema).
- **Covers REST v3 and Agile API 1.0.** Issues, comments, worklogs, attachments, users, projects, **boards, sprints, epics**, filters, links, watchers/votes, fields, groups. Not just CRUD on issues.
- **Ships a Claude Code skill.** The server serves `skills/jira` over the MCP skills extension, so Claude Code loads it on demand from the server itself; `jira-cli install-skill` writes the same files under `~/.claude/skills/jira/` for hosts that can't load skills from servers.

If you're building anything beyond a demo — an agent that lives in a Slack channel triaging incoming tickets, a sprint-planning assistant that reads three boards, a release-notes drafter that scans a JQL filter — the per-call savings dominate every conversation longer than a handful of calls.

## Use cases

This isn't only for coding agents. Anywhere an LLM talks to Jira:

- **Ticket triage and routing** — agent reads new issues, classifies, assigns, sets priority.
- **Sprint planning and retros** — pull the backlog, summarize blockers, draft sprint goals.
- **Status reporting** — JQL → trimmed list → human-readable update for Slack, email, or a Confluence page.
- **Comment thread summarization** — long discussion threads collapse to the decisions and open questions.
- **Workflow automation** — agent moves issues through transitions, assigns reviewers, links related work.
- **Incident and bug investigation** — agent pulls a rich ticket with all comments, attachments, and linked issues in one trimmed response.
- **Cross-tool workflows** — pair with Confluence, GitHub, Slack, or Bitbucket MCP servers to drive end-to-end flows.
- **Coding agents** — yes, this too. Claude Code, Cursor, Cline, and friends can pick up tickets, implement them, and update status without flooding context.

## Installation

Your MCP client starts the server with the `command` and `args` in its config. Each option below gives you those, plus `jira-cli`. Every option but npx installs once, so nothing is fetched when a session starts, and the server starts in under a second.

### Global install

```bash
npm install -g ultra-jira-mcp
```

This puts `ultra-jira-mcp` (the MCP server; `jira-mcp` is an alias) and `jira-cli` on your PATH. In the MCP config, set `"command": "ultra-jira-mcp"` and `"args": []`. To pin a version, install `ultra-jira-mcp@<version>`. To upgrade, run `npm install -g ultra-jira-mcp@latest` and restart your MCP client. With a Node version manager such as nvm, global packages belong to one Node version, so switching versions loses them.

### Install into a folder

No global npm prefix, and exact versions:

```bash
mkdir -p ~/.local/share/mcp-servers && cd ~/.local/share/mcp-servers
npm init -y >/dev/null
npm install --save-exact ultra-jira-mcp
```

In the MCP config, set `"command"` to the absolute path of `node_modules/.bin/ultra-jira-mcp` in that folder, such as `/Users/you/.local/share/mcp-servers/node_modules/.bin/ultra-jira-mcp` (`~` isn't expanded), and `"args": []`. `jira-cli` is in the same `.bin` folder. To upgrade, run `npm outdated` in the folder, then `npm install --save-exact ultra-jira-mcp@<version>`. The same folder can hold [ultra-confluence-mcp](https://github.com/criblio/ultra-confluence-mcp) and [ultra-bitbucket-mcp](https://github.com/criblio/ultra-bitbucket-mcp).

### npx

Nothing to install: set `"command": "npx"` and `"args": ["-y", "ultra-jira-mcp"]`. But npx runs at every session start. It asks the registry for the latest version and reinstalls when there is one, into a `~/.npm/_npx` folder that every session shares. Two sessions starting together can collide there (`ENOTEMPTY`), and a fresh install can outlast the client's connect timeout. Pinning an exact version, as in `"args": ["-y", "ultra-jira-mcp@<version>"]`, skips the registry once that version is installed and stops the reinstalls; you upgrade by changing the version. For the CLI, `npx -y -p ultra-jira-mcp jira-cli <op>`.

### Docker image

Build the image from a checkout and have the client run `docker run`; see [Docker](#docker). Classic mode only.

### From source

```bash
git clone https://github.com/criblio/ultra-jira-mcp.git
cd ultra-jira-mcp && npm ci && npm run build
```

In the MCP config, set `"command": "node"` and `"args": ["/absolute/path/to/ultra-jira-mcp/build/index.js"]`. `jira-cli` is `build/cli/index.js`.

### Notes for every option

- If `npm config get registry` shows a mirror that lags npmjs.com, add `--registry https://registry.npmjs.org` to `npm install` or `npx`.
- GUI apps such as Claude Desktop don't load your shell's PATH. If one can't start the server, set `"command"` to the output of `which node` and `"args"` to the package's `build/index.js`: `["<npm root -g>/ultra-jira-mcp/build/index.js"]` for a global install, with the output of `npm root -g` filled in, or `["/Users/you/.local/share/mcp-servers/node_modules/ultra-jira-mcp/build/index.js"]` for a folder install.

## Configuration

Set these environment variables on the server process. With Claude Desktop or Claude Code that means the `env` block on the MCP server config.

| Variable | Description | Required |
|---|---|---|
| `JIRA_HOST` | Jira instance URL (e.g. `https://yourcompany.atlassian.net`) | Yes |
| `JIRA_EMAIL` | Atlassian account email | Yes |
| `JIRA_API_TOKEN` | API token from [Atlassian Account Settings](https://id.atlassian.com/manage-profile/security/api-tokens) | Yes |
| `JIRA_CLOUD_ID` | Cloud ID for scoped (ATATT/ATSTT) tokens; auto-fetched if omitted | No |
| `JIRA_TOOL_MODE` | `"classic"` (default — 16 consolidated tools) or `"code-api"` (one tool, agent drives via the bundled `jira-cli` shell binary) | No |
| `JIRA_ENABLED_CATEGORIES` | Comma-separated category whitelist. Empty = all 16 categories enabled. | No |
| `JIRA_DISABLED_ACTIONS` | Comma-separated `category.action` blacklist. Enforced at the dispatch layer in **both** modes. | No |
| `JIRA_CONFIRM_ACTIONS` | Operations that ask the user before running. Unset: the 11 deletes and removals (`issue.delete`, `project.delete`, `comment.delete`, …). An explicit list replaces that; empty turns confirmation off. Clients that can't show a prompt run the operation as before. `issue.delete` and `project.delete` ask you to type the key back. | No |

### Claude Desktop / Claude Code setup

Add to `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or your `~/.claude.json`:

```json
{
  "mcpServers": {
    "jira": {
      "command": "ultra-jira-mcp",
      "args": [],
      "env": {
        "JIRA_HOST": "https://yourcompany.atlassian.net",
        "JIRA_EMAIL": "your-email@example.com",
        "JIRA_API_TOKEN": "your-api-token"
      }
    }
  }
}
```

This uses the global install. With another option, use its `command` and `args` from [Installation](#installation).

### Docker

To keep `npm ci` and dependency install scripts off your machine, build the image from a checkout:

```bash
docker build -t ultra-jira-mcp .
```

Then point your MCP client at `docker run`. Each `-e NAME` flag (no value) passes that variable through from the `env` block, so the token never appears in the container's command line:

```json
{
  "mcpServers": {
    "jira": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm", "--init",
        "-v", "/tmp/jira-mcp:/tmp/jira-mcp",
        "-e", "JIRA_HOST", "-e", "JIRA_EMAIL", "-e", "JIRA_API_TOKEN",
        "ultra-jira-mcp"
      ],
      "env": {
        "JIRA_HOST": "https://yourcompany.atlassian.net",
        "JIRA_EMAIL": "your-email@example.com",
        "JIRA_API_TOKEN": "your-api-token"
      }
    }
  }
}
```

- The `/tmp/jira-mcp` mount puts the full responses at the same path on the host, so the `ref: /path` in each summary stays readable by the agent.
- Pass `JIRA_CLOUD_ID`, `JIRA_ENABLED_CATEGORIES` or `JIRA_DISABLED_ACTIONS` the same way (`-e NAME` plus an `env` entry) if you use them.
- Use classic mode. code-api mode hands the agent a CLI path and a unix socket inside the container, which a host shell can't reach.

### Shared HTTP server

By default every MCP client session starts its own server over stdio. With `JIRA_MCP_TRANSPORT=http`, one long-running server answers all of your sessions over streamable HTTP. It needs no Jira credentials of its own: each session sends its email and API token as request headers and gets its own Jira client.

| Variable | Description | Default |
|---|---|---|
| `JIRA_MCP_TRANSPORT` | `stdio` or `http` | `stdio` |
| `JIRA_MCP_HTTP_HOST` | Address the HTTP server listens on | `127.0.0.1` |
| `JIRA_MCP_HTTP_PORT` | Port the HTTP server listens on | `18001` |

In HTTP mode the server needs `JIRA_HOST`, plus `JIRA_CLOUD_ID`, `JIRA_ENABLED_CATEGORIES` and `JIRA_DISABLED_ACTIONS` if you use them. It ignores `JIRA_EMAIL` and `JIRA_API_TOKEN`. It serves classic mode only and refuses to start with `JIRA_TOOL_MODE=code-api`.

Run it in Docker, published on the host's loopback only:

```bash
docker run -d --name jira-mcp --restart unless-stopped \
  -p 127.0.0.1:18001:18001 \
  -v /tmp/jira-mcp:/tmp/jira-mcp \
  -e JIRA_MCP_TRANSPORT=http -e JIRA_MCP_HTTP_HOST=0.0.0.0 \
  -e JIRA_HOST=https://yourcompany.atlassian.net \
  ultra-jira-mcp
```

Then point each Claude Code session at it, in `~/.claude.json`:

```json
{
  "mcpServers": {
    "jira": {
      "type": "http",
      "url": "http://127.0.0.1:18001/mcp",
      "headers": {
        "Jira-Email": "your-email@example.com",
        "Jira-Api-Token": "${JIRA_API_TOKEN}"
      }
    }
  }
}
```

Claude Code fills in `${JIRA_API_TOKEN}` from the environment it was started in, so the token stays out of the config file.

- `JIRA_MCP_HTTP_HOST=0.0.0.0` is for inside a container only. Outside one, keep the `127.0.0.1` default.
- The server only accepts requests whose `Host` is `localhost`, `127.0.0.1` or `[::1]` at the port it listens on, which blocks DNS rebinding from a web page. Publish the same port number on the host as inside the container.
- A session keeps the credentials it started with. A later request in that session with a different `Jira-Email` or `Jira-Api-Token` gets a 403. A new session without both headers gets a 401.
- Clients on the stateless 2026-07-28 MCP protocol don't open sessions: every request carries both headers and gets its own Jira client, and a request without them gets a 401. The server speaks both that revision and 2025-11-25, over HTTP and stdio.
- All sessions run in one process, so they share its files: whatever the server writes goes to one session directory under `/tmp/jira-mcp`, and the attachment upload action can read any file the server can. Run one shared server per person rather than one for a team.

## Tool surface

Default mode is **classic**: 16 consolidated MCP tools, each taking an `action` argument plus action-specific args. For example `jira_issue` covers `get`, `create`, `update`, `delete`, `bulkCreate`, `listTransitions`, `transition`, `assign`, `changelog` — discriminated by `action: "..."`.

### The 16 tools and their actions

| Tool | Actions |
|---|---|
| `jira_issue` | get, create, update, delete, bulkCreate, listTransitions, transition, assign, changelog |
| `jira_search` | issues, jqlAutocompleteData, jqlSuggestions |
| `jira_comment` | list, add, update, delete |
| `jira_user` | myself, search, get, assignable, bulkGet |
| `jira_project` | list, get, create, update, delete, listComponents, createComponent, listVersions, createVersion, updateVersion, statuses |
| `jira_board` | list, get, create, delete, configuration, issues, backlog, epics |
| `jira_sprint` | listForBoard, get, create, update, delete, issues, moveIssues, moveIssuesToBacklog |
| `jira_epic` | get, issues, moveIn, removeFromCurrent |
| `jira_worklog` | list, add, update, delete |
| `jira_attachment` | get, delete, meta |
| `jira_filter` | list, get, create, update, delete, listFavourite |
| `jira_link` | create, get, delete, types |
| `jira_watcher` | list, add, remove, listVotes, addVote, removeVote |
| `jira_field` | list, issueTypes, priorities, statuses, resolutions, createMeta |
| `jira_group` | search, members, myPermissions |
| `jira_server` | info |

Every action returns a trimmed summary (e.g. `IssueSummary` with key, status, assignee, recent comments, attachment list) plus the full untrimmed body written to disk under `${TMPDIR}/jira-mcp/${session}/`. Agents read the full response only when they need the detail.

### Tool filtering

Two env vars cut the tool-list cost paid every conversation:

```json
"env": {
  "JIRA_ENABLED_CATEGORIES": "issue,search,comment",
  "JIRA_DISABLED_ACTIONS": "issue.delete,project.delete"
}
```

- `JIRA_ENABLED_CATEGORIES` — whitelist of consolidated tool categories (the part after `jira_`). Tools outside the whitelist drop from the listing.
- `JIRA_DISABLED_ACTIONS` — `category.action` pairs (manifest operation names like `issue.delete`, `permissions.mine`, `vote.add`). Disabled actions are stripped from each tool's `oneOf` schema **and** rejected at dispatch time, so they're blocked even in code-api mode.

Concrete numbers from a recent benchmark run on a real Jira instance:

| filter | tool-list bytes | ~tokens | factor |
|---|---|---|---|
| none (16 tools) | 30.6KB | ~7,800 | 1× |
| 3 categories | 6.3KB | ~1,600 | 5× |
| 3 cats + 5 disabled actions | 4.6KB | ~1,200 | 6.6× |
| code-api mode (1 tool) | 0.4KB | ~100 | 76× |

For the full v1-vs-v2 picture (per-call cost, three scenarios, ratios) see [docs/BENCHMARK.md](docs/BENCHMARK.md).

### code-api mode (recommended for shell-capable agents)

If your agent can run shell commands (Claude Code, etc.), set `JIRA_TOOL_MODE=code-api` for a ~76× smaller tool-list footprint paid on every conversation. Per-call cost is essentially the same as classic, so the savings are pure win once your agent is making more than a few Jira calls.

Set `JIRA_TOOL_MODE=code-api` to expose a single MCP tool, `jira_code_api`. Calling it returns the path to the bundled `jira-cli` binary plus the `JIRA_MCP_SOCKET` address. The agent then drives Jira from a shell:

```bash
JIRA_MCP_SOCKET=/tmp/jira-mcp/${session}/ipc.sock \
  node <cli-path> issue.get --issueIdOrKey=PROJ-1
# stdout: trimmed summary as JSON, then a final `ref: /path` line
# pointing at the full response on disk.
```

Discovery: `node <cli-path> --help` lists the categories with their operation names (2.3 KB; `--help --all` is the full 7.8 KB listing), `<category> --help` describes a category's operations, and `<op> --help` lists an operation's flags.

`--select=key,status,assignee.displayName` prints only those fields of the summary; `--select-from=ref` selects from the full response instead. People in issue, comment, and search summaries carry `accountId` and `displayName` but not their email; the `user.*` lookups and the full response still have it.

For several calls, import the script module (`module` in the `jira_code_api` response, `build/script.js` in the package): `call(op, args)` resolves to the same `{ summary, ref }` from one Node process, so loops and joins skip a CLI startup per call. Ten parallel `issue.get` calls took 0.46 s, against 3.5 s as ten `jira-cli` runs.

Stays as `classic` by default because tool-only MCP clients (no shell access) can't drive `jira-cli`. See [docs/MIGRATION.md](docs/MIGRATION.md#code-api-mode) for the full flow.

### Standalone CLI (no MCP server)

The same `jira-cli` binary works without an MCP server. Set `JIRA_HOST` / `JIRA_EMAIL` / `JIRA_API_TOKEN` in your shell (or a `.env.local` in the cwd) and invoke it directly:

```bash
export JIRA_HOST=https://yourcompany.atlassian.net
export JIRA_EMAIL=you@example.com
export JIRA_API_TOKEN=...
jira-cli issue.get --issueIdOrKey=PROJ-1
```

That's `jira-cli` from a global install. A folder install or source build has it at the path given under [Installation](#installation), and `npx -y -p ultra-jira-mcp jira-cli issue.get --issueIdOrKey=PROJ-1` needs no install.

The CLI auto-selects between **bridge mode** (`JIRA_MCP_SOCKET` set, talks to a running server) and **direct mode** (no socket, builds a `JiraClient` in-process). Same trim + ref output either way; credentials never leave the CLI's `process.env`, so they don't enter the agent's context.

The server serves its skill (`skills/jira`: `SKILL.md` plus references for writing tickets, JQL, and reading full responses) over the MCP skills extension. Clients that support it, such as Claude Code, load it from the server on demand, always matching the running version.

For hosts that can't load skills from servers (`claude -p`, the Agent SDK, other agents), install the same files once:

```bash
jira-cli install-skill
```

This writes `~/.claude/skills/jira/`. `--check` reports whether an installed copy is out of date (exit 1), `--force` updates it, and `--print` dumps the files without writing. If your client loads the skill from the server, remove an installed copy so the agent doesn't see two.

## Resources

The server also exposes Jira data via MCP resources:

- `jira://projects` — list of accessible projects
- `jira://project/{key}` — project details
- `jira://issue/{key}` — issue details
- `jira://boards` — all boards
- `jira://board/{id}` — board details
- `jira://sprint/{id}` — sprint details
- `jira://myself` — current user

## Development

```bash
npm install
npm run build           # tsc → build/
npm test                # vitest, ~400 unit tests, no live Jira
npm run benchmark       # measures tool-list + per-call bytes against live Jira
npm run inspector       # @modelcontextprotocol/inspector against build/index.js
```

The benchmark requires `.env.local` with the regular `JIRA_*` vars plus `JIRA_BENCH_TICKET_RICH` and `JIRA_BENCH_TICKET_SIMPLE` keys. To include v1 in the comparison, set up a sibling worktree once: `git worktree add ../ultra-jira-mcp-v1 v1.0.0 && (cd ../ultra-jira-mcp-v1 && npm install && npm run build)`. See [docs/BENCHMARK.md](docs/BENCHMARK.md) for the latest numbers.

## License

MIT
