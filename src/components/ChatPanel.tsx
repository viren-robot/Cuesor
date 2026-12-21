import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { useStore } from "../store";
import { notify, restoreCheckpoint } from "../actions";
import { approvePlan, sendMessage, stop } from "../controller";
import type { TimelineItem } from "../types";

function ToolCard({ item }: { item: Extract<TimelineItem, { kind: "tool" }> }) {
  const status =
    item.ok === undefined ? "running…" : item.ok ? "ok" : "failed";
  const color =
    item.ok === undefined ? "text-sky-300" : item.ok ? "text-emerald-300" : "text-rose-300";
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-2.5 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="font-semibold text-zinc-300">{item.name}</span>
        <span className={`ml-auto ${color}`}>{status}</span>
      </div>
      <div className="mono mt-1 truncate text-[11px] text-zinc-500" title={item.summary}>
        {item.summary}
      </div>
      {item.output && (
        <details className="mt-1">
          <summary className="cursor-pointer text-[11px] text-zinc-500 hover:text-zinc-300">output</summary>
          <pre className="mono mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-black/40 p-2 text-[11px] text-zinc-400">
            {item.output}
          </pre>
        </details>
      )}
    </div>
  );
}

function Entry({ item, busy }: { item: TimelineItem; busy: boolean }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="ml-8 rounded-xl bg-sky-600/20 px-3 py-2 text-sm text-sky-50 whitespace-pre-wrap">{item.text}</div>
      );
    case "assistant":
      return (
        <div className="mr-4 whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">
          {item.text || (item.streaming ? "…" : "")}
          {item.streaming && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-sky-400 align-middle" />}
        </div>
      );
    case "tool":
      return <ToolCard item={item} />;
    case "checkpoint":
      return (
        <div className="flex items-center gap-2 rounded-lg border border-dashed border-zinc-700 px-2.5 py-1.5 text-[11px] text-zinc-400">
          <span className="mono text-zinc-500">◉ {item.sha.slice(0, 8)}</span>
          <span className="truncate">{item.label}</span>
          <span className="ml-auto text-zinc-600">{item.time}</span>
          {item.restored ? (
            <span className="text-amber-300">restored</span>
          ) : (
            <button
              disabled={busy}
              onClick={() => restoreCheckpoint(item.id).catch((e) => notify(String(e)))}
              className="rounded border border-zinc-700 px-2 py-0.5 text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
              title="Roll the workspace and conversation back to this point"
            >
              Restore checkpoint
            </button>
          )}
        </div>
      );
    case "plan":
      return (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-amber-300">Plan</div>
          <div className="prose-sm space-y-2 text-zinc-200 [&_code]:mono [&_code]:text-xs [&_h2]:mt-2 [&_h2]:text-sm [&_h2]:font-semibold [&_li]:ml-4 [&_li]:list-decimal [&_ol]:ml-1">
            <ReactMarkdown>{item.text}</ReactMarkdown>
          </div>
          {item.approved ? (
            <div className="mt-2 text-xs text-emerald-300">Approved — executing.</div>
          ) : (
            <div className="mt-3 flex items-center gap-2">
              <button
                disabled={busy}
                onClick={() => approvePlan(item.id).catch((e) => notify(String(e)))}
                className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                Approve & execute
              </button>
              <span className="text-[11px] text-zinc-500">or type feedback to revise</span>
            </div>
          )}
        </div>
      );
    case "info":
      return <div className="text-[11px] text-zinc-500">{item.text}</div>;
    case "error":
      return <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-xs text-rose-200 whitespace-pre-wrap">{item.text}</div>;
  }
}

export function ChatPanel() {
  const timeline = useStore((s) => s.timeline);
  const busy = useStore((s) => s.busy);
  const mode = useStore((s) => s.mode);
  const planMode = useStore((s) => s.planMode);
  const root = useStore((s) => s.root);
  const hasHooks = useStore((s) => s.hooks.preToolUse.length + s.hooks.postToolUse.length > 0);
  const mcpCount = useStore((s) => s.mcpTools.length);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [timeline]);

  function submit() {
    const text = draft;
    if (!text.trim() || busy) return;
    setDraft("");
    sendMessage(text).catch((e) => notify(String(e)));
  }

  const placeholder =
    mode === "fast"
      ? "Describe the edit for the active file. Select code to narrow it down."
      : planMode
        ? "Describe what you want planned (read-only exploration)…"
        : "Ask the agent to build, fix or refactor…";

  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-zinc-800 px-3 text-xs">
        <span className="font-semibold text-zinc-200">{mode === "fast" ? "Fast Inline" : planMode ? "Plan Mode" : "Agent"}</span>
        <span className="text-zinc-500">
          {mode === "fast" ? "streams into the active file" : planMode ? "read-only · approve before execution" : "autonomous · checkpoints enabled"}
        </span>
        {mcpCount > 0 && <span className="ml-auto rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-300">MCP {mcpCount}</span>}
        {hasHooks && <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">hooks</span>}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {timeline.length === 0 && (
          <div className="mt-10 space-y-2 text-center text-sm text-zinc-500">
            <p>{root ? "Start a conversation with the agent." : "Open a workspace to begin."}</p>
            <p className="text-xs">
              <kbd className="rounded border border-zinc-700 px-1">Shift+Tab</kbd> toggles Plan Mode ·{" "}
              <kbd className="rounded border border-zinc-700 px-1">Ctrl+Alt+M</kbd> toggles Fast/Agent
            </p>
          </div>
        )}
        {timeline.map((item) => (
          <Entry key={item.id} item={item} busy={busy} />
        ))}
      </div>

      <div className="shrink-0 border-t border-zinc-800 p-3">
        <div className="flex items-end gap-2 rounded-xl border border-zinc-700 bg-zinc-950 p-2 focus-within:border-sky-500/60">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={3}
            placeholder={placeholder}
            disabled={!root}
            className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
          />
          {busy ? (
            <button onClick={stop} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500">
              Stop
            </button>
          ) : (
            <button
              onClick={submit}
              disabled={!root || !draft.trim()}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
            >
              Send
            </button>
          )}
        </div>
        <div className="mt-1.5 text-[10px] text-zinc-600">Enter to send · Shift+Enter for a newline</div>
      </div>
    </>
  );
}
