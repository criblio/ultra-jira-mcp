import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LanguageModel } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import type { ZodTypeAny } from 'zod';

// These lock in the prompt-injection containment for the two agents. Both
// read text anyone can write (a PR diff, an issue body), so each test assumes
// the model has been fully steered and checks what it still can't do.

const github = vi.hoisted(() => ({
  createReview: vi.fn(async (_args: unknown) => ({ success: true })),
  createPullRequest: vi.fn(async (_args: unknown) => ({ success: true })),
  commentOnIssue: vi.fn(async (_args: unknown) => ({ success: true })),
}));

const local = vi.hoisted(() => ({
  writeFile: vi.fn(async (_args: unknown) => ({ success: true })),
  createBranch: vi.fn(async (_args: unknown) => ({ success: true })),
  stageFiles: vi.fn(async (_args: unknown) => ({ success: true })),
  push: vi.fn(async (_args: unknown) => ({ success: true })),
}));

vi.mock('../src/tools/file-tools.js', () => {
  const stub = (name: string) => ({ description: name, inputSchema: {}, execute: vi.fn() });
  return {
    createFileTools: () => ({
      readFile: stub('readFile'),
      listFiles: stub('listFiles'),
      fileExists: stub('fileExists'),
      writeFile: { description: 'writeFile', inputSchema: {}, execute: local.writeFile },
    }),
  };
});

vi.mock('../src/tools/git-tools.js', () => {
  const stub = (name: string) => ({ description: name, inputSchema: {}, execute: vi.fn() });
  return {
    createGitTools: () => ({
      getCurrentBranch: stub('getCurrentBranch'),
      getStatus: stub('getStatus'),
      getDiff: stub('getDiff'),
      commit: stub('commit'),
      createBranch: { description: 'createBranch', inputSchema: {}, execute: local.createBranch },
      stageFiles: { description: 'stageFiles', inputSchema: {}, execute: local.stageFiles },
      push: { description: 'push', inputSchema: {}, execute: local.push },
    }),
  };
});

vi.mock('../src/tools/github-tools.js', () => {
  const stub = (name: string) => ({ description: name, inputSchema: {}, execute: vi.fn() });
  return {
    createGitHubTools: () => ({
      getIssues: stub('getIssues'),
      getIssue: stub('getIssue'),
      commentOnIssue: { description: 'commentOnIssue', inputSchema: {}, execute: github.commentOnIssue },
      createPullRequest: { description: 'createPullRequest', inputSchema: {}, execute: github.createPullRequest },
      createReview: { description: 'createReview', inputSchema: {}, execute: github.createReview },
      getFileContents: stub('getFileContents'),
    }),
  };
});

const { PRReviewAgent } = await import('../src/agents/pr-review-agent.js');
const { BugFixAgent, checkLabelApproval, claimIssue, fixBranchName } = await import(
  '../src/agents/bug-fix-agent.js'
);
const { isWritablePath } = await import('../src/tools/scoped-tools.js');

const model = new MockLanguageModelV3() as unknown as LanguageModel;
const context = { workingDir: mkdtempSync(join(tmpdir(), 'agent-guards-')), repoOwner: 'o', repoName: 'r' };

describe('PR review agent tools', () => {
  beforeEach(() => github.createReview.mockClear());

  const tools = () => new PRReviewAgent(model).getTools({ ...context, prNumber: 42 });

  it('offers only createReview', () => {
    expect(Object.keys(tools())).toEqual(['createReview']);
  });

  it('does not let the model approve', () => {
    const schema = tools().createReview.inputSchema as ZodTypeAny;
    expect(schema.safeParse({ body: 'LGTM', event: 'APPROVE' }).success).toBe(false);
    expect(schema.safeParse({ body: 'ok', event: 'COMMENT' }).success).toBe(true);
    expect(schema.safeParse({ body: 'no', event: 'REQUEST_CHANGES' }).success).toBe(true);
  });

  // Every agent posts as github-actions[bot], so each says who it is.
  it('signs the review and each inline comment', async () => {
    await tools().createReview.execute!(
      { body: 'Summary', event: 'COMMENT', comments: [{ path: 'src/a.ts', line: 3, body: 'Off by one.' }] },
      { toolCallId: 't', messages: [] }
    );
    expect(github.createReview).toHaveBeenCalledWith(
      expect.objectContaining({
        body: '**Review agent**\n\nSummary',
        comments: [{ path: 'src/a.ts', line: 3, body: '**Review agent**\n\nOff by one.' }],
      }),
      expect.anything()
    );
  });

  it('reviews the PR under review, whatever PR number the model asks for', async () => {
    const review = tools().createReview;
    await review.execute!(
      { body: 'ok', event: 'COMMENT', prNumber: 7, enableAutoMerge: true } as never,
      { toolCallId: 't', messages: [] }
    );
    expect(github.createReview).toHaveBeenCalledWith(
      expect.objectContaining({ prNumber: 42, enableAutoMerge: false, event: 'COMMENT' }),
      expect.anything()
    );
  });
});

