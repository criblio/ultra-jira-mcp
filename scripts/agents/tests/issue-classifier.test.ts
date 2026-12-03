import { describe, it, expect, vi, afterEach } from 'vitest';
import type { LanguageModel } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import type { Octokit } from '@octokit/rest';
import {
  assess,
  buildDecisionRequest,
  buildState,
  classifyIssue,
  classifyWithChatModel,
  classifyWithChatProviders,
  classifyWithDecisionModel,
  COMMENT_MARKER,
  MAX_BODY_CHARS,
  parseDecision,
  renderComment,
  upsertComment,
  type Classification,
} from '../src/agents/issue-classifier.js';

const issue = { number: 7, title: 'Typo in error message', body: 'It says "recieved".' };

const decided = (over: Record<string, unknown> = {}) => ({
  model: 'cribl/decision',
  upstream: { provider: 'cribl', model: 'cribl-decision-2-4B', version: '0.2.0+abc' },
  answers: {
    kind: { type: 'choice', choice: 'bug', probabilities: { bug: 0.9, feature: 0.05, docs: 0.03, question: 0.02 } },
    clear: { type: 'noul', noul: 0.9 },
    small: { type: 'noul', noul: 0.8 },
    needs_design: { type: 'noul', noul: 0.1 },
    security_sensitive: { type: 'noul', noul: 0.05 },
    ...over,
  },
});

const bugClassification: Classification = {
  kind: 'bug',
  kindProbability: 0.9,
  clear: 0.9,
  small: 0.8,
  needsDesign: 0.1,
  securitySensitive: 0.05,
  source: { via: 'decision-model', model: 'cribl-decision-2-4B 0.2.0+abc' },
};

describe('decision request', () => {
  it('truncates long bodies', () => {
    const state = JSON.parse(buildState({ ...issue, body: 'x'.repeat(MAX_BODY_CHARS + 50) }));
    expect(state.body).toHaveLength(MAX_BODY_CHARS + '\n[truncated]'.length);
    expect(state.title).toBe(issue.title);
  });

  it('batches every question into one request', () => {
    const req = buildDecisionRequest(issue, 'shadow');
    expect(Object.keys(req.questions).sort()).toEqual(
      ['clear', 'kind', 'needs_design', 'security_sensitive', 'small'].sort()
    );
    expect(req).toMatchObject({ consumer: 'jira-mcp-issue-classifier', mode: 'shadow' });
  });
});

describe('parseDecision', () => {
  it('maps the answers and names the model that answered', () => {
    expect(parseDecision(decided())).toEqual(bugClassification);
  });

  it.each([
    ['an abstention', { model: 'cribl/decision', abstention: { reason: 'overloaded' } }],
    ['a missing answer', { answers: { ...decided().answers, clear: undefined } }],
    ['a probability out of range', decided({ small: { type: 'noul', noul: 1.4 } })],
    ['an unknown kind', decided({ kind: { type: 'choice', choice: 'rant', probabilities: { rant: 1 } } })],
  ])('rejects %s, so the caller falls back', (_label, body) => {
    expect(parseDecision(body)).toBeNull();
  });
});

describe('classifyWithDecisionModel', () => {
  afterEach(() => vi.restoreAllMocks());

  function fakeFetch(decisionsBody: unknown, decisionsStatus = 200) {
    return vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/api/proxy/token')
        ? new Response(JSON.stringify({ access_token: 'tok' }))
        : new Response(JSON.stringify(decisionsBody), { status: decisionsStatus })
    ) as unknown as typeof fetch;
  }

  it('mints a token, then asks the questions with it', async () => {
    const fetchImpl = fakeFetch(decided());
    const result = await classifyWithDecisionModel(issue, { baseUrl: 'https://h/', mode: 'shadow', fetchImpl });

    expect(result).toEqual(bugClassification);
    const calls = vi.mocked(fetchImpl).mock.calls;
    expect(String(calls[0][0])).toBe('https://h/api/proxy/token');
    expect(String(calls[1][0])).toBe('https://h/api/proxy/decisions');
    expect((calls[1][1]?.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it.each([
    ['an HTTP error', fakeFetch({}, 500)],
    ['an abstention', fakeFetch({ abstention: { reason: 'unavailable' } })],
    ['a network failure', vi.fn(async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch],
  ])('returns null on %s', async (_label, fetchImpl) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await classifyWithDecisionModel(issue, { baseUrl: 'https://h', mode: 'shadow', fetchImpl })).toBeNull();
  });
});

describe('classifyWithChatModel', () => {
  it('turns the typed object into yes/no probabilities', async () => {
    const model = new MockLanguageModelV3({
      doGenerate: async () => ({
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({ kind: 'bug', clear: true, small: true, needs_design: false, security_sensitive: false }),
          },
        ],
        finishReason: { unified: 'stop' as const, raw: 'stop' },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    }) as unknown as LanguageModel;

    expect(await classifyWithChatModel(issue, model, 'cribl-streamai')).toEqual({
      kind: 'bug',
      kindProbability: 1,
      clear: 1,
      small: 1,
      needsDesign: 0,
      securitySensitive: 0,
      source: { via: 'chat-model', model: 'cribl-streamai' },
    });
  });
});

describe('classifyWithChatProviders', () => {
  afterEach(() => vi.restoreAllMocks());

  it('tries each provider once, then throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failing = new MockLanguageModelV3({
      doGenerate: async () => {
        throw new Error('provider down');
      },
    }) as unknown as LanguageModel;
    // Wraps around like the real router, so only the attempt count stops it.
    const router = {
      getModel: vi.fn(() => failing),
      getProviderCount: () => 2,
      getCurrentProviderName: () => 'p',
      switchToNextProvider: vi.fn(() => failing),
    };

    await expect(classifyWithChatProviders(issue, router)).rejects.toThrow('provider down');
    expect(router.switchToNextProvider).toHaveBeenCalledTimes(1);
  });
});

