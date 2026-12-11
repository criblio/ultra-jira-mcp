// Local-file access policy for the shared HTTP server.
//
// In stdio mode the server runs as the user, and any local path the agent
// names is read as-is (`fileRoots` is undefined and nothing is checked).
//
// In shared HTTP mode the server may run in a container, where a host
// path doesn't exist, and it serves many callers. There a local path is
// read only when it sits under a directory listed in JIRA_MCP_FILE_ROOTS.
// Unset or empty means no local file can be read.

import * as fs from "node:fs/promises";
import * as path from "node:path";

export const FILE_ROOTS_ENV = "JIRA_MCP_FILE_ROOTS";

// JIRA_MCP_FILE_ROOTS: directories separated by the OS path delimiter.
// Unset or empty yields no roots.
export function parseFileRoots(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(path.delimiter)
    .filter((s) => s.length > 0)
    .map((s) => path.resolve(s));
}

function refusal(filePath: string): Error {
  return new Error(
    `Cannot read local file ${JSON.stringify(filePath)} on the server: local file paths in HTTP mode ` +
      `must be under a directory listed in ${FILE_ROOTS_ENV} (unset means none are allowed). ` +
      `If the server runs in Docker, bind-mount the directory at the same path and list it, e.g. ` +
      `-v "$HOME/Pictures:$HOME/Pictures:ro" -e ${FILE_ROOTS_ENV}="$HOME/Pictures".`,
  );
}

function notFound(filePath: string): Error {
  return new Error(
    `File not found on the server: ${JSON.stringify(filePath)}. It is under ${FILE_ROOTS_ENV}, so is its ` +
      `directory mounted into the container at the same path? The server's user must also be able to read it.`,
  );
}

// True when `child` is `root` itself or lies beneath it. Both must be
// absolute and normalized.
function isWithin(child: string, root: string): boolean {
  const rel = path.relative(root, child);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
}

// Roots that don't exist can't contain a file, so they're dropped.
async function realRoots(roots: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const root of roots) {
    try {
      out.push(await fs.realpath(root));
    } catch {
      // Missing root: nothing can be read under it.
    }
  }
  return out;
}

// Returns the path to read for a local file the caller named.
//
// - `fileRoots` undefined (stdio): returns `filePath` unchanged.
// - Otherwise the path must be under one of `fileRoots`. It is checked
//   lexically first, then resolved with realpath and checked again, so a
//   symlink inside a root that points outside it is refused. The returned
//   path is the resolved real path, and the caller should read that.
//
// Throws before any Jira call. A missing file under a root gets a mount
// hint instead of a bare ENOENT.
export async function resolveLocalReadPath(
  filePath: string,
  fileRoots: readonly string[] | undefined,
): Promise<string> {
  if (fileRoots === undefined) return filePath;

  const abs = path.resolve(filePath);
  const roots = fileRoots.map((r) => path.resolve(r));
  if (!roots.some((r) => isWithin(abs, r))) throw refusal(filePath);

  let real: string;
  try {
    real = await fs.realpath(abs);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw notFound(filePath);
    throw err;
  }

  const resolvedRoots = await realRoots(roots);
  if (!resolvedRoots.some((r) => isWithin(real, r))) throw refusal(filePath);
  return real;
}
