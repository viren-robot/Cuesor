import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { api } from "../lib/tauri";
import { useStore } from "../store";

interface PtyPayload {
  id: number;
  data: string;
}

/**
 * Real PTY terminal. The user types here; the agent's commands are echoed here too
 * (via the `cuesor:terminal` event), so both share one visible log.
 */
export function TerminalPanel() {
  const root = useStore((s) => s.root);
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const term = new Terminal({
      fontFamily: "JetBrains Mono, Consolas, monospace",
      fontSize: 12,
      cursorBlink: true,
      convertEol: true,
      theme: { background: "#09090b", foreground: "#e4e4e7", cursor: "#38bdf8" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);

    let disposed = false;
    let ptyId: number | null = null;
    const early: PtyPayload[] = [];
    const unlisteners: (() => void)[] = [];

    const onAgentLog = (e: Event) => term.write((e as CustomEvent<string>).detail);
    window.addEventListener("cuesor:terminal", onAgentLog);

    const safeFit = () => {
      try {
        fit.fit();
      } catch {
        // Host may be hidden (zero size) during layout changes.
      }
    };

    const init = async () => {
      const unPty = await listen<PtyPayload>("pty-data", (ev) => {
        if (ptyId === null) early.push(ev.payload);
        else if (ev.payload.id === ptyId) term.write(ev.payload.data);
      });
      const unExit = await listen<{ id: number }>("pty-exit", (ev) => {
        if (ev.payload.id === ptyId) term.write("\r\n\x1b[90m[shell exited]\x1b[0m\r\n");
      });
      unlisteners.push(unPty, unExit);
      if (disposed) return;

      safeFit();
      try {
        const id = await api.ptySpawn(root, term.cols, term.rows);
        if (disposed) {
          await api.ptyKill(id).catch(() => undefined);
          return;
        }
        ptyId = id;
        for (const p of early) if (p.id === id) term.write(p.data);
        early.length = 0;
      } catch (e) {
        term.write(`\x1b[31mCould not start a shell: ${String(e)}\x1b[0m\r\n`);
      }
    };
    init();

    const dataSub = term.onData((d) => {
      if (ptyId !== null) api.ptyWrite(ptyId, d).catch(() => undefined);
    });

    const ro = new ResizeObserver(() => {
      safeFit();
      if (ptyId !== null) api.ptyResize(ptyId, term.cols, term.rows).catch(() => undefined);
    });
    ro.observe(host);

    return () => {
      disposed = true;
      ro.disconnect();
      dataSub.dispose();
      window.removeEventListener("cuesor:terminal", onAgentLog);
      unlisteners.forEach((u) => u());
      if (ptyId !== null) api.ptyKill(ptyId).catch(() => undefined);
      term.dispose();
    };
  }, [root]);

  return (
    <div className="flex h-full flex-col bg-zinc-950">
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-zinc-800 px-3 text-[11px] text-zinc-500">
        <span className="font-semibold uppercase tracking-wider">Terminal</span>
        <span className="truncate">{root ?? "no workspace"}</span>
        <span className="ml-auto">agent commands are logged here</span>
      </div>
      <div ref={hostRef} className="min-h-0 flex-1 px-2 py-1" />
    </div>
  );
}
