// Shared types for the Cuesor frontend.

export type Provider = "openai" | "anthropic";

/** One model endpoint. OpenAI-compatible (Ollama, OpenRouter, vLLM, gateways) or native Anthropic. */
export interface ModelProfile {
  provider: Provider;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  /** Space-separated arguments. */
  args: string;
  enabled: boolean;
}

export interface Settings {
  /** Low-latency model used by Fast Inline mode and sub-agents. */
  fast: ModelProfile;
  /** Heavy reasoning model used by Plan Mode and the autonomous agent. */
  heavy: ModelProfile;
  /** Context window of the heavy model, in tokens. Compaction triggers at 75% of this. */
  contextLimit: number;
  maxAgentSteps: number;
  mcpServers: McpServerConfig[];
}

export type AgentMode = "fast" | "agent";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/** Provider-neutral conversation message. Adapters convert to each wire format. */
export type LlmMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the arguments object. */
  parameters: Record<string, unknown>;
}

export interface LlmUsage {
  input: number;
  output: number;
}

export interface LlmResult {
  text: string;
  toolCalls: ToolCall[];
  usage: LlmUsage;
}

export interface ShellResult {
  exit_code: number | null;
  stdout: string;
  stderr: string;
  timed_out: boolean;
}

export interface DirEntry {
  name: string;
  path: string;
  is_dir: boolean;
}

export type Decision = "pending" | "accepted" | "rejected";

/** A contiguous change: lines [oldStart, oldStart + oldLines.length) become newLines. */
export interface Hunk {
  id: number;
  oldStart: number;
  oldLines: string[];
  newLines: string[];
}

export type TimelineBody =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; streaming?: boolean }
  | { kind: "tool"; name: string; summary: string; output?: string; ok?: boolean }
  | { kind: "checkpoint"; sha: string; label: string; historyLength: number; time: string; restored?: boolean }
  | { kind: "plan"; text: string; approved?: boolean }
  | { kind: "info"; text: string }
  | { kind: "error"; text: string };

export type TimelineItem = TimelineBody & { id: string };

export interface PreHook {
  tool: string;
  paths?: string[];
  action: "block";
  message?: string;
}

export interface PostHook {
  tool: string;
  paths?: string[];
  /** Shell command; `{file}` is replaced with the workspace-relative path. */
  run: string;
}

export interface HooksConfig {
  preToolUse: PreHook[];
  postToolUse: PostHook[];
}
