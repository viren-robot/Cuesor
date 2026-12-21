// The agent loop (autonomous + Plan Mode) and the Fast Inline streaming editor.
import * as A from "../actions";
import { chat } from "../lib/llm";
import { compactHistory, loadInstructions } from "../lib/context";
import { getState } from "../store";
import type { ToolCall } from "../types";
import { executeTool, specsFor, truncate } from "./tools";
import type { ToolScope } from "./tools";

const AGENT_SYSTEM = `You are Cuesor, an autonomous coding agent working inside the user's workspace.
Loop: explore (search_code, read_file) -> make a short plan -> edit (write_file) -> verify (run_shell: build, tests, linters) -> fix -> repeat until verification passes.
Rules:
- Edits are queued for the user's diff review. Do not assume a change is on disk until the user confirms.
- Prefer small, targeted edits. Read a file before rewriting it.
- Use spawn_subagent for broad searches or long test logs to keep your own context small.
- Never read or modify secrets (.env files, credentials, keys) unless the user explicitly asks.
- Finish with a concise summary: what changed, which files, and the verification result.`;

const PLAN_SYSTEM = `You are Cuesor in PLAN MODE. The workspace is read-only.
Explore with read_file, search_code, run_shell (read-only commands only) and spawn_subagent. Do not try to modify files.
When you have enough context, reply with ONLY a Markdown plan using this structure:
## Goal
## Steps
(numbered; each names the files to touch and the exact change)
## Verification
(exact commands to run, e.g. tests or build)
## Risks & open questions
The user will approve the plan before anything is executed.`;

const FAST_FILE_SYSTEM =
  "You are Cuesor's Fast Inline editor. Output ONLY the complete new contents of the file. No prose, no explanations, no markdown code fences.";
const FAST_SELECTION_SYSTEM =
  "You are Cuesor's Fast Inline editor. Output ONLY the replacement for the selected code, keeping indentation consistent with the surrounding file. No prose, no explanations, no markdown code fences.";

function summarizeArgs(call: ToolCall): string {
  const a = call.args;
  if (typeof a.command === "string") return a.command;
  if (typeof a.path === "string") return a.path;
  if (typeof a.pattern === "string") return `/${a.pattern}/`;
  if (typeof a.task === "string") return a.task.slice(0, 120);
  return JSON.stringify(a).slice(0, 120);
}

/** Strip a leading ```lang line (and a trailing ``` when final) from model output. */
function stripFences(s: string, final: boolean): string {
  let out = s;
  if (out.startsWith("```")) {
    const nl = out.indexOf("\n");
    out = nl >= 0 ? out.slice(nl + 1) : "";
  }
  if (final && out.trimEnd().endsWith("```")) {
    out = out.trimEnd().slice(0, -3);
  }
  return out;
}

function extOf(path: string): string {
  const m = /\.([a-zA-Z0-9]+)$/.exec(path);
  return m ? m[1] : "text";
}

/** Keeps every tool call answered, even if the turn was aborted mid-way. */
export function repairHistory(): void {
  const h = getState().history;
  let ai = -1;
  for (let i = h.length - 1; i >= 0; i--) {
    if (h[i].role === "assistant") {
      ai = i;
      break;
    }
  }
  if (ai < 0) return;
  const last = h[ai];
  if (last.role !== "assistant" || !last.toolCalls?.length) return;
  const answered = new Set(h.slice(ai + 1).filter((m) => m.role === "tool").map((m) => (m as { toolCallId: string }).toolCallId));
  for (const c of last.toolCalls) {
    if (!answered.has(c.id)) {
      h.push({ role: "tool", toolCallId: c.id, name: c.name, content: "Cancelled before completion." });
    }
  }
}

