// Frontend side of the MCP client: starts configured servers via Rust, exposes
// their tools to the agent as `mcp__<server>__<tool>`, and routes calls back.
import { api } from "./tauri";
import type { McpServerConfig, ToolSpec } from "../types";

interface Route {
  server: string;
  tool: string;
}

const routes = new Map<string, Route>();
let running = new Set<string>();

const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_{2,}/g, "_");

export async function startMcpServers(
  servers: McpServerConfig[],
  cwd?: string,
): Promise<{ tools: ToolSpec[]; errors: string[] }> {
  for (const name of running) await api.mcpStop(name).catch(() => undefined);
  running = new Set();
  routes.clear();

  const tools: ToolSpec[] = [];
  const errors: string[] = [];
  for (const s of servers) {
    const name = safe(s.name) || safe(s.id);
    try {
      const args = s.args.trim() ? s.args.trim().split(/\s+/) : [];
      await api.mcpStart(name, s.command.trim(), args, cwd);
      running.add(name);
      const { tools: listed } = await api.mcpListTools(name);
      for (const t of listed ?? []) {
        const exposed = `mcp__${name}__${safe(t.name)}`;
        routes.set(exposed, { server: name, tool: t.name });
        tools.push({
          name: exposed,
          description: `[MCP: ${s.name}] ${t.description ?? t.name}`,
          parameters: t.inputSchema ?? { type: "object", properties: {} },
        });
      }
    } catch (e) {
      errors.push(`${s.name}: ${String(e)}`);
    }
  }
  return { tools, errors };
}

export function hasMcpTool(name: string): boolean {
  return routes.has(name);
}

export async function callMcp(name: string, args: Record<string, unknown>): Promise<string> {
  const route = routes.get(name);
  if (!route) throw new Error(`Unknown MCP tool ${name}`);
  const res = await api.mcpCallTool(route.server, route.tool, args);
  const text = (res.content ?? [])
    .map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type} content omitted]`))
    .join("\n");
  if (res.isError) throw new Error(text || "MCP tool reported an error");
  return text || "(no output)";
}
