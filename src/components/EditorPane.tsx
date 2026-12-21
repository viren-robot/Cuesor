import Editor, { type OnMount } from "@monaco-editor/react";
import { useStore, getState, setState } from "../store";
import { closeFile, notify, saveFile, updateBuffer } from "../actions";

export function languageFor(path: string): string {
  const ext = (/\.([a-zA-Z0-9]+)$/.exec(path)?.[1] ?? "").toLowerCase();
  const map: Record<string, string> = {
    ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", json: "json",
    rs: "rust", md: "markdown", css: "css", html: "html", toml: "ini", yml: "yaml", yaml: "yaml",
    py: "python", go: "go", sh: "shell", ps1: "powershell", sql: "sql", java: "java", c: "c", cpp: "cpp", h: "cpp",
  };
  return map[ext] ?? "plaintext";
}

export function EditorPane() {
  const root = useStore((s) => s.root);
  const open = useStore((s) => s.open);
  const activePath = useStore((s) => s.activePath);
  const file = open.find((f) => f.path === activePath);

  if (!root) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-zinc-400">
        <div className="text-lg font-semibold text-zinc-200">Open a workspace to start</div>
        <p className="max-w-sm text-sm">
          Pick a project folder. Cuesor reads its AGENT.md files, runs commands in its terminal, and queues every agent
          edit for diff review.
        </p>
      </div>
    );
  }

  const onMount: OnMount = (editor, monaco) => {
    // Track the selection so Fast Inline mode can rewrite only the highlighted code.
    editor.onDidChangeCursorSelection(() => {
      const model = editor.getModel();
      const sel = editor.getSelection();
      const path = getState().activePath;
      if (!model || !sel || sel.isEmpty() || !path) {
        setState({ selection: null });
        return;
      }
      setState({
        selection: {
          path,
          text: model.getValueInRange(sel),
          startOffset: model.getOffsetAt({ lineNumber: sel.startLineNumber, column: sel.startColumn }),
          endOffset: model.getOffsetAt({ lineNumber: sel.endLineNumber, column: sel.endColumn }),
        },
      });
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      const path = getState().activePath;
      if (path) saveFile(path).catch((e) => notify(String(e)));
    });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-zinc-800 bg-zinc-900">
        {open.map((f) => {
          const name = f.path.split("/").pop() ?? f.path;
          const active = f.path === activePath;
          return (
            <div
              key={f.path}
              className={`group flex cursor-pointer items-center gap-2 border-r border-zinc-800 px-3 text-xs ${
                active ? "bg-zinc-950 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
              }`}
              onClick={() => setState({ activePath: f.path })}
              title={f.path}
            >
              <span className="truncate max-w-[180px]">{name}</span>
              {f.dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" title="Unsaved" />}
              <button
                className="rounded px-1 text-zinc-500 opacity-0 hover:text-zinc-200 group-hover:opacity-100"
                onClick={(e) => {
                  e.stopPropagation();
                  closeFile(f.path);
                }}
                aria-label={`Close ${name}`}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>

      <div className="min-h-0 flex-1">
        {file ? (
          <Editor
            key={file.path}
            path={file.path}
            language={languageFor(file.path)}
            value={file.content}
            theme="vs-dark"
            onChange={(v) => updateBuffer(file.path, v ?? "")}
            onMount={onMount}
            options={{
              minimap: { enabled: false },
              fontSize: 13,
              fontFamily: "JetBrains Mono, Consolas, monospace",
              automaticLayout: true,
              scrollBeyondLastLine: false,
              tabSize: 2,
              smoothScrolling: true,
            }}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-zinc-500">
            Select a file in the explorer. Select code and press Ctrl+Alt+M for Fast Inline edits.
          </div>
        )}
      </div>
    </div>
  );
}
