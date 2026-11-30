# Creating and updating tickets

## Create

`issue.create` takes Jira's `fields` object. Write it to a file and pass
`--fields=@<path>`; the file's JSON is parsed. `description` (and comment
`body`) accept markdown, which is converted to Atlassian Document Format for
you, so don't hand-write ADF. Use a quoted heredoc (`<<'EOF'`) so the shell
leaves `$`, backticks, and `!` alone:

```bash
cat > /tmp/issue.json <<'EOF'
{
  "project": { "key": "PROJ" },
  "issuetype": { "name": "Task" },
  "summary": "Short summary",
  "description": "What and why, in **markdown**.\n\n- first point\n- second point",
  "parent": { "key": "PROJ-100" }
}
EOF
jira-cli issue.create --fields=@/tmp/issue.json
```

`parent` puts the ticket under an epic (or a story, for a subtask); drop it
otherwise. The summary printed on success includes the new `key`.

## Update

Same `fields` shape, only the fields you change:

```bash
jira-cli issue.update --issueIdOrKey=PROJ-123 --fields='{"summary": "New summary", "labels": ["backend"]}'
```

## Comment

```bash
jira-cli comment.add --issueIdOrKey=PROJ-123 --body='Fixed in **#456**. Deploying today.'
```

## Move to another status

Transitions are by id, and ids differ per workflow. Look up the one whose
`to` status matches, then apply it:

```bash
jira-cli issue.listTransitions --issueIdOrKey=PROJ-123
jira-cli issue.transition --issueIdOrKey=PROJ-123 --transition='{"id": "31"}'
```

## Assign

Jira wants an `accountId`, not a name or email. Search among the people who
can be assigned the ticket, then assign:

```bash
jira-cli user.assignable --issueKey=PROJ-123 --query='alex'
jira-cli issue.assign --issueIdOrKey=PROJ-123 --accountId=5b10ac8d82e05b22cc7d4ef5
```

## Custom fields

Custom fields are `customfield_<n>` keys. To see which exist for a project
and issue type, and what values they take:

```bash
jira-cli field.createMeta --projectKeys=PROJ --issuetypeNames=Story --expand=projects.issuetypes.fields
```

Then set them in `fields` like any other key, e.g. `"customfield_10016": 3`.

## Link two tickets

```bash
jira-cli issueLink.create --type='{"name": "Blocks"}' --inwardIssue='{"key": "PROJ-1"}' --outwardIssue='{"key": "PROJ-2"}'
```

## Delete

Deletes and removals ask the user first (`JIRA_CONFIRM_ACTIONS`). Through
`jira-cli`, the first attempt fails with `ConfirmationRequired` and says
what to call:

1. Call the `jira_code_api` tool with
   `{"confirm": {"operation": "issue.delete", "args": {"issueIdOrKey": "PROJ-123"}}}`.
   It asks the user (for `issue.delete`, they type the key back) and
   returns a `confirmToken`.
2. Rerun the same command with the token. It works once, for those exact
   arguments, within 5 minutes:

```bash
jira-cli issue.delete --issueIdOrKey=PROJ-123 --confirm-token=<confirmToken>
```

If the user declines, don't retry unless they ask.

## Attach a file

The server reads the file from disk, so pass a local path:

```bash
jira-cli attachment.add --issueIdOrKey=PROJ-123 --filePath=/tmp/screenshot.png
```
