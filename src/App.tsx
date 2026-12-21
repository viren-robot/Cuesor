import { useEffect } from "react";
import { getState, setState, useStore } from "./store";
import { openWorkspace, saveFile, setMode, togglePlanMode, notify } from "./actions";
import { stop } from "./controller";
import { TopBar } from "./components/TopBar";
import { FileTree } from "./components/FileTree";
import { EditorPane } from "./components/EditorPane";
import { DiffReview } from "./components/DiffReview";
import { TerminalPanel } from "./components/TerminalPanel";
import { ChatPanel } from "./components/ChatPanel";
import { SettingsModal } from "./components/SettingsModal";
import { PermissionModal } from "./components/PermissionModal";

const LAST_ROOT_KEY = "cuesor.lastRoot";

export default function App() {
  const root = useStore((s) => s.root);
  const reviewPath = useStore((s) => s.reviewPath);
  const hasPending = useStore((s) => !!(s.reviewPath && s.pending[s.reviewPath]));
  const termOpen = useStore((s) => s.termOpen);
  const notice = useStore((s) => s.notice);

  // Restore the last workspace on launch.
  useEffect(() => {
    const last = localStorage.getItem(LAST_ROOT_KEY);
    if (last) openWorkspace(last).catch(() => localStorage.removeItem(LAST_ROOT_KEY));
  }, []);

  useEffect(() => {
    if (root) localStorage.setItem(LAST_ROOT_KEY, root);
  }, [root]);

  // Global shortcuts. Shift+Tab is left to Monaco when the editor has focus (it means outdent there).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditorOrTerminal = !!target?.closest?.(".monaco-editor, .xterm");
      const st = getState();

      if (e.key === "Tab" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !inEditorOrTerminal) {
        e.preventDefault();
        if (st.mode === "agent") togglePlanMode();
        else notify("Plan Mode applies to the agent. Switch to Agent mode (Ctrl+Alt+M).");
        return;
      }
      if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        setMode(st.mode === "fast" ? "agent" : "fast");
        return;
      }
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "s" && !inEditorOrTerminal && st.activePath) {
        e.preventDefault();
        saveFile(st.activePath).catch((err) => notify(String(err)));
        return;
      }
      if (e.key === "Escape" && st.busy) {
        stop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full flex-col bg-zinc-950 text-zinc-200">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        {root && (
          <aside className="w-60 shrink-0 overflow-auto border-r border-zinc-800 bg-zinc-950 py-2">
            <FileTree />
          </aside>
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            {reviewPath && hasPending ? <DiffReview /> : <EditorPane />}
          </div>
          {termOpen && (
            <div className="h-64 shrink-0 border-t border-zinc-800">
              <TerminalPanel />
            </div>
          )}
        </main>

        <aside className="flex w-[420px] shrink-0 flex-col border-l border-zinc-800 bg-zinc-900">
          <ChatPanel />
        </aside>
      </div>

      {notice && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm shadow-xl">
          {notice}
        </div>
      )}
      <SettingsModal />
      <PermissionModal />
      {/* Keep store reachable for debugging in devtools. */}
      {import.meta.env.DEV && <DevHook />}
    </div>
  );
}

function DevHook() {
  useEffect(() => {
    (window as unknown as { cuesor: unknown }).cuesor = { getState, setState };
  }, []);
  return null;
}
