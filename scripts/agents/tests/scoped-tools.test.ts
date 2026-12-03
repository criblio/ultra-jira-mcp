import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createScopedReadTools, createScopedWriteTools } from '../src/tools/scoped-tools.js';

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

  it('refuses a write that a symlinked directory takes outside src/ and tests/', async () => {
    mkdirSync(join(repo, '.claude'));
    symlinkSync('../.claude', join(repo, 'src', 'alias'));
    const r = (await createScopedWriteTools(repo).writeFile.execute!(
      { filePath: 'src/alias/settings.json', content: '{}' },
      opts
    )) as { success: boolean; error?: string };
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/\.claude\/settings\.json, outside/);
    expect(existsSync(join(repo, '.claude', 'settings.json'))).toBe(false);
  });

  it('allows a symlinked directory that stays inside src/', async () => {
    mkdirSync(join(repo, 'src', 'real'));
    symlinkSync('real', join(repo, 'src', 'alias'));
    const r = (await createScopedWriteTools(repo).writeFile.execute!(
      { filePath: 'src/alias/new/deep.ts', content: 'x' },
      opts
    )) as { success: boolean };
    expect(r.success).toBe(true);
    expect(existsSync(join(repo, 'src', 'real', 'new', 'deep.ts'))).toBe(true);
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

describe('createScopedReadTools', () => {
  let repo: string;
  const opts = { toolCallId: 't', messages: [] };
  const read = (filePath: string) =>
    createScopedReadTools(repo).readFile.execute!({ filePath }, opts) as Promise<{ success: boolean; content?: string }>;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'scoped-read-'));
    for (const d of ['scripts/agents/src', '.github/workflows', 'src']) mkdirSync(join(repo, d), { recursive: true });
    writeFileSync(join(repo, 'scripts/agents/src/x.ts'), 'agent code');
    writeFileSync(join(repo, '.github/workflows/ci.yml'), 'on: push');
    writeFileSync(join(repo, '.env.local'), 'TOKEN=1');
    execFileSync('git', ['init', '-q'], { cwd: repo });
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it('reads files an agent may not change', async () => {
    expect(await read('scripts/agents/src/x.ts')).toMatchObject({ success: true, content: 'agent code' });
    expect(await read('.github/workflows/ci.yml')).toMatchObject({ success: true, content: 'on: push' });
  });

  it('still refuses secrets and .git, where the push token lives', async () => {
    expect((await read('.env.local')).success).toBe(false);
    expect((await read('.git/config')).success).toBe(false);
  });

  it('lists and diffs under scripts/', async () => {
    const tools = createScopedReadTools(repo);
    const list = (await tools.listFiles.execute!({ dirPath: 'scripts/agents', recursive: true }, opts)) as {
      success: boolean;
      files: string[];
    };
    expect(list).toMatchObject({ success: true, files: ['src/x.ts'] });
    const diff = (await tools.getDiff.execute!({ staged: false, file: 'scripts/agents/src/x.ts' }, opts)) as {
      success: boolean;
    };
    expect(diff.success).toBe(true);
  });
});
