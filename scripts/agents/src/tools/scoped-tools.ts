import { lstat, realpath } from 'node:fs/promises';
import { dirname, posix, relative, resolve, sep } from 'node:path';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { createFileTools } from './file-tools.js';
import { createGitTools } from './git-tools.js';
import { READ_PROTECTED } from '../validation/safety-checker.js';

/**
 * Where an agent that edits code may write and stage. The rest of the repo
 * is read-only to it, past what the toolkit's denylist covers: skills/ and
 * .claude/ are prompts other agents follow (skills/ ships in the npm
 * package), and root files include package.json, whose scripts CI runs.
 */
export const WRITABLE_DIRS = ['src/', 'tests/'] as const;

export function isWritablePath(p: unknown): boolean {
  if (typeof p !== 'string' || p.includes('\\') || posix.isAbsolute(p)) return false;
  const n = posix.normalize(p);
  return WRITABLE_DIRS.some((dir) => n.startsWith(dir) && n.length > dir.length);
}

function outsideWritable(paths: unknown[]): { success: false; error: string } | null {
  const bad = paths.filter((p) => !isWritablePath(p));
  return bad.length
    ? { success: false, error: `Only files under ${WRITABLE_DIRS.join(' or ')} can be changed: ${bad.join(', ')}` }
    : null;
}

/**
 * readFile, listFiles, fileExists and getDiff, allowed anywhere in the repo
 * except secrets and .git (READ_PROTECTED). To check a finding or a bug,
 * an agent may need to read files it must never change, like its own code
 * in scripts/ or a workflow.
 */
export function createScopedReadTools(
  workingDir: string
): Pick<ToolSet, 'readFile' | 'listFiles' | 'fileExists' | 'getDiff'> {
  const safePathOptions = { replaceProtected: READ_PROTECTED };
  const files = createFileTools(workingDir, { safePathOptions });
  const git = createGitTools(workingDir, { safePathOptions });
  return { readFile: files.readFile, listFiles: files.listFiles, fileExists: files.fileExists, getDiff: git.getDiff };
}

/**
 * Where a write to `filePath` really lands, relative to the working
 * directory: the deepest directory on the way that exists, with its
 * symlinks resolved, plus the part mkdir will create as plain directories.
 */
async function realTarget(workingDir: string, filePath: string): Promise<string> {
  const root = await realpath(workingDir);
  let dir = dirname(resolve(workingDir, filePath));
  const created: string[] = [];
  for (;;) {
    const real = await realpath(dir).catch(() => null);
    if (real) return relative(root, resolve(real, ...created, posix.basename(filePath))).split(sep).join('/');
    created.unshift(posix.basename(dir));
    dir = dirname(dir);
  }
}

/**
 * writeFile and stageFiles limited to WRITABLE_DIRS, by where the write
 * really lands: a PR branch the agent edits could carry symlinks, and a
 * symlinked directory (src/alias -> ../.claude) would otherwise take a
 * write outside the allowed directories. Since ultra-mcp-toolkit 1.7.0 the
 * toolkit keeps every write inside the working dir itself; the symlink
 * checks here stay as a second layer, and the directory scope is ours.
 */
export function createScopedWriteTools(workingDir: string): Pick<ToolSet, 'writeFile' | 'stageFiles'> {
  const files = createFileTools(workingDir);
  const git = createGitTools(workingDir);
  return {
    writeFile: tool({
      description: `Write a file under ${WRITABLE_DIRS.join(' or ')} (creates parent directories)`,
      inputSchema: z.object({
        filePath: z.string().describe('Path relative to the repository root'),
        content: z.string().describe('Content to write'),
      }),
      execute: async (args, options) => {
        const refused = outsideWritable([args.filePath]);
        if (refused) return refused;
        const existing = await lstat(resolve(workingDir, args.filePath)).catch(() => null);
        if (existing?.isSymbolicLink()) {
          return { success: false, error: `Refusing to write through a symlink: ${args.filePath}` };
        }
        const target = await realTarget(workingDir, args.filePath);
        if (!isWritablePath(target)) {
          return { success: false, error: `${args.filePath} resolves through a symlink to ${target}, outside ${WRITABLE_DIRS.join(' and ')}` };
        }
        return files.writeFile.execute!(args, options);
      },
    }),
    stageFiles: tool({
      description: `Stage files for commit, each listed explicitly, all under ${WRITABLE_DIRS.join(' or ')}`,
      inputSchema: z.object({
        files: z.array(z.string()).min(1).describe('Explicit list of files to stage'),
      }),
      execute: (args, options) => outsideWritable(args.files) ?? git.stageFiles.execute!(args, options),
    }),
  };
}
