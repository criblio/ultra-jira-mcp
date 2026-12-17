// Local-file reads on the server's disk: attachment uploads and the
// local images embedded in rich text.
//
// Stdio: the server runs beside the agent, so a path is read as given.
// Shared HTTP: the server may run in a container, where the caller's
// paths don't exist and the server's own disk is the wrong place to read
// from. There, only files under a root in JIRA_MCP_FILE_ROOTS are read.
// Refused paths fail before any Jira call.

import * as fs from "node:fs/promises";
import * as path from "node:path";

export const FILE_ROOTS_ENV = "JIRA_MCP_FILE_ROOTS";

const MOUNT_EXAMPLE =
  `Example: docker run -v "$HOME/Pictures:$HOME/Pictures:ro" ` +
  `-e ${FILE_ROOTS_ENV}="$HOME/Pictures" ...`;

// Parses JIRA_MCP_FILE_ROOTS: directories separated by the OS path
// delimiter (":" on POSIX, ";" on Windows). Unset or empty yields [].
export function parseFileRoots(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(path.delimiter)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// True when `child` is `parent` or sits somewhere below it.
function isWithin(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return (
    rel === "" ||
    (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`))
  );
}

function isNotFound(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

// Returns the path to read for a local file.
//
// `allowedRoots` undefined means no restriction (stdio): the path comes
// back unchanged and nothing touches the disk. An array means HTTP mode:
// the file must sit under one of the roots once symlinks are resolved,
// and the resolved path is returned. An empty array refuses everything.
export async function resolveLocalFile(
  filePath: string,
  allowedRoots?: readonly string[],
): Promise<string> {
  if (allowedRoots === undefined) return filePath;

  if (allowedRoots.length === 0) {
    throw new Error(
      `Refusing to read ${filePath}: local file reads are off on the HTTP server. ` +
        `Set ${FILE_ROOTS_ENV} to the directories it may read from, and mount them ` +
        `into the container at the same path. ${MOUNT_EXAMPLE}`,
    );
  }

  const abs = path.resolve(filePath);
  const lexical = allowedRoots.map((r) => path.resolve(r));
  // Roots with symlinks resolved. A root that doesn't exist yet keeps its
  // lexical form; the file check below reports the missing file.
  const real = await Promise.all(lexical.map((r) => fs.realpath(r).catch(() => r)));

  if (![...lexical, ...real].some((r) => isWithin(abs, r))) {
    throw new Error(
      `Refusing to read ${filePath}: it is outside every directory in ${FILE_ROOTS_ENV}. ` +
        `Mount its directory into the container at the same path and add it to ` +
        `${FILE_ROOTS_ENV}. ${MOUNT_EXAMPLE}`,
    );
  }

  let target: string;
  try {
    target = await fs.realpath(abs);
  } catch (err) {
    if (isNotFound(err)) {
      throw new Error(
        `File not found on the server: ${abs}. Is its directory mounted into the ` +
          `container at the same path? ${MOUNT_EXAMPLE}`,
      );
    }
    throw err;
  }

  // A symlink inside a root that points outside it lands here.
  if (!real.some((r) => isWithin(target, r))) {
    throw new Error(
      `Refusing to read ${filePath}: it resolves to ${target}, which is outside every ` +
        `directory in ${FILE_ROOTS_ENV}.`,
    );
  }
  return target;
}
