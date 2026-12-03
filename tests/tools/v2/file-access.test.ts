import { describe, expect, it, vi } from "vitest";

import type { JiraClient } from "../../../src/auth/jira-client.js";
import { assertServerReadablePath } from "../../../src/core/file-access.js";
import { embedImagesForAction } from "../../../src/core/embed-images.js";
import { handleAttachmentAdd } from "../../../src/tools/v2/attachment-upload.js";
import { handleV2Tool } from "../../../src/tools/v2/index.js";

// Shared HTTP refuses local paths before any upload. Stub the upload
// primitive so a regression that reaches it is visible as a call.
vi.mock("../../../src/core/attachments.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/core/attachments.js")>();
  return {
    ...actual,
    uploadAttachment: vi.fn(),
  };
});

import { uploadAttachment } from "../../../src/core/attachments.js";

function fakeClient(): JiraClient {
  return {
    attachmentUploadUrl: vi
      .fn()
      .mockResolvedValue("https://jira.example/rest/api/3/issue/PROJ-1/attachments"),
    getAuthorizationHeader: vi.fn().mockReturnValue("Basic test"),
  } as unknown as JiraClient;
}

describe("assertServerReadablePath", () => {
  it("allows any path in local mode (the default)", () => {
    expect(() => assertServerReadablePath("/tmp/shot.png")).not.toThrow();
    expect(() => assertServerReadablePath("/tmp/shot.png", "local")).not.toThrow();
  });

  it("refuses a path in remote mode with a clear message", () => {
    expect(() => assertServerReadablePath("/tmp/shot.png", "remote")).toThrow(
      /shared over HTTP.*\/tmp\/shot\.png/,
    );
  });
});

describe("attachment.add on a shared HTTP server", () => {
  it("refuses a local path before calling Jira", async () => {
    vi.mocked(uploadAttachment).mockClear();
    const client = fakeClient();
    await expect(
      handleAttachmentAdd(client, { action: "add", issueIdOrKey: "PROJ-1", filePath: "/tmp/x.png" }, "remote"),
    ).rejects.toThrow(/shared over HTTP/);
    expect(client.attachmentUploadUrl).not.toHaveBeenCalled();
    expect(uploadAttachment).not.toHaveBeenCalled();
  });

  it("refuses the whole call when any one of several paths is local", async () => {
    vi.mocked(uploadAttachment).mockClear();
    await expect(
      handleV2Tool(
        fakeClient(),
        "jira_attachment",
        { action: "add", issueIdOrKey: "PROJ-1", filePath: ["/tmp/a.png", "/tmp/b.png"] },
        [],
        "remote",
      ),
    ).rejects.toThrow(/shared over HTTP/);
    expect(uploadAttachment).not.toHaveBeenCalled();
  });
});

describe("local-image embedding on a shared HTTP server", () => {
  it("refuses a local image in issue.update before calling Jira", async () => {
    const client = fakeClient();
    const args = {
      action: "update",
      issueIdOrKey: "PROJ-2",
      fields: { description: "![shot](/tmp/shot.png)" },
    };
    await expect(
      embedImagesForAction("jira_issue", "update", args, client, undefined, "remote"),
    ).rejects.toThrow(/shared over HTTP/);
    expect(client.attachmentUploadUrl).not.toHaveBeenCalled();
    expect(uploadAttachment).not.toHaveBeenCalled();
  });

  it("still passes remote images through untouched in remote mode", async () => {
    const args = {
      action: "add",
      issueIdOrKey: "PROJ-2",
      body: "![x](https://example.com/x.png)",
    };
    const out = await embedImagesForAction("jira_comment", "add", args, fakeClient(), undefined, "remote");
    expect(out).toBe(args);
  });
});
