import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { embedLocalImages } from "../../src/core/embed-images.js";
import type { JiraClient } from "../../src/auth/jira-client.js";
import type { MediaIdTransport, UploadResponse, UploadTransport } from "../../src/core/attachments.js";

// Local-image embedding under JIRA_MCP_FILE_ROOTS (HTTP mode).

function fakeClient(): JiraClient {
  return {
    attachmentUploadUrl: vi
      .fn()
      .mockResolvedValue("https://jira.example/rest/api/3/issue/PROJ-1/attachments"),
    getAuthorizationHeader: vi.fn().mockReturnValue("Basic test"),
  } as unknown as JiraClient;
}

function fakeUploadTransport(): UploadTransport {
  return vi.fn<UploadTransport>().mockImplementation(() => {
    const res: UploadResponse = {
      statusCode: 200,
      bodyText: () =>
        Promise.resolve(JSON.stringify([{ id: "1", content: "https://jira.example/content/1" }])),
    };
    return Promise.resolve(res);
  });
}

function fakeMediaIdTransport(): MediaIdTransport {
  return vi.fn<MediaIdTransport>().mockResolvedValue({
    statusCode: 303,
    headers: {
      location: "https://api.media.atlassian.com/file/00000001-0000-0000-0000-000000000000/binary?t=x",
    },
    discard: () => Promise.resolve(),
  });
}

describe("embedLocalImages with fileRoots", () => {
  let base: string;
  let root: string;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "embed-roots-"));
    root = path.join(base, "pictures");
    await fs.mkdir(root);
  });

  afterEach(async () => {
    await fs.rm(base, { recursive: true, force: true });
  });

  it("refuses an image outside the roots before any Jira call", async () => {
    const img = path.join(base, "secret.png");
    await fs.writeFile(img, "PNG");
    const client = fakeClient();
    const upload = fakeUploadTransport();

    await expect(
      embedLocalImages(`![x](${img})`, {
        issueKey: "PROJ-1",
        client,
        uploadTransport: upload,
        mediaIdTransport: fakeMediaIdTransport(),
        fileRoots: [root],
      }),
    ).rejects.toThrow(/JIRA_MCP_FILE_ROOTS/);
    expect(client.attachmentUploadUrl).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it("refuses every local image when fileRoots is empty", async () => {
    const img = path.join(root, "shot.png");
    await fs.writeFile(img, "PNG");
    const upload = fakeUploadTransport();

    await expect(
      embedLocalImages(`![x](${img})`, {
        issueKey: "PROJ-1",
        client: fakeClient(),
        uploadTransport: upload,
        mediaIdTransport: fakeMediaIdTransport(),
        fileRoots: [],
      }),
    ).rejects.toThrow(/JIRA_MCP_FILE_ROOTS/);
    expect(upload).not.toHaveBeenCalled();
  });

  it("uploads an image under the roots and rewrites it", async () => {
    const img = path.join(root, "shot.png");
    await fs.writeFile(img, "PNG");
    const upload = fakeUploadTransport();

    const out = await embedLocalImages(`![x](${img})`, {
      issueKey: "PROJ-1",
      client: fakeClient(),
      uploadTransport: upload,
      mediaIdTransport: fakeMediaIdTransport(),
      fileRoots: [root],
    });

    expect(out).toBe("![x](attachment:00000001-0000-0000-0000-000000000000)");
    expect(upload).toHaveBeenCalledTimes(1);
  });
});
