// Hunk computation and reconstruction for the review queue.
import { diffArrays } from "diff";
import type { Decision, Hunk } from "../types";

interface Part {
  value: string[];
  added?: boolean;
  removed?: boolean;
}

function pushAll<T>(target: T[], items: T[]): void {
  // Avoid spreading large arrays into push(), which can exceed the argument limit.
  for (const item of items) target.push(item);
}

/** Split original -> proposed into independent hunks (consecutive changes are merged). */
export function computeHunks(original: string, proposed: string): Hunk[] {
  const parts = diffArrays(original.split("\n"), proposed.split("\n")) as Part[];
  const hunks: Hunk[] = [];
  let oldIdx = 0;
  let current: Hunk | null = null;

  for (const part of parts) {
    const values = part.value;
    if (part.added) {
      if (!current) {
        current = { id: hunks.length, oldStart: oldIdx, oldLines: [], newLines: [] };
        hunks.push(current);
      }
      pushAll(current.newLines, values);
    } else if (part.removed) {
      if (!current) {
        current = { id: hunks.length, oldStart: oldIdx, oldLines: [], newLines: [] };
        hunks.push(current);
      }
      pushAll(current.oldLines, values);
      oldIdx += values.length;
    } else {
      current = null;
      oldIdx += values.length;
    }
  }
  return hunks;
}

/** Rebuild file content: accepted hunks take their new lines, everything else keeps the original. */
export function applyDecisions(
  original: string,
  hunks: Hunk[],
  decisions: Record<number, Decision>,
): string {
  const base = original.split("\n");
  const out: string[] = [];
  let pos = 0;
  for (const h of hunks) {
    pushAll(out, base.slice(pos, h.oldStart));
    pushAll(out, decisions[h.id] === "accepted" ? h.newLines : h.oldLines);
    pos = h.oldStart + h.oldLines.length;
  }
  pushAll(out, base.slice(pos));
  return out.join("\n");
}

export function countDecisions(hunks: Hunk[], decisions: Record<number, Decision>) {
  let accepted = 0;
  let rejected = 0;
  for (const h of hunks) {
    if (decisions[h.id] === "accepted") accepted++;
    else if (decisions[h.id] === "rejected") rejected++;
  }
  return { accepted, rejected, pending: hunks.length - accepted - rejected };
}
