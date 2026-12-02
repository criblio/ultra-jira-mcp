import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ModelRouter, CRIBL_STREAMAI_PROVIDER } from '../src/model-router.js';

// Developers' .env.local can carry real keys, so every provider variable is
// blanked first and each test sets only what it is about.
const PROVIDER_VARS = [
  'CRIBL_AI_GATEWAY_URL',
  'CRIBL_AI_GATEWAY_API_KEY',
  'GOOGLE_API_KEY',
  'GROQ_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'MISTRAL_API_KEY',
  'PERPLEXITY_API_KEY',
  'DEEPSEEK_API_KEY',
  'OPENROUTER_API_KEY',
];

describe('ModelRouter: Cribl StreamAI gateway', () => {
  beforeEach(() => {
    for (const v of PROVIDER_VARS) vi.stubEnv(v, '');
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
    vi.stubEnv('USE_GITHUB_MODELS', 'true');
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('is tried before every other provider when URL and key are set', () => {
    vi.stubEnv('CRIBL_AI_GATEWAY_URL', 'https://stream-ai.main.example.cribl-staging.cloud');
    vi.stubEnv('CRIBL_AI_GATEWAY_API_KEY', 'k');
    vi.stubEnv('GROQ_API_KEY', 'g');

    const router = new ModelRouter();
    router.getModel();

    expect(router.getCurrentProviderName()).toBe(CRIBL_STREAMAI_PROVIDER);
    expect(router.getProviderCount()).toBe(3); // streamai, github-models, groq
  });

  it('requests cribl/auto, the only model StreamAI accepts', () => {
    vi.stubEnv('CRIBL_AI_GATEWAY_URL', 'https://stream-ai.main.example.cribl-staging.cloud/v1/');
    vi.stubEnv('CRIBL_AI_GATEWAY_API_KEY', 'k');

    const model = new ModelRouter().getModel() as { modelId: string };

    expect(model.modelId).toBe('cribl/auto');
  });

  it.each([
    ['URL only', { CRIBL_AI_GATEWAY_URL: 'https://stream-ai.example' }],
    ['key only', { CRIBL_AI_GATEWAY_API_KEY: 'k' }],
  ])('stays off with %s', (_label, vars) => {
    for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);

    const router = new ModelRouter();
    router.getModel();

    expect(router.getCurrentProviderName()).toBe('github-models');
    expect(router.getProviderCount()).toBe(1);
  });
});
