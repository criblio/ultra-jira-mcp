// Agent-facing errors for "jira-cli can't reach Jira".
//
// In code-api sessions the CLI reaches Jira through the MCP server's
// bridge socket, passed as a JIRA_MCP_SOCKET=<address> prefix. Host
// shells (Claude Code's Bash tool) don't inherit it from the server,
// so agents regularly drop the prefix. Without it the CLI falls back
// to direct mode, and the bare "missing JIRA_API_TOKEN" error made
// agents conclude they had no Jira access and switch to other Jira
// tools. These messages lead with the socket, because that's the
// usual fix.

import { existsSync } from "node:fs";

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
    `No ${SOCKET_ENV} is set, and direct mode is missing ${missing.join(", ")}.`,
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

export function staleSocketMessage(address: string): string {
  return (
    `jira-cli: ${SOCKET_ENV} points at ${address}, which no longer exists. ` +
    `The jira MCP server has probably restarted since that address was issued. ` +
    `Call the ${CODE_API_TOOL} tool again and use the new socketAddress.\n`
  );
}

// The socket path a command is about to use, if it no longer exists.
// Skipped for help, meta commands, and TCP addresses (Windows), so
// `jira-cli --help` keeps working with a stale variable set. A socket
// file that exists but has no listener (a crashed server) still
// surfaces as a connection error from the bridge.
export function findStaleSocket(
  env: NodeJS.ProcessEnv,
  argv: readonly string[],
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  const address = env[SOCKET_ENV];
  if (!address || address.startsWith("tcp:")) return undefined;
  const [command] = argv;
  if (!command || command.startsWith("-") || command === "install-skill") return undefined;
  if (argv.includes("--help") || argv.includes("-h")) return undefined;
  return exists(address) ? undefined : address;
}
