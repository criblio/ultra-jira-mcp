import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  ModelRouter,
  CRIBL_STREAMAI_PROVIDER,
  GEMINI_PROVIDER,
  DEFAULT_GEMINI_MODEL,
} from '../src/model-router.js';

// Developers' .env.local can carry real keys, so every provider variable is
// blanked first and each test sets only what it is about.
const PROVIDER_VARS = ['CRIBL_AI_GATEWAY_URL', 'CRIBL_AI_GATEWAY_API_KEY', 'GOOGLE_API_KEY', 'GEMINI_MODEL'];

const GATEWAY = {
  CRIBL_AI_GATEWAY_URL: 'https://stream-ai.main.example.cribl-staging.cloud',
  CRIBL_AI_GATEWAY_API_KEY: 'k',
};

function setEnv(vars: Record<string, string>) {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
}

describe('ModelRouter', () => {
  beforeEach(() => {
    for (const v of PROVIDER_VARS) vi.stubEnv(v, '');
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('tries StreamAI first, then Gemini', () => {
    setEnv({ ...GATEWAY, GOOGLE_API_KEY: 'g' });

    const router = new ModelRouter();
    router.getModel();
    expect(router.getCurrentProviderName()).toBe(CRIBL_STREAMAI_PROVIDER);
    expect(router.getProviderCount()).toBe(2);

    router.switchToNextProvider();
    expect(router.getCurrentProviderName()).toBe(GEMINI_PROVIDER);
  });

  it('requests cribl/auto, the only model StreamAI accepts', () => {
    setEnv({ ...GATEWAY, CRIBL_AI_GATEWAY_URL: `${GATEWAY.CRIBL_AI_GATEWAY_URL}/v1/` });

    const model = new ModelRouter().getModel() as { modelId: string };
    expect(model.modelId).toBe('cribl/auto');
  });

  it('uses the gemini-flash-latest alias unless GEMINI_MODEL pins one', () => {
    setEnv({ GOOGLE_API_KEY: 'g' });
    expect((new ModelRouter().getModel() as { modelId: string }).modelId).toBe(DEFAULT_GEMINI_MODEL);

    setEnv({ GEMINI_MODEL: 'gemini-9-flash' });
    expect((new ModelRouter().getModel() as { modelId: string }).modelId).toBe('gemini-9-flash');
  });

  it.each([
    ['URL only', { CRIBL_AI_GATEWAY_URL: 'https://stream-ai.example' }],
    ['key only', { CRIBL_AI_GATEWAY_API_KEY: 'k' }],
  ])('leaves StreamAI off with %s', (_label, vars) => {
    setEnv({ ...vars, GOOGLE_API_KEY: 'g' });

    const router = new ModelRouter();
    router.getModel();
    expect(router.getCurrentProviderName()).toBe(GEMINI_PROVIDER);
    expect(router.getProviderCount()).toBe(1);
  });

  it('refuses to start with no provider configured', () => {
    expect(() => new ModelRouter()).toThrow(/At least one AI provider is required/);
  });
});
