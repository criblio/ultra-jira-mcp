import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createScopedWriteTools } from '../src/tools/scoped-tools.js';

// Real files, no mocks: the symlink check is about what the filesystem does.

describe('createScopedWriteTools', () => {
  let root: string;
  let repo: string;
  const opts = { toolCallId: 't', messages: [] };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'scoped-tools-'));
    repo = join(root, 'repo');
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(root, 'outside.txt'), 'original');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("refuses to write through a symlink a branch could carry", async () => {
    symlinkSync(join(root, 'outside.txt'), join(repo, 'src', 'link.ts'));
    const r = (await createScopedWriteTools(repo).writeFile.execute!(
      { filePath: 'src/link.ts', content: 'overwritten' },
      opts
    )) as { success: boolean; error?: string };
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/^Refusing to write through a symlink/);
    expect(readFileSync(join(root, 'outside.txt'), 'utf-8')).toBe('original');
  });

  it('writes a regular file under src/', async () => {
    const r = (await createScopedWriteTools(repo).writeFile.execute!(
      { filePath: 'src/new.ts', content: 'export {}\n' },
      opts
    )) as { success: boolean };
    expect(r.success).toBe(true);
    expect(readFileSync(join(repo, 'src', 'new.ts'), 'utf-8')).toBe('export {}\n');
  });
});
