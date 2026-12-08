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
    // Test files run in parallel, so each gets its own TMPDIR (and with
    // it its own sandbox root) to keep their cache cleanup apart.
    // Parallel files don't multiply live Jira traffic: only
    // tests/integration.test.ts calls Jira, it is skipped without
    // credentials, and tests within one file run one after another.
    setupFiles: ["tests/setup/isolated-tmpdir.ts"],
    pool: "forks",
  },
});