describe('classifyIssue', () => {
  const chatResult: Classification = { ...bugClassification, source: { via: 'chat-model', model: 'gemini' } };

  it('uses the decision model when it answers', async () => {
    const chat = vi.fn(async () => chatResult);
    const result = await classifyIssue(issue, {
      decisionsUrl: 'https://h',
      mode: 'shadow',
      decide: async () => bugClassification,
      chat,
    });
    expect(result).toBe(bugClassification);
    expect(chat).not.toHaveBeenCalled();
  });

  it('falls back to the chat model when the decision model fails', async () => {
    const result = await classifyIssue(issue, {
      decisionsUrl: 'https://h',
      mode: 'shadow',
      decide: async () => null,
      chat: async () => chatResult,
    });
    expect(result).toBe(chatResult);
  });

  it('goes straight to the chat model with no decisions URL', async () => {
    const decide = vi.fn();
    await classifyIssue(issue, { mode: 'shadow', decide, chat: async () => chatResult });
    expect(decide).not.toHaveBeenCalled();
  });
});

describe('assess', () => {
  it('suggests a small, clear bug', () => {
    expect(assess(bugClassification)).toEqual({ candidate: true, reasons: [] });
  });

  it('names every reason a feature request is not a candidate', () => {
    const { candidate, reasons } = assess({
      ...bugClassification,
      kind: 'feature',
      small: 0.3,
      needsDesign: 0.7,
    });
    expect(candidate).toBe(false);
    expect(reasons).toEqual([
      'it reads as a feature request, not a bug',
      'the change does not look small',
      'it needs a design decision first',
    ]);
  });

  it('refuses a bug that touches security-sensitive behavior', () => {
    expect(assess({ ...bugClassification, securitySensitive: 0.6 }).candidate).toBe(false);
  });
});

describe('renderComment', () => {
  it('starts with the marker and shows probabilities from the decision model', () => {
    const body = renderComment(bugClassification, 'shadow');
    expect(body.startsWith(COMMENT_MARKER)).toBe(true);
    expect(body).toContain('shadow mode: no labels change');
    expect(body).toContain('| Kind | bug (0.90) |');
    expect(body).toContain('**Auto-fix candidate: yes.**');
    expect(body).toContain('cribl-decision-2-4B');
  });

  it('shows yes/no for the chat model and says the decision model was unavailable', () => {
    const body = renderComment(
      { ...bugClassification, needsDesign: 1, source: { via: 'chat-model', model: 'cribl-streamai' } },
      'active'
    );
    expect(body).toContain('| Needs a design decision first | yes |');
    expect(body).toContain('decision model was unavailable');
    expect(body).not.toContain('shadow mode');
  });
});

describe('upsertComment', () => {
  function fakeOctokit(existing: { id: number; user: { login: string }; body: string }[]) {
    const issues = {
      listComments: vi.fn(),
      updateComment: vi.fn(async () => ({})),
      createComment: vi.fn(async () => ({})),
    };
    const octokit = { issues, paginate: vi.fn(async () => existing) } as unknown as Octokit;
    return { octokit, issues };
  }
  const params = { owner: 'o', repo: 'r', issueNumber: 7, body: `${COMMENT_MARKER}\nnew` };

  it("edits the classifier's earlier comment", async () => {
    const { octokit, issues } = fakeOctokit([
      { id: 1, user: { login: 'someone' }, body: 'hi' },
      { id: 2, user: { login: 'github-actions[bot]' }, body: `${COMMENT_MARKER}\nold` },
    ]);
    await upsertComment(octokit, params);
    expect(issues.updateComment).toHaveBeenCalledWith({ owner: 'o', repo: 'r', comment_id: 2, body: params.body });
    expect(issues.createComment).not.toHaveBeenCalled();
  });

  it("ignores a marker in someone else's comment and posts its own", async () => {
    const { octokit, issues } = fakeOctokit([{ id: 3, user: { login: 'someone' }, body: `${COMMENT_MARKER}\nfake` }]);
    await upsertComment(octokit, params);
    expect(issues.updateComment).not.toHaveBeenCalled();
    expect(issues.createComment).toHaveBeenCalledWith({ owner: 'o', repo: 'r', issue_number: 7, body: params.body });
  });
});
