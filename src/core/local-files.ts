// Guard for operations that read a file from the server's own disk.
//
// Over stdio the server and the agent share a filesystem, so a local
// path means what the agent meant. In shared HTTP mode (http-server.ts)
// one process serves many clients whose paths don't exist on the
// server, so those operations are refused up front with a clear message
// instead of a confusing file-not-found error. Accepting the bytes from
// the client is the follow-up (MCP file uploads extension, issue #304).

export interface LocalFileOptions {
  // Whether this server can read paths on its own disk. Undefined or
  // true for stdio; false in shared HTTP mode.
  localFiles?: boolean;
}

export function assertLocalFilesAllowed(localFiles: boolean | undefined, what: string): void {
  if (localFiles === false) {
    throw new Error(
      `${what} reads a file from the server's disk, but this server runs in shared HTTP mode and cannot read files from the client's machine. Run the server over stdio to use local file paths.`,
    );
  }
}
