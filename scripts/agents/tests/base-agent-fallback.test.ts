import { describe, it, expect, beforeEach, vi } from 'vitest';
import { tool, type LanguageModel, type ToolSet } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { z } from 'zod';

// A stand-in router with two providers: the StreamAI gateway first, then a
// second provider. Each test sets the two models.
const fake = vi.hoisted(() => ({
  models: [] as unknown[],
  index: 0,
}));

vi.mock('../src/model.js', () => {
  const names = ['cribl-streamai', 'google-gemini'];
  const router = {
    getProviderCount: () => fake.models.length,
    hasMoreProviders: () => fake.models.length > 1,
    getCurrentProviderName: () => names[fake.index],
    switchToNextProvider: () => fake.models[++fake.index],
  };
  return { getModel: () => fake.models[fake.index], getModelRouter: () => router };
});

const { BaseAgent } = await import('../src/agents/base-agent.js');

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function answers(text: string) {
  return new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage,
      warnings: [],
    }),
  });
}

function fails(message = '502 Bad Gateway') {
  return new MockLanguageModelV3({
    doGenerate: async () => {
      throw new Error(message);
    },
  });
}

/** Calls the `touch` tool once, then fails on the next request. */
function failsAfterOneToolCall() {
  let calls = 0;
  return new MockLanguageModelV3({
    doGenerate: async () => {
      if (calls++ > 0) throw new Error('502 Bad Gateway');
      return {
        content: [{ type: 'tool-call', toolCallId: 't1', toolName: 'touch', input: '{}' }],
        finishReason: { unified: 'tool-calls', raw: 'tool_use' },
        usage,
        warnings: [],
      };
    },
  });
}

let touched = 0;

class TestAgent extends BaseAgent<void, string> {
  name = 'test';
  description = 'test';
  async execute(): Promise<never> {
    throw new Error('unused');
  }
  run() {
    return this.runAgentLoop(undefined, { workingDir: '.', repoOwner: 'o', repoName: 'r' });
  }
  getTools(): ToolSet {
    return {
      touch: tool({
        description: 'A tool with a side effect',
        inputSchema: z.object({}),
        execute: async () => ({ touched: ++touched }),
      }),
    };
  }
  getSystemPrompt() {
    return 'system';
  }
  getUserPrompt() {
    return 'user';
  }
}

describe('BaseAgent provider fallback', () => {
  beforeEach(() => {
    fake.index = 0;
    touched = 0;
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('switches to the next provider when the gateway fails before any tool runs', async () => {
    fake.models = [fails(), answers('from fallback')];

    const result = await new TestAgent(fake.models[0] as LanguageModel).run();

    expect(result.text).toBe('from fallback');
    expect(result.toolCalls).toEqual([]);
  });

  it('switches on any provider error, such as a retired model, not only rate limits', async () => {
    fake.models = [fails('Not Found: model gemini-2.0-flash-exp is not found'), answers('from fallback')];

    const result = await new TestAgent(fake.models[0] as LanguageModel).run();

    expect(result.text).toBe('from fallback');
  });

  it('does not restart the run once a tool has run, so side effects are not repeated', async () => {
    const fallback = answers('should not be reached');
    fake.models = [failsAfterOneToolCall(), fallback];

    await expect(new TestAgent(fake.models[0] as LanguageModel).run()).rejects.toThrow('502');

    expect(touched).toBe(1);
    expect(fallback.doGenerateCalls).toHaveLength(0);
  });
});
