import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LanguageModel } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';

// The PR review agent must leave a review on the PR even when the model
// writes it as text instead of calling createReview, and must fail the run
// when no review lands at all.

const github = vi.hoisted(() => ({
  createReview: vi.fn(async (_args: unknown): Promise<{ success: boolean; error?: string }> => ({
    success: true,
  })),
}));

vi.mock('../src/tools/github-tools.js', () => ({
  createGitHubTools: () => ({
    createReview: { description: 'createReview', inputSchema: {}, execute: github.createReview },
  }),
}));

vi.mock('../src/model.js', () => {
  const router = {
    getProviderCount: () => 1,
    hasMoreProviders: () => false,
    getCurrentProviderName: () => 'test',
    switchToNextProvider: () => undefined,
  };
  return { getModel: () => undefined, getModelRouter: () => router };
});

const { PRReviewAgent } = await import('../src/agents/pr-review-agent.js');

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const text = (t: string) => ({
  content: t ? [{ type: 'text' as const, text: t }] : [],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage,
  warnings: [],
});

function model(...responses: Array<ReturnType<typeof text> | 'review-tool-call'>) {
  let i = 0;
  return new MockLanguageModelV3({
    doGenerate: async () => {
      const r = responses[Math.min(i++, responses.length - 1)];
      if (r !== 'review-tool-call') return r;
      return {
        content: [
          {
            type: 'tool-call' as const,
            toolCallId: 't1',
            toolName: 'createReview',
            input: JSON.stringify({ body: 'From the tool', event: 'COMMENT' }),
          },
        ],
        finishReason: { unified: 'tool-calls' as const, raw: 'tool_use' },
        usage,
        warnings: [],
      };
    },
  }) as unknown as LanguageModel;
}

const review = (m: LanguageModel) =>
  new PRReviewAgent(m).execute(
    { prNumber: 42, diff: 'diff --git a/x b/x' },
    { workingDir: '.', repoOwner: 'o', repoName: 'r' }
  );

describe('PR review agent: making sure a review lands', () => {
  beforeEach(() => {
    github.createReview.mockReset();
    github.createReview.mockResolvedValue({ success: true });
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('posts the text as a COMMENT review when the model never calls createReview', async () => {
    const result = await review(model(text('Looks fine overall.')));

    expect(result.success).toBe(true);
    expect(github.createReview).toHaveBeenCalledTimes(1);
    expect(github.createReview).toHaveBeenCalledWith(
      expect.objectContaining({ prNumber: 42, event: 'COMMENT', body: '**Review agent**\n\nLooks fine overall.' }),
      expect.anything()
    );
  });

  it('does not post twice when the model already posted a review', async () => {
    const result = await review(model('review-tool-call', text('Done.')));

    expect(result.success).toBe(true);
    expect(github.createReview).toHaveBeenCalledTimes(1);
    expect(github.createReview).toHaveBeenCalledWith(
      expect.objectContaining({ body: '**Review agent**\n\nFrom the tool' }),
      expect.anything()
    );
  });

  it('fails the run when there is neither a review call nor text', async () => {
    const result = await review(model(text('')));

    expect(result.success).toBe(false);
    expect(result.errors?.[0].code).toBe('REVIEW_NOT_POSTED');
    expect(github.createReview).not.toHaveBeenCalled();
  });

  it('fails the run when posting the text review fails', async () => {
    github.createReview.mockResolvedValue({ success: false, error: 'Review body rejected' });

    const result = await review(model(text('Some review.')));

    expect(result.success).toBe(false);
    expect(result.errors?.[0].message).toMatch(/Review body rejected/);
  });
});
