import { lstat } from 'node:fs/promises';
import { posix, resolve } from 'node:path';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { createFileTools } from './file-tools.js';
import { createGitTools } from './git-tools.js';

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
 * writeFile and stageFiles limited to WRITABLE_DIRS. writeFile also refuses
 * to write through a symlink: the toolkit checks only the parent
 * directory's realpath, and a PR branch the agent edits could carry a
 * symlink pointing at the agent's own code or the runner's home.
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
