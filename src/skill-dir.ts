// Where the bundled skill lives: skills/ at the package root, one level
// up from both src/ and build/. Kept in its own module so jira-cli can
// find it without importing the MCP server.

import * as path from "node:path";
import { fileURLToPath } from "node:url";

export const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));
export const JIRA_SKILL_DIR = path.join(SKILLS_DIR, "jira");