export async function runAgentTurn(userText: string, plan: boolean, signal: AbortSignal): Promise<void> {
  const st = getState();
  const root = st.root;
  if (!root) throw new Error("No workspace open.");

  const instructions = await loadInstructions(root, st.activePath);
  const system =
    (plan ? PLAN_SYSTEM : AGENT_SYSTEM) +
    `\n\nWorkspace root: ${root}` +
    (instructions ? `\n\n# Project instructions (AGENT.md cascade)\n${instructions}` : "");

  const history = getState().history;
  history.push({ role: "user", content: userText });
  const scope: ToolScope = plan ? "plan" : "agent";
  const maxSteps = getState().settings.maxAgentSteps;

  for (let step = 0; step < maxSteps; step++) {
    if (signal.aborted) return;

    const compacted = compactHistory(history, getState().settings.contextLimit);
    if (compacted) {
      A.addItem({ kind: "info", text: `Compacted ${compacted} older tool output(s) to stay within the context limit.` });
    }
    A.refreshContext();

    const itemId = A.addItem({ kind: "assistant", text: "", streaming: true });
    let streamed = "";
    const res = await chat(getState().settings.heavy, history, {
      system,
      tools: specsFor(scope),
      signal,
      onText: (delta) => {
        streamed += delta;
        A.patchItem(itemId, { text: streamed });
      },
    });
    A.addUsage(res.usage);

    if (res.text.trim()) {
      A.patchItem(itemId, { text: res.text, streaming: false });
    } else {
      A.removeItem(itemId);
    }
    history.push({
      role: "assistant",
      content: res.text,
      toolCalls: res.toolCalls.length ? res.toolCalls : undefined,
    });

    if (res.toolCalls.length === 0) {
      if (plan) A.addItem({ kind: "plan", text: res.text });
      A.refreshContext();
      return;
    }

    for (const call of res.toolCalls) {
      if (signal.aborted) return;
      const toolId = A.addItem({ kind: "tool", name: call.name, summary: summarizeArgs(call) });
      const result = await executeTool(call, scope, signal);
      A.patchItem(toolId, { output: truncate(result.output, 4000), ok: result.ok });
      history.push({ role: "tool", toolCallId: call.id, name: call.name, content: result.output });
    }
    A.refreshContext();
  }

  A.addItem({ kind: "info", text: `Stopped after ${maxSteps} steps. Send a message to continue.` });
}

/**
 * Fast Inline mode: one streaming request, no planning. Tokens stream straight
 * into a proposal for the active file (or only the selected range) so the user
 * sees the change arrive live in the diff review.
 */
export async function runFast(instruction: string, signal: AbortSignal): Promise<void> {
  const st = getState();
  const path = st.activePath;
  const file = path ? st.open.find((f) => f.path === path) : undefined;
  if (!path || !file) throw new Error("Fast Inline edits the active file. Open a file first.");

  const original = file.content;
  const sel =
    st.selection && st.selection.path === path && st.selection.endOffset > st.selection.startOffset
      ? st.selection
      : null;
  const prefix = sel ? original.slice(0, sel.startOffset) : "";
  const suffix = sel ? original.slice(sel.endOffset) : "";

  const userPrompt = sel
    ? [
        `File: ${path} (language: ${extOf(path)})`,
        `Full file for context:\n${original}`,
        `Replace this selected code:\n${sel.text}`,
        `Instruction: ${instruction}`,
      ].join("\n\n")
    : [`File: ${path} (language: ${extOf(path)})`, `Current contents:\n${original}`, `Instruction: ${instruction}`].join(
        "\n\n",
      );

  A.addItem({ kind: "user", text: instruction });
  const itemId = A.addItem({ kind: "assistant", text: "Streaming edit into the diff review…", streaming: true });

  let streamed = "";
  A.streamProposal(path, prefix + stripFences(streamed, false) + suffix, original);
  const res = await chat(st.settings.fast, [{ role: "user", content: userPrompt }], {
    system: sel ? FAST_SELECTION_SYSTEM : FAST_FILE_SYSTEM,
    signal,
    maxTokens: 8192,
    onText: (delta) => {
      streamed += delta;
      A.streamProposal(path, prefix + stripFences(streamed, false) + suffix, original);
    },
  });
  A.addUsage(res.usage);

  const finalText = prefix + stripFences(res.text || streamed, true) + suffix;
  const outcome = await A.proposeEdit(path, finalText, { source: "fast", original });
  A.patchItem(itemId, {
    text:
      outcome === "queued"
        ? `Fast edit ready for review in ${A.relPath(st.root ?? "", path)}.`
        : "Fast edit produced no changes.",
    streaming: false,
  });
}
