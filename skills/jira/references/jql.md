# JQL for common questions

Always pass `--fields` and `--maxResults` on `search.issues`; otherwise the
response carries every field for up to 50 issues.

```bash
jira-cli search.issues --jql='<query>' --fields=summary,status,assignee --maxResults=20
```

| Question | JQL |
|---|---|
| My open work | `assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC` |
| Children of a ticket or epic | `parent = PROJ-100` |
| Current sprint in a project | `project = PROJ AND sprint in openSprints()` |
| Changed in the last week | `project = PROJ AND updated >= -7d ORDER BY updated DESC` |
| Created by me recently | `reporter = currentUser() AND created >= -14d` |
| Mentions a phrase | `project = PROJ AND text ~ "connection reset"` |
| By label | `project = PROJ AND labels = backend` |
| Unassigned open bugs | `project = PROJ AND issuetype = Bug AND assignee is EMPTY AND statusCategory != Done` |

Notes:

- Subtasks aren't a link type: use `parent = KEY`, not `issueLinkType`.
- `statusCategory` (To Do, In Progress, Done) works across workflows;
  status names don't.
- Results page with `nextPageToken`: pass the token from the previous
  response to get the next page.

## Sprints and boards

To work from a board instead of JQL:

```bash
jira-cli board.list --projectKeyOrId=PROJ
jira-cli sprint.listForBoard --boardId=42 --state=active
jira-cli sprint.issues --sprintId=1234 --fields=summary,status,assignee --maxResults=50
```
