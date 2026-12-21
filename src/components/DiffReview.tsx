import { DiffEditor } from "@monaco-editor/react";
import { useStore, setState } from "../store";
import {
  commitPending,
  discardPending,
  notify,
  relPath,
  setAllDecisions,
  setDecision,
} from "../actions";
import { countDecisions } from "../lib/diff";
import { languageFor } from "./EditorPane";
import type { Decision, Hunk } from "../types";

function HunkCard({
  hunk,
  decision,
  disabled,
  onDecide,
}: {
  hunk: Hunk;
  decision: Decision;
  disabled: boolean;
  onDecide: (d: Decision) => void;
}) {
  const badge =
    decision === "accepted"
      ? "bg-emerald-500/20 text-emerald-300"
      : decision === "rejected"
        ? "bg-rose-500/20 text-rose-300"
        : "bg-zinc-700 text-zinc-300";
  const preview = (lines: string[], sign: "-" | "+", cls: string) =>
    lines.slice(0, 6).map((l, i) => (
      <div key={i} className={`mono truncate whitespace-pre px-1 text-[11px] ${cls}`}>
        {sign} {l}
      </div>
    ));

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2">
      <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
        <span>
          Hunk {hunk.id + 1} · line {hunk.oldStart + 1} · −{hunk.oldLines.length} +{hunk.newLines.length}
        </span>
        <span className={`rounded px-1.5 py-0.5 ${badge}`}>{decision}</span>
      </div>
      <div className="max-h-40 overflow-hidden rounded bg-zinc-950/80 py-1">
        {preview(hunk.oldLines, "-", "text-rose-300/90")}
        {preview(hunk.newLines, "+", "text-emerald-300/90")}
        {hunk.oldLines.length + hunk.newLines.length > 12 && (
          <div className="px-1 text-[10px] text-zinc-500">…{hunk.oldLines.length + hunk.newLines.length - 12} more lines</div>
        )}
      </div>
      <div className="mt-2 flex gap-2">
        <button
          disabled={disabled}
          onClick={() => onDecide("accepted")}
          className="flex-1 rounded bg-emerald-600/80 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
        >
          Accept hunk
        </button>
        <button
          disabled={disabled}
          onClick={() => onDecide("rejected")}
          className="flex-1 rounded bg-zinc-700 px-2 py-1 text-xs font-medium text-zinc-100 hover:bg-rose-600/80 disabled:opacity-40"
        >
          Reject hunk
        </button>
      </div>
    </div>
  );
}

export function DiffReview() {
  const reviewPath = useStore((s) => s.reviewPath);
  const pending = useStore((s) => s.pending);
  const sideBySide = useStore((s) => s.sideBySide);
  const root = useStore((s) => s.root) ?? "";
  const entry = reviewPath ? pending[reviewPath] : undefined;
  const files = Object.keys(pending);

  if (!entry || !reviewPath) {
    return <div className="flex h-full items-center justify-center text-sm text-zinc-500">No pending changes.</div>;
  }

  const counts = countDecisions(entry.hunks, entry.decisions);
  const disabled = entry.streaming;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-zinc-800 bg-zinc-900">
        {files.map((f) => (
          <button
            key={f}
            onClick={() => setState({ reviewPath: f })}
            className={`flex items-center gap-2 border-r border-zinc-800 px-3 text-xs ${
              f === reviewPath ? "bg-zinc-950 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span className="max-w-[200px] truncate">{relPath(root, f)}</span>
            {pending[f].streaming && <span className="text-[10px] text-sky-300">streaming</span>}
          </button>
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs">
        <span className="font-medium text-zinc-200">{relPath(root, reviewPath)}</span>
        <span className="text-zinc-500">
          via {entry.source === "fast" ? "Fast Inline" : "agent"} · {entry.hunks.length} hunk(s) ·{" "}
          {counts.accepted} accepted · {counts.rejected} rejected · {counts.pending} pending
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={() => setState((s) => ({ sideBySide: !s.sideBySide }))}
            className="rounded border border-zinc-700 px-2 py-1 hover:bg-zinc-800"
          >
            {sideBySide ? "Inline view" : "Side-by-side"}
          </button>
          <button
            disabled={disabled || entry.hunks.length === 0}
            onClick={() => setAllDecisions(reviewPath, "accepted")}
            className="rounded bg-emerald-600/80 px-2 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            Accept all
          </button>
          <button
            disabled={disabled || entry.hunks.length === 0}
            onClick={() => setAllDecisions(reviewPath, "rejected")}
            className="rounded bg-zinc-700 px-2 py-1 hover:bg-rose-600/80 disabled:opacity-40"
          >
            Reject all
          </button>
          <button
            disabled={disabled || counts.accepted === 0}
            onClick={() => commitPending(reviewPath).catch((e) => notify(String(e)))}
            className="rounded bg-sky-600 px-2 py-1 font-medium text-white hover:bg-sky-500 disabled:opacity-40"
            title="Write accepted hunks to disk. Undecided hunks are treated as rejected."
          >
            Save to disk
          </button>
          <button
            disabled={disabled}
            onClick={() => discardPending(reviewPath)}
            className="rounded px-2 py-1 text-zinc-400 hover:text-rose-300"
          >
            Discard
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 flex-1">
          <DiffEditor
            key={reviewPath}
            original={entry.original}
            modified={entry.proposed}
            language={languageFor(reviewPath)}
            theme="vs-dark"
            options={{
              readOnly: true,
              originalEditable: false,
              renderSideBySide: sideBySide,
              renderOverviewRuler: true,
              minimap: { enabled: false },
              fontSize: 13,
              fontFamily: "JetBrains Mono, Consolas, monospace",
              automaticLayout: true,
              scrollBeyondLastLine: false,
            }}
          />
        </div>

        <aside className="flex w-72 shrink-0 flex-col gap-2 overflow-y-auto border-l border-zinc-800 bg-zinc-900/40 p-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Hunks</div>
          {entry.streaming && (
            <div className="rounded border border-sky-500/30 bg-sky-500/10 p-2 text-xs text-sky-200">
              Streaming changes… hunks appear when generation finishes.
            </div>
          )}
          {entry.hunks.length === 0 && !entry.streaming && (
            <div className="text-xs text-zinc-500">No differences.</div>
          )}
          {entry.hunks.map((h) => (
            <HunkCard
              key={h.id}
              hunk={h}
              decision={entry.decisions[h.id] ?? "pending"}
              disabled={disabled}
              onDecide={(d) => setDecision(reviewPath, h.id, d)}
            />
          ))}
          <div className="mt-auto pt-2 text-[10px] leading-relaxed text-zinc-500">
            Undecided hunks are rejected when you save. Hooks run after the save (for example, a formatter).
          </div>
        </aside>
      </div>
    </div>
  );
}
