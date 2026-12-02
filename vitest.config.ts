import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30000, // 30 second timeout for API calls
    hookTimeout: 30000,
    // Never publish or look up bridge discovery records: a CLI under
    // test could otherwise find a developer's real jira-mcp server in
    // the same Claude Code session, and test bridges would show up in
    // their real lookups.
    env: { ULTRA_MCP_DISCOVERY: "0" },
    // Don't run tests in parallel to avoid rate limiting
    pool: "forks",
    singleFork: true,
  },
});
