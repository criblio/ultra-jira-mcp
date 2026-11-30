// Agent-facing error for "jira-cli can't reach Jira".
//
// In code-api sessions jira-cli reaches Jira through the MCP server's
// bridge. It finds the bridge from JIRA_MCP_SOCKET or, since host shells
// don't inherit that from the server, through the toolkit's discovery
// records. When neither finds a server, the CLI falls back to direct
// mode; a bare "missing JIRA_API_TOKEN" there made agents conclude they
// had no Jira access and switch to other Jira tools. So this message
// leads with the server, because that's the usual fix.

export const SOCKET_ENV = "JIRA_MCP_SOCKET";
const CODE_API_TOOL = "jira_code_api";

export class NotConnectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotConnected";
  }
}

export function notConnectedMessage(missing: readonly string[]): string {
  return [
    `No running jira MCP server was found for this session (${SOCKET_ENV} is unset),`,
    `and direct mode is missing ${missing.join(", ")}.`,
    "",
    `If the jira MCP server is connected in this session, it has a ${CODE_API_TOOL} tool:`,
    `call it and rerun this command prefixed with the ${SOCKET_ENV}=<socketAddress> it returns.`,
    "Every shell command needs the prefix; it doesn't carry over between commands.",
    "Use that rather than switching to a different Jira client.",
    "",
    "For standalone use without an MCP server, set JIRA_HOST, JIRA_EMAIL, and JIRA_API_TOKEN",
    "in the environment or a .env.local file in the working directory.",
  ].join("\n");
}
