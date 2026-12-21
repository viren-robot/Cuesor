// Tool definitions and execution for the agent. Every tool call is routed
// through the same permission, hook and review gates as the UI.
import * as A from "../actions";
import { api } from "../lib/tauri";
import { callMcp, hasMcpTool } from "../lib/mcp";
import { chat } from "../lib/llm";
import { compactHistory } from "../lib/context";
import { isReadOnlyCommand } from "../lib/shellPolicy";
import { getState } from "../store";
import type { LlmMessage, ToolCall, ToolSpec } from "../types";

export type ToolScope = "agent" | "plan" | "subagent";

export interface ToolResult {
  ok: boolean;
  output: string;
}

const MAX_OUTPUT = 20_000;

const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
});

export const TOOLS = {
  read_file: {
    name: "read_file",
    description:
      "Read a text file in the workspace. Returns numbered lines. If a proposal for this file is queued for review, returns the proposed version.",
    parameters: obj({ path: { type: "string", description: "Workspace-relative or absolute path" } }, ["path"]),
  },
  write_file: {
    name: "write_file",
    description:
      "Write the FULL new contents of a file. The change is queued for the user's hunk-by-hunk diff review and only reaches disk once accepted. Prefer small, targeted edits; read a file before rewriting it.",
    parameters: obj(
      {
        path: { type: "string" },
        content: { type: "string", description: "Complete file contents" },
      },
      ["path", "content"],
    ),
  },
  search_code: {
    name: "search_code",
    description: "Search the workspace with ripgrep. Returns up to 200 matching lines as path:line:text.",
    parameters: obj(
      {
        pattern: { type: "string", description: "Regular expression (ripgrep syntax)" },
        glob: { type: "string", description: "Optional file glob, e.g. **/*.ts" },
      },
      ["pattern"],
    ),
  },
  run_shell: {
    name: "run_shell",
    description:
      "Run a shell command in the workspace root. Returns exit code, stdout and stderr. Read-only inspection commands run automatically; anything else requires the user's permission.",
    parameters: obj(
      {
        command: { type: "string" },
        timeout_seconds: { type: "number", description: "Default 120" },
      },
      ["command"],
    ),
  },
  spawn_subagent: {
    name: "spawn_subagent",
    description:
      "Delegate a noisy, self-contained investigation (broad searches, triaging long test logs) to a sub-agent with its own isolated context. Returns only its concise final answer. The sub-agent is read-only.",
    parameters: obj({ task: { type: "string", description: "Self-contained task description" } }, ["task"]),
  },
} satisfies Record<string, ToolSpec>;

export function specsFor(scope: ToolScope): ToolSpec[] {
  switch (scope) {
    case "agent":
      return [
        TOOLS.read_file,
        TOOLS.write_file,
        TOOLS.search_code,
        TOOLS.run_shell,
        TOOLS.spawn_subagent,
        ...getState().mcpTools,
      ];
    case "plan":
      return [TOOLS.read_file, TOOLS.search_code, TOOLS.run_shell, TOOLS.spawn_subagent];
    case "subagent":
      return [TOOLS.read_file, TOOLS.search_code, TOOLS.run_shell];
  }
}

export function truncate(s: string, max = MAX_OUTPUT): string {
  return s.length > max ? `${s.slice(0, max)}\n…[truncated ${s.length - max} characters]` : s;
}

