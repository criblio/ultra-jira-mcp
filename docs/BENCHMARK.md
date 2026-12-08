# ultra-jira-mcp v2 token-budget benchmark

How much smaller does v2 make an agent's context footprint compared to v1?
This is what `npm run benchmark` measures: bytes of JSON delivered into
the agent's context window for a fixed sequence of Jira calls, run
against a real Jira instance.

Token figures use bytes/4 — close enough across Anthropic and OpenAI
tokenizers for a relative comparison.

## Headline

**Per-call response size: 16–19× smaller** on the typical "fetch a ticket"
and "investigate a rich ticket" flows. The trim projection plus list
endpoint trims (the body of the work in v2) collapse 50–270 KB Jira
payloads into 1–15 KB summaries that still preserve the description,
comments, subtasks, and links inline.

**Tool listing: 1.5× smaller unfiltered, 55× smaller in code-api mode.**
The classic-mode listing is similar to v1 in size, since 16 fatter
consolidated tools sit in roughly the same space as 85 thinner v1 tools.
The bigger lever is `JIRA_ENABLED_CATEGORIES` filtering or the optional
`code-api` mode, where the MCP listing exposes a single tool that hands
the agent a path to the bundled `jira-cli` binary plus a socket address.
All subsequent Jira calls happen as `jira-cli <op> --flag=value` from
the agent's shell — no further MCP traffic.

## Tool-list cost (paid every conversation)

| mode         | bytes  | ~tokens |
| ------------ | ------ | ------- |
| v1           | 38.9KB | 9,947   |
| v2 classic   | 26.7KB | 6,823   |
| v2 code-api  | 727B   | 182     |

- **v2 classic vs v1: 1.5× smaller**
- **v2 code-api vs v1: 55× smaller**

Filtering with `JIRA_ENABLED_CATEGORIES` cuts classic further (a 3-category
filter lands around 6 KB — see `CHANGELOG.md`).

## Per-call cost

The three scenarios cover the common shapes of agent–Jira interaction:
one ticket fetch, one investigation flow (ticket + comments), and a JQL
search returning a small page of results.

| scenario                  | v1      | v2 classic | v2 code-api summary | v2 code-api +full | classic vs v1     |
| ------------------------- | ------- | ---------- | ------------------- | ----------------- | ----------------- |
| fetch 1 simple ticket     | 21.2KB  | 1.3KB      | 1.5KB               | 45.1KB            | **15.9× smaller** |
| investigate rich ticket   | 268.4KB | 14.3KB     | 14.6KB              | 426.6KB           | **18.8× smaller** |
| JQL search ~10 tickets    | 20.6KB  | 2.9KB      | 3.1KB               | 28.5KB            | **7.1× smaller**  |

`v2 code-api summary` is what the agent sees if it never reads a `ref`
file — the trimmed JSON that `jira-cli` prints on stdout. `v2 code-api
+full` is the upper bound where the agent additionally `cat`s every
`ref:` path the CLI emits. Real sessions land somewhere between based
on how much detail the agent actually needs.

The `investigate rich ticket` row is the headline: v1 dumps **268 KB**
(~67k tokens) into the context window for a single ticket-with-comments
investigation; v2 classic returns **14.3 KB** (~3,600 tokens) preserving
the same content via the trim projection.

## Why v2 wins per call

Three changes do most of the work:

1. **Trim projection.** Each Jira response runs through a per-resource
   projection that keeps the fields agents actually need (key, summary,
   status, description, comments, subtasks, links) and drops the
   verbose Jira plumbing (`self` URLs, status `iconUrl`, redundant
   nested `fields` objects, schema metadata, etc.).
2. **List endpoint trims.** Paginated list responses (`comment.list`,
   `worklog.list`, `board.issues`, `sprint.issues`, …) emit
   `{total, startAt, maxResults, truncated}` only. In code-api mode
   the full body lives in an on-disk `ref` file the CLI prints the
   path to; in classic mode it's fetchable with a targeted `get`.
3. **ADF flattening.** Atlassian Document Format trees flatten to
   plain text on the way out, so a 500-byte rich-text comment doesn't
   show up as a 4 KB nested AST.

Since 2.12.0 two smaller changes trim another 15–35%: responses are
compact JSON (indentation was 15–20% of every summary; `jira-cli`
still pretty-prints when stdout is a terminal), and people on repeated
rows (comment authors, search-result assignees) carry only a display
name. A ticket's own assignee and reporter keep their `accountId`, so
an agent can reassign without another lookup.

Since 2.12.1 flattened rich text keeps link URLs (`label (url)`); before,
only the label survived, so an agent couldn't open a linked design, PR or
doc. A URL repeated across one issue's description and comments is spelled
out once. The rich benchmark ticket links 36 times, mostly to Figma, which
is why its row grew from 11.6 KB to 14.3 KB.

## Reproducing the numbers

Set up the v1 worktree once (the script reads it as a sibling
directory):

```bash
git worktree add ../jira-mcp-v1 v1.0.0
(cd ../jira-mcp-v1 && npm install && npm run build)
```

Then point the benchmark at two tickets — a "simple" one (no comments)
and a "rich" one (lots of comments and attachments). Both must be
readable by your Jira credentials:

```bash
# .env.local
JIRA_HOST=https://your.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=...
JIRA_BENCH_TICKET_SIMPLE=PROJ-1
JIRA_BENCH_TICKET_RICH=PROJ-2
```

Run it:

```bash
npm run benchmark
```

The script spawns three MCP servers in sequence (v1 from the worktree,
v2 classic, v2 code-api), runs each scenario against each, and prints
a markdown table to stdout. No fixtures — every byte measured is one
the agent would actually receive in production.

## Caveats

- **Numbers are instance-dependent.** Per-call sizes scale with how
  much content your tickets carry. The *ratios* are the stable signal:
  on any Jira instance, the v2 trim collapses raw Jira payloads to a
  small fraction.
- **Bytes are not tokens.** Bytes/4 is a reasonable approximation
  across both Anthropic and OpenAI tokenizers for English-flavored JSON,
  but real tokenizer counts will differ by a few percent in either
  direction.
- **Tool-list cost amortizes.** v1's 9.9k-token listing is paid once
  per conversation. The per-call savings dominate any session with
  more than a handful of Jira calls.
