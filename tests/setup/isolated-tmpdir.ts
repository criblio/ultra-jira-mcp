// Give each test file its own temp dir, and so its own sandbox root.
//
// The sandbox root is $TMPDIR/jira-mcp, and vitest runs test files in
// parallel. With one shared root, a file that clears `tenant/` or a
// session dir in its hooks could delete another file's entries mid-test
// (tenant-cache.test.ts and jira-client-init.test.ts both clear `tenant/`).
// Setup files run before the test file's imports, so `createSandbox` in
// src/core/sandbox.ts reads this dir when the module loads.
//
// This relies on vitest's default `isolate: true`: each file gets a fresh
// module graph, and with the forks pool its own process.env. With isolation
// off, files would share one env and one sandbox instance again.
import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll } from "vitest";

const dir = mkdtempSync(path.join(os.tmpdir(), "jmt-"));
// os.tmpdir() reads TMPDIR on POSIX and TEMP/TMP on Windows.
process.env.TMPDIR = dir;
process.env.TEMP = dir;
process.env.TMP = dir;

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
