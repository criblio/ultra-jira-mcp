import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load .env.local from agents directory first, then fall back to root
config({ path: resolve(__dirname, '../.env.local') });
config({ path: resolve(__dirname, '../../../.env.local') });
config({ path: resolve(__dirname, '../.env') });

export interface AgentConfig {
  // Cribl StreamAI gateway, the first-choice provider (both required)
  criblAiGatewayUrl?: string;
  criblAiGatewayApiKey?: string;

  // Google Gemini, the fallback provider
  googleApiKey?: string;
  /** Overrides the default `gemini-flash-latest`. */
  geminiModel?: string;

  // GitHub
  githubToken: string;
  repoOwner: string;
  repoName: string;

  // Test configuration
  testRepoOwner?: string;
  testRepoName?: string;
}

export function getConfig(): AgentConfig {
  const criblAiGatewayUrl = process.env.CRIBL_AI_GATEWAY_URL;
  const criblAiGatewayApiKey = process.env.CRIBL_AI_GATEWAY_API_KEY;
  const googleApiKey = process.env.GOOGLE_API_KEY;
  const githubToken = process.env.GITHUB_TOKEN;

  const hasCriblAiGateway = Boolean(criblAiGatewayUrl && criblAiGatewayApiKey);
  if (!hasCriblAiGateway && !googleApiKey) {
    throw new Error(
      'At least one AI provider is required: set CRIBL_AI_GATEWAY_URL and CRIBL_AI_GATEWAY_API_KEY, or GOOGLE_API_KEY.'
    );
  }

  if (!githubToken) {
    throw new Error('GITHUB_TOKEN environment variable is required');
  }

  // Parse repo from GITHUB_REPOSITORY (owner/repo format) or use individual vars
  let repoOwner = process.env.REPO_OWNER || '';
  let repoName = process.env.REPO_NAME || '';

  if (process.env.GITHUB_REPOSITORY && (!repoOwner || !repoName)) {
    const [owner, name] = process.env.GITHUB_REPOSITORY.split('/');
    if (!repoOwner) repoOwner = owner;
    if (!repoName) repoName = name;
  }

  if (!repoOwner && process.env.GITHUB_REPOSITORY_OWNER) {
    repoOwner = process.env.GITHUB_REPOSITORY_OWNER;
  }

  return {
    criblAiGatewayUrl,
    criblAiGatewayApiKey,
    googleApiKey,
    geminiModel: process.env.GEMINI_MODEL,
    githubToken,
    repoOwner,
    repoName,
    testRepoOwner: process.env.TEST_REPO_OWNER || repoOwner,
    testRepoName: process.env.TEST_REPO_NAME || repoName,
  };
}

export function getTestConfig(): AgentConfig {
  const config = getConfig();
  return {
    ...config,
    repoOwner: config.testRepoOwner || config.repoOwner,
    repoName: config.testRepoName || config.repoName,
  };
}
