// Instruction loading (hierarchical AGENT.md), token estimation and compaction.
import { api } from "./tauri";
import type { LlmMessage } from "../types";

export const INSTRUCTION_FILE = "AGENT.md";

function dirname(p: string): string {
  const norm = p.replace(/\\/g, "/");
  const i = norm.lastIndexOf("/");
  return i > 0 ? norm.slice(0, i) : norm;
}

function relativeDirs(root: string, from: string): string[] {
  const r = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const start = dirname(from).replace(/\\/g, "/");
  if (!start.toLowerCase().startsWith(r.toLowerCase())) return [];
  const rel = start.slice(r.length).replace(/^\/+/, "");
  if (!rel) return [];
  const parts = rel.split("/");
  const dirs: string[] = [];
  let acc = r;
  for (const part of parts) {
    acc = `${acc}/${part}`;
    dirs.push(acc);
  }
  return dirs;
}

/**
 * Cascade: global (~/.cuesor/AGENT.md) -> repo root -> each directory down to the
 * active file. More specific files are appended last so they take precedence.
 */
export async function loadInstructions(root: string, activeFile: string | null): Promise<string> {
  const sections: string[] = [];
  const home = await api.homeDir().catch(() => null);
  const candidates: { label: string; path: string }[] = [];
  if (home) candidates.push({ label: "global", path: `${home}/.cuesor/${INSTRUCTION_FILE}` });
  candidates.push({ label: "repo root", path: `${root}/${INSTRUCTION_FILE}` });
  const dirs = activeFile ? relativeDirs(root, activeFile) : [];
  for (const d of dirs) candidates.push({ label: `directory ${d}`, path: `${d}/${INSTRUCTION_FILE}` });

  for (const c of candidates) {
    const text = await api.readOptional(c.path).catch(() => null);
    if (text && text.trim()) {
      sections.push(`### ${INSTRUCTION_FILE} (${c.label}: ${c.path})\n${text.trim()}`);
    }
  }
  return sections.join("\n\n");
}

/** Rough token estimate (about 4 characters per token). */
export function estimateTokens(history: LlmMessage[]): number {
  let chars = 0;
  for (const m of history) {
    if (m.role === "assistant" && m.toolCalls) {
      chars += JSON.stringify(m.toolCalls).length;
    }
    chars += "content" in m ? m.content.length : 0;
  }
  return Math.ceil(chars / 4);
}

const KEEP_RECENT = 8;
const MIN_COMPACT_CHARS = 1200;

/**
 * When the history nears the context limit, replace the bodies of older tool
 * outputs with head + tail excerpts. Returns how many outputs were compacted.
 */
export function compactHistory(history: LlmMessage[], contextLimit: number): number {
  if (estimateTokens(history) < contextLimit * 0.75) return 0;
  let compacted = 0;
  const cutoff = Math.max(0, history.length - KEEP_RECENT);
  for (let i = 0; i < cutoff; i++) {
    const m = history[i];
    if (m.role !== "tool" || m.content.length < MIN_COMPACT_CHARS) continue;
    const head = m.content.slice(0, 400);
    const tail = m.content.slice(-200);
    const elided = m.content.length - 600;
    history[i] = {
      ...m,
      content: `${head}\n…[compacted by Cuesor: ${elided} characters of ${m.name} output elided]…\n${tail}`,
    };
    compacted++;
  }
  return compacted;
}