/** Normalize to forward slashes and resolve against the workspace, refusing escapes. */
export function resolvePath(root: string, p: string): string {
  const base = A.norm(root).replace(/\/+$/, "");
  const raw = A.norm(p.trim());
  const isAbs = /^([a-zA-Z]:)?\//.test(raw);
  const joined = isAbs ? raw : `${base}/${raw}`;
  const segs: string[] = [];
  for (const s of joined.split("/")) {
    if (s === "..") segs.pop();
    else if (s !== ".") segs.push(s);
  }
  const result = segs.join("/");
  if (!`${result}/`.startsWith(`${base}/`)) {
    throw new Error(`Path "${p}" is outside the workspace.`);
  }
  return result;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

function ok(output: string): ToolResult {
  return { ok: true, output };
}

function fail(output: string): ToolResult {
  return { ok: false, output };
}

export async function executeTool(call: ToolCall, scope: ToolScope, signal?: AbortSignal): Promise<ToolResult> {
  const st = getState();
  const root = st.root;
  if (!root) return fail("No workspace is open.");
  const args = call.args;

  try {
    switch (call.name) {
      case "read_file": {
        const abs = resolvePath(root, str(args.path));
        const pending = st.pending[abs];
        const text = pending ? pending.proposed : await api.readFile(abs);
        const lines = text.split("\n").map((l, i) => `${i + 1}\t${l}`);
        const note = pending ? "(showing the queued proposal, not yet on disk)\n" : "";
        return ok(truncate(note + lines.join("\n")));
      }

      case "write_file": {
        if (scope !== "agent") return fail("write_file is not available in this mode.");
        const abs = resolvePath(root, str(args.path));
        const rel = A.relPath(root, abs);
        const blocked = A.preWriteBlock(rel);
        if (blocked) return fail(`Blocked by hook: ${blocked}`);
        const content = str(args.content);
        const result = await A.proposeEdit(abs, content, { source: "agent" });
        if (result === "unchanged") return ok(`No changes: ${rel} already has this content.`);
        return ok(
          `Queued ${rel} (${content.split("\n").length} lines) for the user's diff review. ` +
            `The user will accept or reject each hunk. Continue with the task.`,
        );
      }

      case "search_code": {
        const out = await api.searchCode(root, str(args.pattern), args.glob ? str(args.glob) : undefined);
        return ok(truncate(out));
      }

      case "run_shell": {
        const command = str(args.command).trim();
        if (!command) return fail("Empty command.");
        const readOnly = isReadOnlyCommand(command);
        if (!readOnly) {
          if (scope !== "agent") {
            return fail(
              "Refused: only read-only commands are allowed in Plan Mode and sub-agents. Describe this command in the plan instead.",
            );
          }
          if (!A.isShellAllowed(command)) {
            const choice = await A.requestPermission(command);
            if (choice === "deny") return fail("The user denied this command.");
            if (choice === "always") A.allowShellBinary(command);
          }
        }
        A.logTerminal(`\r\n\x1b[36m$ ${command}\x1b[0m\r\n`);
        const timeout = Number(args.timeout_seconds) || undefined;
        const r = await api.runShell(root, command, timeout);
        A.logTerminal(`${(r.stdout + r.stderr).replace(/\r?\n/g, "\r\n")}\r\n`);
        const body = [
          `exit code: ${r.exit_code ?? "none"}${r.timed_out ? " (timed out)" : ""}`,
          r.stdout ? `stdout:\n${r.stdout}` : "",
          r.stderr ? `stderr:\n${r.stderr}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        return { ok: r.exit_code === 0 && !r.timed_out, output: truncate(body) };
      }

      case "spawn_subagent": {
        if (scope === "subagent") return fail("Sub-agents cannot spawn sub-agents.");
        const task = str(args.task).trim();
        if (!task) return fail("Empty task.");
        return ok(await runSubagent(task, signal));
      }

      default: {
        if (hasMcpTool(call.name)) {
          if (scope !== "agent") return fail("MCP tools are only available in agent mode.");
          return ok(truncate(await callMcp(call.name, args)));
        }
        return fail(`Unknown tool: ${call.name}`);
      }
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

const SUBAGENT_SYSTEM = `You are a focused sub-agent inside Cuesor. You have an isolated context.
Use the tools to investigate the task. You are read-only: do not modify files.
Finish with a concise answer (at most 300 words) that cites file paths and line numbers and states any verification results. No preamble.`;

/** Runs a nested loop on the fast model with a private history. Only the final answer returns. */
export async function runSubagent(task: string, signal?: AbortSignal): Promise<string> {
  const profile = getState().settings.fast;
  const history: LlmMessage[] = [{ role: "user", content: task }];
  for (let step = 0; step < 10; step++) {
    const res = await chat(profile, history, { system: SUBAGENT_SYSTEM, tools: specsFor("subagent"), signal });
    A.addUsage(res.usage);
    history.push({
      role: "assistant",
      content: res.text,
      toolCalls: res.toolCalls.length ? res.toolCalls : undefined,
    });
    if (res.toolCalls.length === 0) {
      return res.text.trim() || "(sub-agent returned no answer)";
    }
    for (const call of res.toolCalls) {
      const r = await executeTool(call, "subagent", signal);
      history.push({ role: "tool", toolCallId: call.id, name: call.name, content: r.output });
    }
    compactHistory(history, 24_000);
  }
  return "Sub-agent hit its step limit. Retry with a narrower task.";
}
