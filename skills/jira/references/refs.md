# Getting detail out of the full response

Every call prints a trimmed summary, then `ref: /path/to/full.json`: the
complete Jira response on disk. A ticket with its comments can be hundreds
of kilobytes, so read the part you need rather than the whole file.

Pull one field with `jq` (attachments and a custom field here):

```bash
jq '.fields.attachment[] | {filename, size}' /path/to/full.json
jq '.fields.customfield_10016' /path/to/full.json
```

List the keys first if you don't know where something lives:

```bash
jq '.fields | keys' /path/to/full.json
```

To filter the summary instead, drop the trailing `ref:` line and pipe the
JSON:

```bash
jira-cli search.issues --jql='parent = PROJ-100' --fields=summary,status --maxResults=50 | sed '$d' | jq .
```

Without `jq`, `node -e` reads JSON just as well. Read the whole file only
as a last resort.
