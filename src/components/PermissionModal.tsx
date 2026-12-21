import { useStore } from "../store";
import { firstBinary } from "../lib/shellPolicy";

export function PermissionModal() {
  const req = useStore((s) => s.permission);
  if (!req) return null;
  const bin = firstBinary(req.command);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="w-full max-w-xl rounded-xl border border-amber-500/40 bg-zinc-900 p-5 shadow-2xl">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-amber-300">Permission required</div>
        <h2 className="mb-3 text-base font-semibold">The agent wants to run a command that can change state</h2>
        <pre className="mono mb-4 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-200">
          {req.command}
        </pre>
        <p className="mb-4 text-xs text-zinc-500">
          It runs in the workspace folder with your user's permissions. Read-only commands such as ls, cat, rg and
          git status do not ask.
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={() => req.resolve("deny")}
            className="rounded px-3 py-1.5 text-sm text-zinc-400 hover:text-rose-300"
          >
            Deny
          </button>
          {req.alwaysAllowable && (
            <button
              onClick={() => req.resolve("always")}
              className="rounded border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800"
              title={`Allows any "${bin}" command for the rest of this session`}
            >
              Always allow “{bin}” this session
            </button>
          )}
          <button
            onClick={() => req.resolve("once")}
            className="rounded bg-amber-500 px-3 py-1.5 text-sm font-medium text-zinc-950 hover:bg-amber-400"
          >
            Allow once
          </button>
        </div>
      </div>
    </div>
  );
}
