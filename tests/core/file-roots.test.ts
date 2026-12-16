import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseFileRoots, resolveLocalReadPath } from "../../src/core/file-roots.js";

let base: string;
let root: string;
let outside: string;

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "file-roots-test-"));
  root = path.join(base, "pictures");
  outside = path.join(base, "outside");
  await fs.mkdir(root);
  await fs.mkdir(outside);
});

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true });
});

describe("parseFileRoots", () => {
  it("returns no roots when unset or empty", () => {
    expect(parseFileRoots(undefined)).toEqual([]);
    expect(parseFileRoots("")).toEqual([]);
  });

  it("splits on the OS path delimiter and drops empty entries", () => {
    const raw = ["/a/b", "", "/c/d"].join(path.delimiter);
    expect(parseFileRoots(raw)).toEqual([path.resolve("/a/b"), path.resolve("/c/d")]);
  });
});

describe("resolveLocalReadPath", () => {
  it("returns the path unchanged when no roots are configured (stdio)", async () => {
    const missing = path.join(base, "not-there.png");
    await expect(resolveLocalReadPath(missing, undefined)).resolves.toBe(missing);
  });

  it("returns the real path of a file under a root", async () => {
    const file = path.join(root, "shot.png");
    await fs.writeFile(file, "PNG");
    await expect(resolveLocalReadPath(file, [root])).resolves.toBe(await fs.realpath(file));
  });

  it("refuses a file outside every root, naming JIRA_MCP_FILE_ROOTS", async () => {
    const file = path.join(outside, "id_rsa");
    await fs.writeFile(file, "secret");
    await expect(resolveLocalReadPath(file, [root])).rejects.toThrow(/JIRA_MCP_FILE_ROOTS/);
  });

  it("refuses a sibling directory whose name only starts with the root's name", async () => {
    const sibling = path.join(base, "pictures-private");
    await fs.mkdir(sibling);
    const file = path.join(sibling, "x.png");
    await fs.writeFile(file, "x");
    await expect(resolveLocalReadPath(file, [root])).rejects.toThrow(/JIRA_MCP_FILE_ROOTS/);
  });

  it("refuses every path when the roots list is empty (unset in HTTP mode)", async () => {
    const file = path.join(root, "shot.png");
    await fs.writeFile(file, "PNG");
    await expect(resolveLocalReadPath(file, [])).rejects.toThrow(/JIRA_MCP_FILE_ROOTS/);
  });

  it("gives a docker bind-mount example in the refusal", async () => {
    const file = path.join(outside, "x.png");
    await fs.writeFile(file, "x");
    await expect(resolveLocalReadPath(file, [root])).rejects.toThrow(/bind-mount the directory/);
  });

  it("refuses a symlink inside a root that points outside it", async () => {
    const secret = path.join(outside, "secret.png");
    await fs.writeFile(secret, "secret");
    const link = path.join(root, "link.png");
    await fs.symlink(secret, link);
    await expect(resolveLocalReadPath(link, [root])).rejects.toThrow(/JIRA_MCP_FILE_ROOTS/);
  });

  it("allows a symlink inside a root that points to another file inside it", async () => {
    const target = path.join(root, "real.png");
    await fs.writeFile(target, "PNG");
    const link = path.join(root, "alias.png");
    await fs.symlink(target, link);
    await expect(resolveLocalReadPath(link, [root])).resolves.toBe(await fs.realpath(target));
  });

  it("gives the mount hint for a missing file under a root", async () => {
    const missing = path.join(root, "gone.png");
    await expect(resolveLocalReadPath(missing, [root])).rejects.toThrow(
      /File not found on the server[\s\S]*mounted into the container at the same path/,
    );
  });

  it("refuses a missing file outside every root without revealing that it is missing", async () => {
    const missing = path.join(outside, "gone.png");
    const err = await resolveLocalReadPath(missing, [root]).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toMatch(/JIRA_MCP_FILE_ROOTS/);
    expect(err?.message).not.toMatch(/not found/);
  });
});
