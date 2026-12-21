// Side-effecting application flows: workspace, files, the diff review queue,
// checkpoints, permissions, hooks and MCP wiring. No LLM logic lives here.
import { api } from "./lib/tauri";
import { applyDecisions, computeHunks, countDecisions } from "./lib/diff";
import { blockedBy, EMPTY_HOOKS, parseHooks, postCommands } from "./lib/hooks";
import { estimateTokens } from "./lib/context";
import { startMcpServers } from "./lib/mcp";
import { saveSettings } from "./lib/settings";
import { firstBinary, NEVER_ALWAYS_ALLOW } from "./lib/shellPolicy";
import { getState, setState } from "./store";
import type { PendingEdit, PermissionChoice } from "./store";
import type { Decision, HooksConfig, LlmUsage, Settings, TimelineBody, TimelineItem } from "./types";

// ---------- helpers ----------

/** Normalize separators so Windows paths compare equal regardless of origin. */
export function norm(p: string): string {
  return p.replace(/\\/g, "/");
}

export function relPath(root: string, abs: string): string {
  const base = norm(root).replace(/\/+$/, "") + "/";
  const a = norm(abs);
  return a.startsWith(base) ? a.slice(base.length) : a;
}

let seq = 0;
const nextId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`;
const nowTime = () => new Date().toLocaleTimeString();

export function notify(text: string): void {
  setState({ notice: text });
  setTimeout(() => {
    if (getState().notice === text) setState({ notice: null });
  }, 4000);
}

/** Echo agent activity into the terminal panel (rendered by Terminal.tsx). */
export function logTerminal(text: string): void {
  window.dispatchEvent(new CustomEvent("cuesor:terminal", { detail: text }));
}

// ---------- timeline ----------

export function addItem(body: TimelineBody): string {
  const id = nextId();
  setState((s) => ({ timeline: [...s.timeline, { ...body, id } as TimelineItem] }));
  return id;
}

export function patchItem(id: string, patch: Partial<TimelineBody>): void {
  setState((s) => ({
    timeline: s.timeline.map((it) => (it.id === id ? ({ ...it, ...patch } as TimelineItem) : it)),
  }));
}

export function removeItem(id: string): void {
  setState((s) => ({ timeline: s.timeline.filter((it) => it.id !== id) }));
}

export { nowTime };

// ---------- usage ----------

export function addUsage(u: LlmUsage): void {
  setState((s) => ({
    usage: { ...s.usage, input: s.usage.input + u.input, output: s.usage.output + u.output },
  }));
}

export function refreshContext(): void {
  const tokens = estimateTokens(getState().history);
  setState((s) => ({ usage: { ...s.usage, context: tokens } }));
}

// ---------- workspace & settings ----------

export async function openWorkspace(path: string): Promise<void> {
  const root = norm(path).replace(/\/+$/, "");
  stopAgent();
  setState({
    root,
    open: [],
    activePath: null,
    selection: null,
    pending: {},
    reviewPath: null,
    timeline: [],
    history: [],
    usage: { input: 0, output: 0, context: 0 },
    shellAllow: [],
    hooksTrusted: false,
    hooks: EMPTY_HOOKS,
  });
  await loadHooks(root);
  addItem({ kind: "info", text: `Workspace: ${root}` });
  await restartMcp();
}

/** Pre-tool hooks always apply. Post-tool hooks run shell commands, so they need explicit trust. */
export async function loadHooks(root: string): Promise<void> {
  const raw = await api.readOptional(`${root}/.agent/hooks.json`).catch(() => null);
  if (!raw) return;
  let hooks: HooksConfig;
  try {
    hooks = parseHooks(raw);
  } catch (e) {
    addItem({ kind: "error", text: `.agent/hooks.json is invalid JSON: ${String(e)}` });
    return;
  }
  let trusted = hooks.postToolUse.length === 0;
  if (!trusted) {
    const list = hooks.postToolUse.map((h) => `  ${h.run}`).join("\n");
    trusted = window.confirm(
      `This workspace's .agent/hooks.json runs these commands after edits:\n\n${list}\n\nAllow them for this session?`,
    );
  }
  setState({
    hooks: trusted ? hooks : { preToolUse: hooks.preToolUse, postToolUse: [] },
    hooksTrusted: trusted,
  });
  addItem({
    kind: "info",
    text: `Loaded ${hooks.preToolUse.length} pre-tool and ${trusted ? hooks.postToolUse.length : 0} post-tool hook(s).`,
  });
}

