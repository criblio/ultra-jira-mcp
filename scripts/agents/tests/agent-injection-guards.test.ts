import { describe, it, expect, vi, beforeEach } from 'vitest';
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
const { BugFixAgent, checkLabelApproval, claimIssue } = await import('../src/agents/bug-fix-agent.js');

const model = new MockLanguageModelV3() as unknown as LanguageModel;
const context = { workingDir: '/tmp/repo', repoOwner: 'o', repoName: 'r' };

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
  const tools = () => new BugFixAgent(model).getTools({ ...context, issueNumber: 5 });
  const names = () => Object.keys(tools());
  const opts = { toolCallId: 't', messages: [] };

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

  it('comments only on the issue being fixed', async () => {
    await tools().commentOnIssue.execute!({ body: 'hi', issueNumber: 99 } as never, opts);
    expect(github.commentOnIssue).toHaveBeenCalledWith(
      expect.objectContaining({ issueNumber: 5 }),
      expect.anything()
    );
  });

  it('opens PRs only into main', async () => {
    await tools().createPullRequest.execute!(
      { title: 't', body: 'b', head: 'fix/x', base: 'v2' } as never,
      opts
    );
    expect(github.createPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ base: 'main', head: 'fix/x' }),
      expect.anything()
    );
  });
});

describe('checkLabelApproval', () => {
  const LABEL = 'auto-fix-approved';
  const labeled = (createdAt: string, login = 'maintainer') => ({
    __typename: 'LabeledEvent' as const,
    createdAt,
    label: { name: LABEL },
    actor: { login },
  });

  function octokit(opts: {
    nodes: unknown[];
    lastEditedAt?: string | null;
    permissions?: Record<string, string>;
  }) {
    return {
      graphql: vi.fn(async () => ({
        repository: {
          issue: { lastEditedAt: opts.lastEditedAt ?? null, timelineItems: { nodes: opts.nodes } },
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
