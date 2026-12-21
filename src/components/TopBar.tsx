import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useStore, setState } from "../store";
import { openWorkspace, setMode, togglePlanMode, notify } from "../actions";

export function TopBar() {
  const root = useStore((s) => s.root);
  const mode = useStore((s) => s.mode);
  const planMode = useStore((s) => s.planMode);
  const pending = useStore((s) => s.pending);
  const reviewPath = useStore((s) => s.reviewPath);
  const usage = useStore((s) => s.usage);
  const limit = useStore((s) => s.settings.contextLimit);
  const termOpen = useStore((s) => s.termOpen);
  const busy = useStore((s) => s.busy);

  const pendingCount = Object.keys(pending).length;
  const ctxPct = Math.min(100, Math.round((usage.context / Math.max(1, limit)) * 100));

  async function pickFolder() {
    try {
      const dir = await openDialog({ directory: true, multiple: false, title: "Open workspace" });
      if (typeof dir === "string") await openWorkspace(dir);
    } catch (e) {
      notify(`Could not open folder: ${String(e)}`);
    }
  }

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-zinc-800 bg-zinc-900 px-3">
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-500/20 text-sky-300">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M5 4l8 8-8 8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M15 19h5" strokeLinecap="round" />
          </svg>
        </span>
        <span className="font-semibold tracking-tight">Cuesor</span>
      </div>

      <button
        onClick={pickFolder}
        className="rounded-md border border-zinc-700 px-2.5 py-1 text-xs hover:bg-zinc-800"
        title="Open a workspace folder"
      >
        Open folder
      </button>
      <span className="mono max-w-[260px] truncate text-xs text-zinc-500" title={root ?? ""}>
        {root ?? "No workspace"}
      </span>

      <div className="mx-auto flex items-center gap-2">
        <div className="flex rounded-md border border-zinc-700 p-0.5 text-xs">
          {(["fast", "agent"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              disabled={busy}
              className={`rounded px-2.5 py-1 capitalize ${
                mode === m ? "bg-sky-500/20 text-sky-200" : "text-zinc-400 hover:text-zinc-200"
              }`}
              title={m === "fast" ? "Fast Inline: single-file streaming edits (Ctrl+Alt+M)" : "Autonomous agent (Ctrl+Alt+M)"}
            >
              {m === "fast" ? "Fast Inline" : "Agent"}
            </button>
          ))}
        </div>
        <button
          onClick={() => (mode === "agent" ? togglePlanMode() : notify("Plan Mode applies to the agent. Switch to Agent mode."))}
          className={`rounded-md border px-2.5 py-1 text-xs ${
            planMode && mode === "agent"
              ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
              : "border-zinc-700 text-zinc-400 hover:text-zinc-200"
          }`}
          title="Read-only Plan Mode (Shift+Tab outside the editor)"
        >
          Plan Mode {planMode && mode === "agent" ? "on" : "off"}
        </button>
      </div>

      {pendingCount > 0 && (
        <button
          onClick={() => setState({ reviewPath: reviewPath ?? Object.keys(pending)[0] })}
          className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-xs text-emerald-300 hover:bg-emerald-500/25"
        >
          Review {pendingCount} file{pendingCount > 1 ? "s" : ""}
        </button>
      )}

      <div className="flex items-center gap-2 text-[11px] text-zinc-500" title="Context window usage (estimated) and tokens reported by the provider">
        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-zinc-800">
          <div
            className={`h-full ${ctxPct > 75 ? "bg-amber-400" : "bg-sky-400"}`}
            style={{ width: `${ctxPct}%` }}
          />
        </div>
        <span className="mono">
          ctx {Math.round(usage.context / 1000)}k/{Math.round(limit / 1000)}k · in {usage.input} · out {usage.output}
        </span>
      </div>

      <button
        onClick={() => setState({ termOpen: !termOpen })}
        className="rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-200"
      >
        Terminal {termOpen ? "▾" : "▸"}
      </button>
      <button
        onClick={() => setState({ settingsOpen: true })}
        className="rounded-md border border-zinc-700 px-2.5 py-1 text-xs hover:bg-zinc-800"
      >
        Settings
      </button>
    </header>
  );
}
