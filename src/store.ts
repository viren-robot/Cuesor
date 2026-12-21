// Global UI/agent state (Zustand). Side-effecting flows live in ./actions.ts.
import { create } from "zustand";
import type { AgentMode, Decision, Hunk, HooksConfig, LlmMessage, Settings, TimelineItem, ToolSpec } from "./types";
import { loadSettings } from "./lib/settings";
import { EMPTY_HOOKS } from "./lib/hooks";

export interface OpenFile {
  path: string;
  content: string;
  dirty: boolean;
}

export interface PendingEdit {
  path: string;
  original: string;
  proposed: string;
  hunks: Hunk[];
  decisions: Record<number, Decision>;
  streaming: boolean;
  source: "agent" | "fast";
}

export interface EditorSelection {
  path: string;
  startOffset: number;
  endOffset: number;
  text: string;
}

export type PermissionChoice = "once" | "always" | "deny";

export interface PermissionRequest {
  command: string;
  alwaysAllowable: boolean;
  resolve: (choice: PermissionChoice) => void;
}

export interface AppState {
  settings: Settings;
  root: string | null;
  open: OpenFile[];
  activePath: string | null;
  selection: EditorSelection | null;
  pending: Record<string, PendingEdit>;
  reviewPath: string | null;
  sideBySide: boolean;
  timeline: TimelineItem[];
  history: LlmMessage[];
  mode: AgentMode;
  planMode: boolean;
  busy: boolean;
  abort: AbortController | null;
  usage: { input: number; output: number; context: number };
  permission: PermissionRequest | null;
  shellAllow: string[];
  mcpTools: ToolSpec[];
  hooks: HooksConfig;
  hooksTrusted: boolean;
  settingsOpen: boolean;
  termOpen: boolean;
  notice: string | null;
}

export const useStore = create<AppState>()(() => ({
  settings: loadSettings(),
  root: null,
  open: [],
  activePath: null,
  selection: null,
  pending: {},
  reviewPath: null,
  sideBySide: true,
  timeline: [],
  history: [],
  mode: "agent",
  planMode: false,
  busy: false,
  abort: null,
  usage: { input: 0, output: 0, context: 0 },
  permission: null,
  shellAllow: [],
  mcpTools: [],
  hooks: EMPTY_HOOKS,
  hooksTrusted: false,
  settingsOpen: false,
  termOpen: true,
  notice: null,
}));

export const getState = useStore.getState;
export const setState = useStore.setState;
