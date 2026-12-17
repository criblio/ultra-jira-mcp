import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleV2Tool } from "../../../src/tools/v2/index.js";
import {
  __resetSessionCacheDirForTests,
  sessionCacheDir,
} from "../../../src/core/sandbox.js";
import type { JiraClient } from "../../../src/auth/jira-client.js";

// The network-touching upload is mocked; the local-file policy and the
// handlers run for real.
vi.mock("../../../src/core/attachments.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/core/attachments.js")>();
  return {
    ...actual,
    uploadAttachment: vi.fn(),
  };
});

import { uploadAttachment } from "../../../src/core/attachments.js";

const originalSessionId = process.env.MCP_SESSION_ID;
let base: string;
let root: string;
let outside: string;

beforeEach(async () => {
  process.env.MCP_SESSION_ID = `attach-local-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  __resetSessionCacheDirForTests();
  vi.mocked(uploadAttachment).mockReset();
  vi.mocked(uploadAttachment).mockResolvedValue([
    { id: "1", filename: "x", mimeType: "image/png", size: 1, content: "https://jira.example/c/1", created: "" },
  ]);
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "attach-local-")));
  root = path.join(base, "root");
  outside = path.join(base, "outside");
  await fs.mkdir(root);
  await fs.mkdir(outside);
});

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true });
  await fs.rm(sessionCacheDir(), { recursive: true, force: true });
  if (originalSessionId === undefined) delete process.env.MCP_SESSION_ID;
  else process.env.MCP_SESSION_ID = originalSessionId;
  __resetSessionCacheDirForTests();
});

function fakeClient(): JiraClient {
  return {
    attachmentUploadUrl: vi
      .fn()
      .mockResolvedValue("https://jira.example/rest/api/3/issue/PROJ-1/attachments"),
    getAuthorizationHeader: vi.fn().mockReturnValue("Basic test"),
  } as unknown as JiraClient;
}

describe("jira_attachment add with HTTP file roots", () => {
  it("reads a file under a root and names it after the requested path", async () => {
    const file = path.join(root, "shot.png");
    await fs.writeFile(file, "PNG");

    await handleV2Tool(
      fakeClient(),
      "jira_attachment",
      { action: "add", issueIdOrKey: "PROJ-1", filePath: file },
      [],
      [root],
    );

    expect(vi.mocked(uploadAttachment)).toHaveBeenCalledWith(
      { filePath: file, filename: "shot.png" },
      expect.any(Object),
    );
  });

  it("refuses a path outside every root before any Jira call", async () => {
    const client = fakeClient();
    await expect(
      handleV2Tool(
        client,
        "jira_attachment",
        { action: "add", issueIdOrKey: "PROJ-1", filePath: path.join(outside, "id_rsa") },
        [],
        [root],
      ),
    ).rejects.toThrow(/outside every directory in JIRA_MCP_FILE_ROOTS/);
    expect(client.attachmentUploadUrl).not.toHaveBeenCalled();
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });

  it("refuses every local path when the roots are unset, naming the variable", async () => {
    const client = fakeClient();
    const file = path.join(root, "shot.png");
    await fs.writeFile(file, "PNG");
    await expect(
      handleV2Tool(
        client,
        "jira_attachment",
        { action: "add", issueIdOrKey: "PROJ-1", filePath: file },
        [],
        [],
      ),
    ).rejects.toThrow(/JIRA_MCP_FILE_ROOTS/);
    expect(client.attachmentUploadUrl).not.toHaveBeenCalled();
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });

  it("uploads nothing when one file in a batch is refused", async () => {
    const good = path.join(root, "ok.png");
    await fs.writeFile(good, "PNG");
    const client = fakeClient();
    await expect(
      handleV2Tool(
        client,
        "jira_attachment",
        {
          action: "add",
          issueIdOrKey: "PROJ-1",
          filePath: [good, path.join(outside, "secret.txt")],
        },
        [],
        [root],
      ),
    ).rejects.toThrow(/outside every directory/);
    expect(client.attachmentUploadUrl).not.toHaveBeenCalled();
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });

  it("leaves stdio unchanged: no roots means the path is read as given", async () => {
    await handleV2Tool(fakeClient(), "jira_attachment", {
      action: "add",
      issueIdOrKey: "PROJ-1",
      filePath: "/somewhere/else/x.png",
    });
    expect(vi.mocked(uploadAttachment)).toHaveBeenCalledWith(
      { filePath: "/somewhere/else/x.png", filename: "x.png" },
      expect.any(Object),
    );
  });
});

describe("issue.update / comment.add local images with HTTP file roots", () => {
  it("refuses an out-of-root image in a later field before uploading the earlier one", async () => {
    const inside = path.join(root, "a.png");
    await fs.writeFile(inside, "PNG");
    const client = fakeClient();

    await expect(
      handleV2Tool(
        client,
        "jira_issue",
        {
          action: "update",
          issueIdOrKey: "PROJ-1",
          fields: {
            description: `![a](${inside})`,
            environment: `![b](${path.join(outside, "b.png")})`,
          },
        },
        [],
        [root],
      ),
    ).rejects.toThrow(/outside every directory in JIRA_MCP_FILE_ROOTS/);
    expect(client.attachmentUploadUrl).not.toHaveBeenCalled();
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });

  it("refuses a comment image outside the roots when the roots are unset", async () => {
    const client = fakeClient();
    await expect(
      handleV2Tool(
        client,
        "jira_comment",
        {
          action: "add",
          issueIdOrKey: "PROJ-1",
          body: `![k](${path.join(outside, "key.png")})`,
        },
        [],
        [],
      ),
    ).rejects.toThrow(/JIRA_MCP_FILE_ROOTS/);
    expect(client.attachmentUploadUrl).not.toHaveBeenCalled();
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });
});