export async function restartMcp(): Promise<void> {
  const { settings, root } = getState();
  const enabled = settings.mcpServers.filter((s) => s.enabled && s.command.trim());
  const { tools, errors } = await startMcpServers(enabled, root ?? undefined);
  setState({ mcpTools: tools });
  for (const err of errors) addItem({ kind: "error", text: `MCP server failed: ${err}` });
  if (enabled.length && !errors.length) {
    addItem({ kind: "info", text: `MCP: ${enabled.length} server(s), ${tools.length} tool(s) available.` });
  }
}

export async function applySettings(next: Settings): Promise<void> {
  saveSettings(next);
  setState({ settings: next });
  await restartMcp();
}

// ---------- open files ----------

export async function openFile(rawPath: string): Promise<void> {
  const path = norm(rawPath);
  if (!getState().open.some((f) => f.path === path)) {
    const content = await api.readFile(path);
    setState((s) => ({ open: [...s.open, { path, content, dirty: false }] }));
  }
  setState({ activePath: path });
}

export function closeFile(path: string): void {
  setState((s) => {
    const open = s.open.filter((f) => f.path !== path);
    const activePath = s.activePath === path ? (open[open.length - 1]?.path ?? null) : s.activePath;
    return { open, activePath };
  });
}

export function updateBuffer(path: string, content: string): void {
  setState((s) => ({
    open: s.open.map((f) => (f.path === path ? { ...f, content, dirty: true } : f)),
  }));
}

export async function saveFile(path: string): Promise<void> {
  const file = getState().open.find((f) => f.path === path);
  if (!file) return;
  await api.writeFile(path, file.content);
  setState((s) => ({ open: s.open.map((f) => (f.path === path ? { ...f, dirty: false } : f)) }));
  notify(`Saved ${path.split("/").pop()}`);
}

/** Reload clean buffers from disk (after a checkpoint restore). */
export async function reloadOpenFiles(): Promise<void> {
  const files = getState().open;
  const next: typeof files = [];
  for (const f of files) {
    const content = await api.readOptional(f.path).catch(() => null);
    if (content !== null) next.push({ ...f, content, dirty: false });
  }
  setState({ open: next, activePath: next.some((f) => f.path === getState().activePath) ? getState().activePath : (next[0]?.path ?? null) });
}

// ---------- diff review queue ----------

/**
 * Queue a proposed full-file content for review. Nothing touches disk here.
 * If a proposal already exists for this file, the original baseline is kept so
 * the user always reviews against what is actually saved.
 */
export async function proposeEdit(
  path: string,
  proposed: string,
  opts: { source: "agent" | "fast"; original?: string },
): Promise<"queued" | "unchanged"> {
  const key = norm(path);
  const existing = getState().pending[key];
  // Baseline is what the user sees: the open buffer (including unsaved edits) if the file is open.
  // Otherwise the diff would silently discard unsaved edits when the proposal is saved.
  const buffer = getState().open.find((f) => f.path === key);
  const original =
    existing?.original ?? opts.original ?? buffer?.content ?? (await api.readOptional(key)) ?? "";
  const hunks = computeHunks(original, proposed);
  if (hunks.length === 0) {
    dropPending(key);
    return "unchanged";
  }
  const decisions: Record<number, Decision> = {};
  for (const h of hunks) decisions[h.id] = "pending";
  const entry: PendingEdit = { path: key, original, proposed, hunks, decisions, streaming: false, source: opts.source };
  setState((s) => ({ pending: { ...s.pending, [key]: entry }, reviewPath: key }));
  return "queued";
}

/** Synchronous streaming update used while Fast mode is generating tokens. */
export function streamProposal(path: string, proposed: string, original: string): void {
  const key = norm(path);
  const entry: PendingEdit = {
    path: key,
    original,
    proposed,
    hunks: [],
    decisions: {},
    streaming: true,
    source: "fast",
  };
  setState((s) => ({ pending: { ...s.pending, [key]: entry }, reviewPath: key }));
}

export function setDecision(path: string, hunkId: number, decision: Decision): void {
  setState((s) => {
    const p = s.pending[path];
    if (!p) return {};
    const next: PendingEdit = { ...p, decisions: { ...p.decisions, [hunkId]: decision } };
    return { pending: { ...s.pending, [path]: next } };
  });
}

export function setAllDecisions(path: string, decision: Decision): void {
  setState((s) => {
    const p = s.pending[path];
    if (!p) return {};
    const decisions: Record<number, Decision> = {};
    for (const h of p.hunks) decisions[h.id] = decision;
    return { pending: { ...s.pending, [path]: { ...p, decisions } } };
  });
}

function dropPending(path: string): void {
  setState((s) => {
    const pending = { ...s.pending };
    delete pending[path];
    const remaining = Object.keys(pending);
    const reviewPath = s.reviewPath === path ? (remaining[0] ?? null) : s.reviewPath;
    return { pending, reviewPath };
  });
}

