/**
 * Test setup file - runs before all tests
 * Loads environment variables and configures test environment
 */

import { config } from 'dotenv';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load environment variables from .env.local files
config({ path: resolve(__dirname, '../../.env.local') });
config({ path: resolve(__dirname, '../../../../.env.local') });
config({ path: resolve(__dirname, '../../.env') });

/**
 * Live tests call a real model and create real issues, branches and PRs.
 * They run only when asked for explicitly, against an explicitly named test
 * repository: never a fallback to REPO_OWNER/REPO_NAME, which can point (via
 * a GitHub rename redirect) at this public repository.
 */
export const liveTests = {
  requested: process.env.RUN_LIVE_AGENT_TESTS === '1',
  testRepoOwner: process.env.TEST_REPO_OWNER || '',
  testRepoName: process.env.TEST_REPO_NAME || '',
  hasProvider:
    Boolean(process.env.CRIBL_AI_GATEWAY_URL && process.env.CRIBL_AI_GATEWAY_API_KEY) ||
    Boolean(process.env.GOOGLE_API_KEY),
  hasGithubToken: Boolean(process.env.GITHUB_TOKEN),
};

/** Whether live tests should run: requested, with everything they need. */
export function canRunLiveTests(): boolean {
  const l = liveTests;
  return l.requested && Boolean(l.testRepoOwner && l.testRepoName) && l.hasProvider && l.hasGithubToken;
}
