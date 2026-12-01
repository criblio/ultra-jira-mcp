// Script module for code-api mode: `call(op, args)` from one Node
// process, for loops, polling, and joins that would otherwise start a
// jira-cli per call. Same server lookup and { summary, ref } results as
// jira-cli; direct mode when no server is running. The code-api tool
// response hands agents this file's path.

import { createScriptApi, type ScriptApi } from "ultra-mcp-toolkit/code-api";

import { SOCKET_ENV } from "./cli/connection.js";
import { callDirect } from "./cli/direct.js";
import { JIRA_CODE_API_TOOL_NAME } from "./codeapi/tool.js";

const api: ScriptApi = createScriptApi({
  socketEnvVar: SOCKET_ENV,
  callDirect,
  codeApiToolName: JIRA_CODE_API_TOOL_NAME,
});

export const call: ScriptApi["call"] = api.call;
export const readRef: ScriptApi["readRef"] = api.readRef;
