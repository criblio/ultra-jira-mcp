import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { getConfig } from './config.js';

export const CRIBL_STREAMAI_PROVIDER = 'cribl-streamai';
export const GEMINI_PROVIDER = 'google-gemini';

/**
 * `gemini-flash-latest` follows Google's current Flash model, so a model
 * retirement doesn't silently break the fallback. Pin a specific model with
 * GEMINI_MODEL if a release misbehaves.
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';

export interface ModelProvider {
  name: string;
  createModel: () => any; // Accept any language model version
  priority: number;
}

/**
 * Model router: the Cribl StreamAI gateway first, Google Gemini as the
 * fallback. Each is enabled by its own environment variables; with neither
 * set, the agents can't run.
 */
export class ModelRouter {
  private providers: ModelProvider[] = [];
  private currentProviderIndex = 0;

  constructor() {
    this.initializeProviders();
  }

  private initializeProviders(): void {
    const config = getConfig();

    const providerConfigs: ModelProvider[] = [
      // StreamAI accepts only `cribl/auto` and picks the upstream model
      // itself. The AI SDK appends `/messages` to baseURL, so it needs the
      // `/v1` that Claude Code omits.
      {
        name: CRIBL_STREAMAI_PROVIDER,
        priority: 0,
        createModel: () => {
          if (!config.criblAiGatewayUrl || !config.criblAiGatewayApiKey) return null;
          const root = config.criblAiGatewayUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
          const gateway = createAnthropic({
            baseURL: `${root}/v1`,
            apiKey: config.criblAiGatewayApiKey,
          });
          return gateway('cribl/auto');
        },
      },
      {
        name: GEMINI_PROVIDER,
        priority: 1,
        createModel: () => {
          if (!config.googleApiKey) return null;
          const google = createGoogleGenerativeAI({ apiKey: config.googleApiKey });
          return google(config.geminiModel || DEFAULT_GEMINI_MODEL);
        },
      },
    ];

    this.providers = providerConfigs
      .filter((p) => p.createModel() !== null)
      .sort((a, b) => a.priority - b.priority);

    console.log(
      `[ModelRouter] Initialized ${this.providers.length} providers: ${this.providers.map((p) => p.name).join(', ')}`
    );
  }

  /** The current provider's model. */
  getModel() {
    if (this.providers.length === 0) {
      throw new Error(
        'No AI providers configured. Set CRIBL_AI_GATEWAY_URL and CRIBL_AI_GATEWAY_API_KEY, or GOOGLE_API_KEY.'
      );
    }
    const provider = this.providers[this.currentProviderIndex];
    console.log(`[ModelRouter] Using provider: ${provider.name}`);
    return provider.createModel();
  }

  /** Move to the next provider, wrapping around. */
  switchToNextProvider() {
    this.currentProviderIndex = (this.currentProviderIndex + 1) % this.providers.length;
    console.log(
      `[ModelRouter] Switching to next provider (${this.currentProviderIndex + 1}/${this.providers.length})`
    );
    return this.getModel();
  }

  getCurrentProviderName(): string {
    return this.providers[this.currentProviderIndex]?.name || 'none';
  }

  hasMoreProviders(): boolean {
    return this.providers.length > 1;
  }

  reset(): void {
    this.currentProviderIndex = 0;
  }

  getProviderCount(): number {
    return this.providers.length;
  }
}

let routerInstance: ModelRouter | null = null;

/** The shared router instance. */
export function getModelRouter(): ModelRouter {
  if (!routerInstance) {
    routerInstance = new ModelRouter();
  }
  return routerInstance;
}

/** The current provider's model. */
export function getModelWithFallback() {
  return getModelRouter().getModel();
}
