import { useEffect, useState } from "react";
import { api } from "../lib/tauri";
import type { DirEntry } from "../types";
import { useStore } from "../store";
import { norm, openFile, notify } from "../actions";

function TreeNode({ entry, depth }: { entry: DirEntry; depth: number }) {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<DirEntry[] | null>(null);
  const path = norm(entry.path);
  const active = useStore((s) => s.activePath === path);
  const hasPending = useStore((s) => !!s.pending[path]);

  async function activate() {
    if (entry.is_dir) {
      if (!expanded && children === null) {
        try {
          setChildren(await api.listDir(entry.path));
        } catch (e) {
          notify(String(e));
          return;
        }
      }
      setExpanded(!expanded);
    } else {
      try {
        await openFile(path);
      } catch (e) {
        notify(String(e));
      }
    }
  }

  return (
    <div>
      <button
        onClick={activate}
        className={`flex w-full items-center gap-1.5 truncate py-0.5 pr-2 text-left text-[13px] hover:bg-zinc-800/70 ${
          active ? "bg-sky-500/15 text-sky-200" : "text-zinc-300"
        }`}
        style={{ paddingLeft: 8 + depth * 12 }}
        title={path}
      >
        <span className="w-3 shrink-0 text-center text-[10px] text-zinc-500">
          {entry.is_dir ? (expanded ? "▾" : "▸") : ""}
        </span>
        <span className={`truncate ${entry.is_dir ? "font-medium" : ""}`}>{entry.name}</span>
        {hasPending && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" title="Pending review" />}
      </button>
      {expanded &&
        children?.map((c) => <TreeNode key={c.path} entry={c} depth={depth + 1} />)}
    </div>
  );
}

export function FileTree() {
  const root = useStore((s) => s.root);
  const [entries, setEntries] = useState<DirEntry[]>([]);

  useEffect(() => {
    if (!root) return;
    api
      .listDir(root)
      .then(setEntries)
      .catch((e) => notify(String(e)));
  }, [root]);

  return (
    <div>
      <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Explorer</div>
      {entries.map((e) => (
        <TreeNode key={e.path} entry={e} depth={0} />
      ))}
    </div>
  );
}
