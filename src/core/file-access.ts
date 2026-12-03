// Where the server can read a file that a tool call names by path.
//
// - "local" (stdio, the default): the server and the agent share a
//   filesystem, so a path from the agent is readable on the server.
// - "remote" (shared HTTP): one server serves many clients, and a path
//   from a client's machine doesn't exist on the server. Refuse it up
//   front with a clear message instead of a confusing ENOENT.
//
// File uploads from the client (MCP's file-uploads extension) would
// replace this refusal once that extension is stable. Until then, HTTP
// mode fails clearly on any local path.

export type FileAccess = "local" | "remote";

export function assertServerReadablePath(filePath: string, fileAccess: FileAccess = "local"): void {
  if (fileAccess === "local") return;
  throw new Error(
    `Cannot use local file ${filePath}: this server is shared over HTTP, so it can only read files on its own disk. ` +
      "Uploading files from the client is not supported yet.",
  );
}
