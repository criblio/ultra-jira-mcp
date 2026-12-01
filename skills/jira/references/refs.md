# Getting detail out of the full response

Every call prints a trimmed summary, then `ref: /path/to/full.json`: the
complete Jira response on disk. A ticket with its comments can be hundreds
of kilobytes, so read the part you need rather than the whole file.

`--select` prints only the fields you name, from the summary by default.
Dotted paths reach into objects, and lists are mapped:

```bash
jira-cli search.issues --jql='parent = PROJ-100' --maxResults=50 --select=issues.key,issues.status
```

Add `--select-from=ref` to select from the full response, whose fields
are under `fields`:

```bash
jira-cli issue.get --issueIdOrKey=PROJ-123 --select=fields.customfield_10016,fields.attachment.filename --select-from=ref
```

If a select matches nothing, the CLI prints `{}` and lists the top-level
keys that do exist. The `ref:` line is always last.

For a response you already have, `jq` reads the ref file directly:

```bash
jq '.fields.attachment[] | {filename, size}' /path/to/full.json
jq '.fields | keys' /path/to/full.json
```

Without `jq`, `node -e` reads JSON just as well. Read the whole file only
as a last resort.