describe('Bug fix agent tools', () => {
  const branch = 'auto-fix/issue-5-run1';
  const tools = () => new BugFixAgent(model).getTools({ ...context, issueNumber: 5, branch });
  const names = () => Object.keys(tools());
  const opts = { toolCallId: 't', messages: [] };
  beforeEach(() => {
    for (const fn of [...Object.values(local), ...Object.values(github)]) fn.mockClear();
  });

  it('cannot run repo code', () => {
    for (const t of ['runTests', 'runTypeCheck', 'runLint', 'installDependencies']) {
      expect(names()).not.toContain(t);
    }
  });

  it('cannot read issue text past the label check, or review PRs', () => {
    for (const t of ['getIssue', 'getIssues', 'createReview', 'getFileContents']) {
      expect(names()).not.toContain(t);
    }
    expect(names()).toEqual(expect.arrayContaining(['createPullRequest', 'commentOnIssue']));
  });

  it('comments only on the issue being fixed, signed', async () => {
    await tools().commentOnIssue.execute!({ body: 'hi', issueNumber: 99 } as never, opts);
    expect(github.commentOnIssue).toHaveBeenCalledWith(
      expect.objectContaining({ issueNumber: 5, body: '**Bug fix agent**\n\nhi' }),
      expect.anything()
    );
  });

  it('opens PRs only from its own branch into main', async () => {
    await tools().createPullRequest.execute!(
      { title: 't', body: 'b', head: 'someones-feature', base: 'v2' } as never,
      opts
    );
    expect(github.createPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ base: 'main', head: branch }),
      expect.anything()
    );
  });

  // Given a branch name, the model could check out a colleague's branch
  // (createBranch fails after its checkout) and push commits onto it.
  it('creates its own branch from main, whatever branch the model names', async () => {
    await tools().createBranch.execute!({ branchName: 'main', baseBranch: 'someones-feature' } as never, opts);
    expect(local.createBranch).toHaveBeenCalledWith(
      { branchName: branch, baseBranch: 'main' },
      expect.anything()
    );
  });

  it('pushes only its own branch', async () => {
    await tools().push.execute!({ branch: 'someones-feature' } as never, opts);
    expect(local.push).toHaveBeenCalledWith({ branch, setUpstream: true }, expect.anything());
  });

  it('writes only under src/ and tests/', async () => {
    for (const filePath of ['.claude/settings.json', 'skills/jira/SKILL.md', 'package.json', 'src/../.claude/x', 'docs/a.md']) {
      const r = (await tools().writeFile.execute!({ filePath, content: 'x' }, opts)) as { success: boolean };
      expect(r.success, filePath).toBe(false);
    }
    expect(local.writeFile).not.toHaveBeenCalled();

    await tools().writeFile.execute!({ filePath: 'src/core/trim.ts', content: 'x' }, opts);
    expect(local.writeFile).toHaveBeenCalledTimes(1);
  });

  it('stages only under src/ and tests/', async () => {
    const r = (await tools().stageFiles.execute!({ files: ['src/a.ts', 'skills/jira/SKILL.md'] }, opts)) as {
      success: boolean;
    };
    expect(r.success).toBe(false);
    expect(local.stageFiles).not.toHaveBeenCalled();

    await tools().stageFiles.execute!({ files: ['src/a.ts', 'tests/a.test.ts'] }, opts);
    expect(local.stageFiles).toHaveBeenCalledTimes(1);
  });
});

describe('isWritablePath', () => {
  it.each([
    ['src/index.ts', true],
    ['./tests/core/trim.test.ts', true],
    ['src/', false],
    ['src', false],
    ['src/../package.json', false],
    ['/abs/src/x.ts', false],
    ['src\\..\\.github\\x', false],
    ['.github/workflows/ci.yml', false],
    ['scripts/agents/src/x.ts', false],
  ])('%s -> %s', (p, expected) => {
    expect(isWritablePath(p)).toBe(expected);
  });
});

describe('fixBranchName', () => {
  it('is unique per workflow run and attempt', () => {
    expect(fixBranchName(5, { GITHUB_RUN_ID: '99', GITHUB_RUN_ATTEMPT: '2' })).toBe('auto-fix/issue-5-99-2');
  });
});

