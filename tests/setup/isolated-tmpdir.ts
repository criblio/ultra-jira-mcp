// Give each test file its own TMPDIR, and so its own sandbox root.
//
// The sandbox root is $TMPDIR/jira-mcp, and vitest runs test files in
// parallel. With one shared root, a file that clears `tenant/` or a
// session dir in its hooks could delete another file's entries mid-test
// (tenant-cache.test.ts and jira-client-init.test.ts both clear `tenant/`).
// Setup files run before the test file's imports, so `createSandbox` in
// src/core/sandbox.ts reads this TMPDIR when the module loads.
import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll } from "vitest";

const dir = mkdtempSync(path.join(os.tmpdir(), "jmt-"));
process.env.TMPDIR = dir;

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
