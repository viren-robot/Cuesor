// User-intent entry points: send a message, approve a plan, and so on.
import * as A from "./actions";
import { repairHistory, runAgentTurn, runFast } from "./agent/runner";
import { getState, setState } from "./store";

let inFlight: AbortController | null = null;

export async function sendMessage(raw: string): Promise<void> {
  const text = raw.trim();
  const st = getState();
  if (!text) return;
  if (st.busy) {
    A.notify("The agent is busy. Stop it or wait for it to finish.");
    return;
  }
  if (!st.root) {
    A.notify("Open a workspace folder first.");
    return;
  }

  const controller = new AbortController();
  inFlight = controller;
  setState({ busy: true, abort: controller });
  try {
    if (st.mode === "fast") {
      await runFast(text, controller.signal);
    } else {
      // Checkpoint before any autonomous turn that may queue edits. Plan Mode is read-only, so skip it.
      if (!st.planMode) {
        try {
          await A.createCheckpoint(text.slice(0, 60));
        } catch (e) {
          A.addItem({ kind: "info", text: `Checkpoint unavailable (${String(e)}). Continuing without one.` });
        }
      }
      A.addItem({ kind: "user", text });
      await runAgentTurn(text, st.planMode, controller.signal);
    }
  } catch (e) {
    if (controller.signal.aborted) {
      A.addItem({ kind: "info", text: "Stopped." });
    } else {
      A.addItem({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  } finally {
    repairHistory();
    inFlight = null;
    setState({ busy: false, abort: null });
    A.refreshContext();
  }
}

/** Approve a Plan Mode plan: switch to autonomous execution and run it. */
export async function approvePlan(itemId: string): Promise<void> {
  const item = getState().timeline.find((i) => i.id === itemId);
  if (!item || item.kind !== "plan" || item.approved) return;
  A.patchItem(itemId, { approved: true });
  setState({ planMode: false, mode: "agent" });
  await sendMessage(
    "The plan is approved. Execute it now, step by step. After each step run the relevant verification and fix failures, looping until it passes. Then summarize what changed.",
  );
}

export function stop(): void {
  A.stopAgent();
  inFlight?.abort();
}

export function isBusy(): boolean {
  return inFlight !== null;
}
