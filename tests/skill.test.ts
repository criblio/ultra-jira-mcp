// The bundled skill (skills/jira): served over MCP by createJiraServer,
// installed by `jira-cli install-skill`, and checked against the
// manifest so its examples can't name operations or flags that don't
// exist.

import * as fs from "node:fs/promises";
import * as path from "node:path";

import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { checkSkillAgainstManifest, readSkillDir } from "ultra-mcp-toolkit/skills";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { JiraClient } from "../src/auth/jira-client.js";
import { operations } from "../src/core/operations.js";
import { createJiraServer, loadJiraSkills } from "../src/server.js";
import { JIRA_SKILL_DIR } from "../src/skill-dir.js";
import { getV2Tools } from "../src/tools/v2/index.js";

const read = (rel: string) => fs.readFile(path.join(JIRA_SKILL_DIR, rel), "utf8");

describe("skills/jira", () => {
  it("has no examples that drift from the manifest", async () => {
    const skill = await readSkillDir(JIRA_SKILL_DIR);
    expect(skill.files.map((f) => f.path)).toEqual([
      "SKILL.md",
      "references/jql.md",
      "references/refs.md",
      "references/writing.md",
    ]);
    expect(
      checkSkillAgainstManifest(skill, operations, {
        cliName: "jira-cli",
        metaCommands: ["install-skill", "status"],
        // Accepted by every operation; carries the user's confirmation.
        globalFlags: ["help", "confirm-token"],
      }),
    ).toEqual([]);
  });

  it("has the frontmatter hosts key on", async () => {
    const md = await read("SKILL.md");
    expect(md.startsWith("---\nname: jira\ndescription: >-\n")).toBe(true);
  });

  it("teaches the connection flow and a working issue.create", async () => {
    const hub = await read("SKILL.md");
    expect(hub).toContain("jira-cli status");
    expect(hub).toContain("JIRA_MCP_SOCKET=<socketAddress>");
    expect(hub).toContain('"No running jira MCP server was found for\nthis session ...');
    // The npm package, not a github: spec: npx reinstalls a github: spec
    // from its branch head, whose dependencies a lagging registry mirror
    // may not have yet.
    expect(hub).toContain("npx -y -p ultra-jira-mcp jira-cli");
    expect(hub).not.toContain("github:");
    const writing = await read("references/writing.md");
    expect(writing).toContain("jira-cli issue.create --fields=@/tmp/issue.json");
    // issue.create has no such flags; the CLI rejects unknown ones (#301).
    // (`--projectKeys` on field.createMeta is real, hence the `=`.)
    expect(`${hub}${writing}`).not.toMatch(/--(projectKey|issueType|summary)=/);
    // Subtasks gotcha that cost real sessions several calls.
    expect(await read("references/jql.md")).toContain("parent = KEY");
  });

  it("is served by createJiraServer over the MCP skills extension", async () => {
    const skills = await loadJiraSkills();
    expect(skills).toBeDefined();
    const mcp = createJiraServer({
      modeState: { mode: "classic", tools: getV2Tools() },
      getClient: () => ({}) as JiraClient,
      disabledActions: [],
      skills,
    });
    const client = new Client({ name: "c", version: "0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcp.connect(st), client.connect(ct)]);

    expect(client.getServerCapabilities()?.extensions).toHaveProperty(["io.modelcontextprotocol/skills"]);
    const list = (await client.request({ method: "skills/list", params: {} }, z.object({}).passthrough())) as {
      skills: Array<{ uri: string; resources: unknown[] }>;
    };
    expect(list.skills.map((s) => s.uri)).toEqual(["skill://jira/SKILL.md"]);
    expect(list.skills[0].resources).toHaveLength(4);
    const jql = await client.readResource({ uri: "skill://jira/references/jql.md" });
    expect((jql.contents[0] as { text: string }).text).toContain("# JQL for common questions");
    // The jira:// resources still list beside the skill files.
    const uris = (await client.listResources()).resources.map((r) => r.uri);
    expect(uris).toEqual(expect.arrayContaining(["jira://projects", "skill://jira/SKILL.md"]));
    await client.close();
  });
});