export function discardPending(path: string): void {
  dropPending(path);
}

/**
 * Write the accepted hunks to disk. Undecided hunks count as rejected.
 * Post-tool hooks (e.g. formatters) run after the write lands.
 */
export async function commitPending(path: string): Promise<void> {
  const p = getState().pending[path];
  if (!p || p.streaming) return;
  const counts = countDecisions(p.hunks, p.decisions);
  const root = getState().root ?? "";
  const rel = relPath(root, path);

  if (counts.accepted === 0) {
    dropPending(path);
    addItem({ kind: "info", text: `Rejected all ${p.hunks.length} hunk(s) in ${rel}; file unchanged.` });
    return;
  }

  const content = applyDecisions(p.original, p.hunks, p.decisions);
  await api.writeFile(path, content);
  setState((s) => ({
    open: s.open.map((f) => (f.path === path ? { ...f, content, dirty: false } : f)),
  }));
  dropPending(path);
  addItem({
    kind: "info",
    text: `Saved ${rel}: ${counts.accepted} hunk(s) accepted, ${counts.rejected + counts.pending} rejected.`,
  });
  await runPostHooks(rel);
}

export async function commitAll(): Promise<void> {
  for (const path of Object.keys(getState().pending)) {
    await commitPending(path);
  }
}

async function runPostHooks(rel: string): Promise<void> {
  const { hooks, root } = getState();
  if (!root) return;
  for (const cmd of postCommands(hooks, "write_file", rel)) {
    logTerminal(`\r\n\x1b[35m[hook] $ ${cmd}\x1b[0m\r\n`);
    const r = await api.runShell(root, cmd, 120).catch((e) => ({
      exit_code: -1,
      stdout: "",
      stderr: String(e),
      timed_out: false,
    }));
    logTerminal((r.stdout + r.stderr).replace(/\n/g, "\r\n"));
    if (r.exit_code !== 0) {
      addItem({ kind: "error", text: `Post-edit hook failed (exit ${r.exit_code}): ${cmd}` });
    }
  }
}

/** Gate used by the agent's write_file tool before queueing a proposal. */
export function preWriteBlock(rel: string): string | null {
  return blockedBy(getState().hooks, "write_file", rel);
}

// ---------- checkpoints ----------

export async function createCheckpoint(label: string): Promise<string> {
  const { root, history } = getState();
  if (!root) throw new Error("No workspace open");
  const sha = await api.checkpointCreate(root, label);
  addItem({ kind: "checkpoint", sha, label, historyLength: history.length, time: nowTime() });
  return sha;
}

export async function restoreCheckpoint(itemId: string): Promise<void> {
  const st = getState();
  if (st.busy) {
    notify("Stop the running agent before restoring a checkpoint.");
    return;
  }
  const idx = st.timeline.findIndex((i) => i.id === itemId);
  const item = st.timeline[idx];
  if (!item || item.kind !== "checkpoint" || !st.root) return;

  await api.checkpointRestore(st.root, item.sha);
  setState((s) => ({
    timeline: s.timeline
      .slice(0, idx + 1)
      .map((it): TimelineItem =>
        it.id === itemId && it.kind === "checkpoint" ? { ...it, restored: true } : it,
      ),
    history: s.history.slice(0, item.historyLength),
    pending: {},
    reviewPath: null,
  }));
  await reloadOpenFiles();
  refreshContext();
  addItem({ kind: "info", text: `Restored checkpoint ${item.sha.slice(0, 8)} (${item.label}).` });
}

// ---------- permissions ----------

export function requestPermission(command: string): Promise<PermissionChoice> {
  return new Promise((resolve) => {
    setState({
      permission: {
        command,
        alwaysAllowable: !NEVER_ALWAYS_ALLOW.has(firstBinary(command)),
        resolve: (choice) => {
          setState({ permission: null });
          resolve(choice);
        },
      },
    });
  });
}

export function isShellAllowed(command: string): boolean {
  return getState().shellAllow.includes(firstBinary(command));
}

export function allowShellBinary(command: string): void {
  const bin = firstBinary(command);
  setState((s) => ({ shellAllow: s.shellAllow.includes(bin) ? s.shellAllow : [...s.shellAllow, bin] }));
}

// ---------- agent control ----------

export function stopAgent(): void {
  const st = getState();
  st.permission?.resolve("deny");
  st.abort?.abort();
}

export function setMode(mode: "fast" | "agent"): void {
  setState({ mode });
}

export function togglePlanMode(): void {
  setState((s) => ({ planMode: !s.planMode }));
}