describe('checkLabelApproval', () => {
  const LABEL = 'auto-fix-approved';
  const labeled = (createdAt: string, login = 'maintainer', type = 'User') => ({
    __typename: 'LabeledEvent' as const,
    createdAt,
    label: { name: LABEL },
    actor: { login, __typename: type },
  });

  function octokit(opts: {
    nodes: unknown[];
    lastEditedAt?: string | null;
    permissions?: Record<string, string>;
    author?: { login: string; __typename: string } | null;
  }) {
    return {
      graphql: vi.fn(async () => ({
        repository: {
          issue: {
            lastEditedAt: opts.lastEditedAt ?? null,
            author: opts.author ?? { login: 'reporter', __typename: 'User' },
            timelineItems: { nodes: opts.nodes },
          },
        },
      })),
      repos: {
        getCollaboratorPermissionLevel: vi.fn(async ({ username }: { username: string }) => ({
          data: { permission: (opts.permissions ?? { maintainer: 'write' })[username] ?? 'read' },
        })),
      },
    } as never;
  }

  const check = (o: ReturnType<typeof octokit>) =>
    checkLabelApproval({ octokit: o, owner: 'o', repo: 'r', issueNumber: 1, requiredLabel: LABEL });

  it('passes when a writer applied the label and nothing changed after', async () => {
    const o = octokit({ nodes: [labeled('2026-12-01T00:00:00Z')], lastEditedAt: '2026-11-30T00:00:00Z' });
    expect(await check(o)).toBeNull();
  });

  it('fails when the body was edited after the label', async () => {
    const o = octokit({ nodes: [labeled('2026-12-01T00:00:00Z')], lastEditedAt: '2026-12-01T00:05:00Z' });
    expect(await check(o)).toMatch(/body was edited/);
  });

  it('treats a body edit in the same second as the label as after it', async () => {
    const o = octokit({ nodes: [labeled('2026-12-01T00:00:00Z')], lastEditedAt: '2026-12-01T00:00:00Z' });
    expect(await check(o)).toMatch(/body was edited/);
  });

  it('fails when the title was changed after the label', async () => {
    const o = octokit({
      nodes: [
        labeled('2026-12-01T00:00:00Z'),
        { __typename: 'RenamedTitleEvent', createdAt: '2026-12-01T00:05:00Z' },
      ],
    });
    expect(await check(o)).toMatch(/title was changed/);
  });

  it('uses the latest application of the label', async () => {
    const o = octokit({
      nodes: [labeled('2026-12-01T00:00:00Z'), labeled('2026-12-02T00:00:00Z')],
      lastEditedAt: '2026-12-01T12:00:00Z',
    });
    expect(await check(o)).toBeNull();
  });

  it('fails when the label was applied by someone without write access', async () => {
    const o = octokit({
      nodes: [labeled('2026-12-01T00:00:00Z', 'triager')],
      permissions: { triager: 'triage' },
    });
    expect(await check(o)).toMatch(/triager.*"triage"/);
  });

  // The issue classifier applies the label to issues a maintainer opens.
  it('accepts the workflow bot as labeller on an issue a maintainer opened', async () => {
    const o = octokit({
      nodes: [labeled('2026-12-01T00:00:00Z', 'github-actions', 'Bot')],
      author: { login: 'maintainer', __typename: 'User' },
    });
    expect(await check(o)).toBeNull();
  });

  it("refuses the workflow bot's label on anyone else's issue", async () => {
    const o = octokit({
      nodes: [labeled('2026-12-01T00:00:00Z', 'github-actions', 'Bot')],
      author: { login: 'reporter', __typename: 'User' },
    });
    expect(await check(o)).toMatch(/workflow bot.*"read" access/);
  });

  it("refuses the workflow bot's label on a bot's issue", async () => {
    const o = octokit({
      nodes: [labeled('2026-12-01T00:00:00Z', 'github-actions', 'Bot')],
      author: { login: 'dependabot', __typename: 'Bot' },
    });
    expect(await check(o)).toMatch(/workflow bot.*"none" access/);
  });

  it("still refuses the bot's approval once a maintainer's issue is edited", async () => {
    const o = octokit({
      nodes: [labeled('2026-12-01T00:00:00Z', 'github-actions', 'Bot')],
      author: { login: 'maintainer', __typename: 'User' },
      lastEditedAt: '2026-12-01T00:05:00Z',
    });
    expect(await check(o)).toMatch(/body was edited/);
  });

  it('fails when there is no label event', async () => {
    expect(await check(octokit({ nodes: [] }))).toMatch(/no "auto-fix-approved" label event/);
  });
});

describe('claimIssue', () => {
  const args = { owner: 'o', repo: 'r', issueNumber: 3, requiredLabel: 'auto-fix-approved' };

  it('removes the approval label so the next scheduled run does not redo the issue', async () => {
    const removeLabel = vi.fn(async () => ({}));
    const ok = await claimIssue({ ...args, octokit: { issues: { removeLabel } } as never });

    expect(ok).toBe(true);
    expect(removeLabel).toHaveBeenCalledWith({
      owner: 'o', repo: 'r', issue_number: 3, name: 'auto-fix-approved',
    });
  });

  it('reports failure when the label cannot be removed, so the issue is skipped', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const removeLabel = vi.fn(async () => { throw new Error('403'); });

    expect(await claimIssue({ ...args, octokit: { issues: { removeLabel } } as never })).toBe(false);
  });
});
