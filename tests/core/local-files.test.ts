import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  FILE_ROOTS_ENV,
  parseFileRoots,
  resolveLocalFile,
} from "../../src/core/local-files.js";

describe("parseFileRoots", () => {
  it("is empty when unset or empty", () => {
    expect(parseFileRoots(undefined)).toEqual([]);
    expect(parseFileRoots("")).toEqual([]);
  });

  it("splits on the OS path delimiter and drops blank entries", () => {
    expect(parseFileRoots([" /a ", "", "/b"].join(path.delimiter))).toEqual(["/a", "/b"]);
  });
});

describe("resolveLocalFile", () => {
  let base: string;
  let root: string;
  let outside: string;

  beforeEach(async () => {
    // realpath the temp dir so macOS /var → /private/var doesn't skew the checks.
    base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "local-files-")));
    root = path.join(base, "root");
    outside = path.join(base, "outside");
    await fs.mkdir(root);
    await fs.mkdir(outside);
  });

  afterEach(async () => {
    await fs.rm(base, { recursive: true, force: true });
  });

  it("returns the path unchanged when no roots are given (stdio)", async () => {
    // Undefined roots must not touch the disk: the file doesn't exist.
    expect(await resolveLocalFile("/no/such/file.png")).toBe("/no/such/file.png");
  });

  it("reads a file inside a root", async () => {
    const file = path.join(root, "shot.png");
    await fs.writeFile(file, "PNG");
    expect(await resolveLocalFile(file, [root])).toBe(file);
  });

  it("accepts a file under any of several roots", async () => {
    const other = path.join(base, "other");
    await fs.mkdir(other);
    const file = path.join(other, "b.png");
    await fs.writeFile(file, "PNG");
    expect(await resolveLocalFile(file, [root, other])).toBe(file);
  });

  it("refuses everything when the root list is empty, naming the variable", async () => {
    const file = path.join(root, "shot.png");
    await fs.writeFile(file, "PNG");
    const err = await resolveLocalFile(file, []).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(FILE_ROOTS_ENV);
    expect((err as Error).message).toContain("docker run -v");
  });

  it("refuses a path outside every root", async () => {
    const file = path.join(outside, "secret.txt");
    await fs.writeFile(file, "x");
    await expect(resolveLocalFile(file, [root])).rejects.toThrow(
      /outside every directory in JIRA_MCP_FILE_ROOTS/,
    );
  });

  it("refuses a sibling whose name only shares a prefix with a root", async () => {
    // "root2" starts with "root" as a string but is not inside it.
    const sibling = path.join(base, "root2");
    await fs.mkdir(sibling);
    const file = path.join(sibling, "x.png");
    await fs.writeFile(file, "x");
    await expect(resolveLocalFile(file, [root])).rejects.toThrow(/outside every directory/);
  });

  it("refuses a symlink inside a root that points outside it", async () => {
    const target = path.join(outside, "secret.txt");
    await fs.writeFile(target, "secret");
    const link = path.join(root, "link.png");
    await fs.symlink(target, link);
    await expect(resolveLocalFile(link, [root])).rejects.toThrow(/resolves to .*outside every/);
  });

  it("follows a symlink inside a root that stays inside it", async () => {
    const real = path.join(root, "real.png");
    await fs.writeFile(real, "PNG");
    const link = path.join(root, "alias.png");
    await fs.symlink(real, link);
    expect(await resolveLocalFile(link, [root])).toBe(real);
  });

  it("says the file was not found, with the mount hint, when it is missing under a root", async () => {
    const missing = path.join(root, "gone.png");
    const err = await resolveLocalFile(missing, [root]).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/File not found on the server/);
    expect((err as Error).message).toMatch(/mounted into the container at the same path/);
  });
});
