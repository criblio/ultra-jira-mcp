import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleAttachmentAdd } from "../../../src/tools/v2/attachment-upload.js";
import { handleV2Tool } from "../../../src/tools/v2/index.js";
import { embedImagesForAction } from "../../../src/core/embed-images.js";
import { uploadAttachment } from "../../../src/core/attachments.js";
import type { JiraClient } from "../../../src/auth/jira-client.js";

// Only the network-touching upload is mocked. The local-file guard runs
// for real, so these tests show that shared HTTP mode refuses before
// any upload is attempted.
vi.mock("../../../src/core/attachments.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/core/attachments.js")>();
  return {
    ...actual,
    uploadAttachment: vi.fn(),
  };
});

function fakeClient() {
  const attachmentUploadUrl = vi
    .fn()
    .mockResolvedValue("https://jira.example/rest/api/3/issue/PROJ-1/attachments");
  const client = {
    attachmentUploadUrl,
    getAuthorizationHeader: vi.fn().mockReturnValue("Basic test"),
  } as unknown as JiraClient;
  return { client, attachmentUploadUrl };
}

const SHARED_HTTP = /shared HTTP mode/;

beforeEach(() => {
  vi.mocked(uploadAttachment).mockReset();
  vi.mocked(uploadAttachment).mockResolvedValue([
    { id: "1", filename: "x.png", mimeType: "image/png", size: 1, content: "https://jira.example/x", created: "" },
  ]);
});

describe("shared HTTP mode refuses local file paths (localFiles: false)", () => {
  it("handleAttachmentAdd rejects before any network call", async () => {
    const { client, attachmentUploadUrl } = fakeClient();
    await expect(
      handleAttachmentAdd(
        client,
        { action: "add", issueIdOrKey: "PROJ-1", filePath: "/tmp/shot.png" },
        { localFiles: false },
      ),
    ).rejects.toThrow(SHARED_HTTP);
    expect(attachmentUploadUrl).not.toHaveBeenCalled();
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });

  it("handleV2Tool rejects jira_attachment add with a clear message", async () => {
    const { client } = fakeClient();
    await expect(
      handleV2Tool(
        client,
        "jira_attachment",
        { action: "add", issueIdOrKey: "PROJ-1", filePath: "/tmp/x.png" },
        [],
        { localFiles: false },
      ),
    ).rejects.toThrow(/jira_attachment\.add.*shared HTTP mode/);
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });

  it("embedImagesForAction rejects a local image in a comment body", async () => {
    const { client, attachmentUploadUrl } = fakeClient();
    await expect(
      embedImagesForAction(
        "jira_comment",
        "add",
        { action: "add", issueIdOrKey: "PROJ-1", body: "see ![shot](./shot.png)" },
        client,
        { localFiles: false },
      ),
    ).rejects.toThrow(SHARED_HTTP);
    expect(attachmentUploadUrl).not.toHaveBeenCalled();
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });

  it("still passes remote image URLs through untouched", async () => {
    const { client, attachmentUploadUrl } = fakeClient();
    const args = {
      action: "add",
      issueIdOrKey: "PROJ-1",
      body: "see ![shot](https://example.com/shot.png)",
    };
    const out = await embedImagesForAction("jira_comment", "add", args, client, {
      localFiles: false,
    });
    expect(out).toBe(args);
    expect(attachmentUploadUrl).not.toHaveBeenCalled();
    expect(vi.mocked(uploadAttachment)).not.toHaveBeenCalled();
  });
});

describe("stdio behavior is unchanged (localFiles unset)", () => {
  it("handleV2Tool still uploads a local file when no flag is given", async () => {
    const { client } = fakeClient();
    const result = (await handleV2Tool(client, "jira_attachment", {
      action: "add",
      issueIdOrKey: "PROJ-1",
      filePath: "/tmp/x.png",
    })) as { summary: Array<{ id: string }> };
    expect(result.summary[0].id).toBe("1");
    expect(vi.mocked(uploadAttachment)).toHaveBeenCalledTimes(1);
  });
});
