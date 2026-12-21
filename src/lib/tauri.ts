// Typed wrappers around the Rust commands in src-tauri/src.
import { invoke } from "@tauri-apps/api/core";
import type { DirEntry, ShellResult } from "../types";

export const api = {
  listDir: (path: string) => invoke<DirEntry[]>("fs_list_dir", { path }),
  readFile: (path: string) => invoke<string>("fs_read_file", { path }),
  readOptional: (path: string) => invoke<string | null>("fs_read_optional", { path }),
  writeFile: (path: string, content: string) => invoke<void>("fs_write_file", { path, content }),
  exists: (path: string) => invoke<boolean>("fs_exists", { path }),
  searchCode: (root: string, pattern: string, glob?: string) =>
    invoke<string>("search_code", { root, pattern, glob: glob ?? null }),
  homeDir: () => invoke<string>("home_dir"),

  runShell: (cwd: string, command: string, timeoutSecs?: number) =>
    invoke<ShellResult>("run_shell", { cwd, command, timeoutSecs: timeoutSecs ?? null }),

  ptySpawn: (cwd: string | null, cols: number, rows: number) =>
    invoke<number>("pty_spawn", { cwd, cols, rows }),
  ptyWrite: (id: number, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: number, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  ptyKill: (id: number) => invoke<void>("pty_kill", { id }),

  checkpointCreate: (root: string, label: string) =>
    invoke<string>("checkpoint_create", { root, label }),
  checkpointRestore: (root: string, sha: string) =>
    invoke<void>("checkpoint_restore", { root, sha }),

  mcpStart: (name: string, command: string, args: string[], cwd?: string) =>
    invoke<unknown>("mcp_start", { name, command, args, env: null, cwd: cwd ?? null }),
  mcpListTools: (name: string) => invoke<{ tools: McpTool[] }>("mcp_list_tools", { name }),
  mcpCallTool: (name: string, tool: string, args: Record<string, unknown>) =>
    invoke<McpCallResult>("mcp_call_tool", { name, tool, arguments: args }),
  mcpStop: (name: string) => invoke<void>("mcp_stop", { name }),
};

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpCallResult {
  content?: { type: string; text?: string }[];
  isError?: boolean;
}
