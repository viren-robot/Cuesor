// Pre/post tool lifecycle hooks, loaded from <workspace>/.agent/hooks.json.
//
// {
//   "preToolUse":  [{ "tool": "write_file", "paths": [".env", ".env.*"], "action": "block", "message": "..." }],
//   "postToolUse": [{ "tool": "write_file", "paths": ["**/*.{ts,tsx}"], "run": "npx prettier --write {file}" }]
// }
import type { HooksConfig, PostHook, PreHook } from "../types";

export const EMPTY_HOOKS: HooksConfig = { preToolUse: [], postToolUse: [] };

/** Convert a glob (`**`, `*`, `?`, `{a,b}`) to a RegExp matched against workspace-relative POSIX paths. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        // "**/" matches zero or more directories; a trailing "**" matches anything.
        if (glob[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if (c === "{") {
      const end = glob.indexOf("}", i);
      if (end > i) {
        const alts = glob
          .slice(i + 1, end)
          .split(",")
          .map((a) => a.replace(/[.+^$()|[\]\\]/g, "\\$&"));
        re += `(?:${alts.join("|")})`;
        i = end;
      } else {
        re += "\\{";
      }
    } else {
      re += c.replace(/[.+^$()|[\]\\}]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

export function pathMatches(patterns: string[] | undefined, relPath: string): boolean {
  if (!patterns || patterns.length === 0) return true;
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  return patterns.some((p) => globToRegExp(p.replace(/\\/g, "/")).test(normalized));
}

export function parseHooks(raw: string): HooksConfig {
  const data = JSON.parse(raw) as Partial<HooksConfig>;
  return {
    preToolUse: Array.isArray(data.preToolUse) ? (data.preToolUse as PreHook[]) : [],
    postToolUse: Array.isArray(data.postToolUse) ? (data.postToolUse as PostHook[]) : [],
  };
}

/** Returns a block message if a pre-hook forbids this tool call, otherwise null. */
export function blockedBy(hooks: HooksConfig, tool: string, relPath: string): string | null {
  for (const h of hooks.preToolUse) {
    if (h.tool === tool && h.action === "block" && pathMatches(h.paths, relPath)) {
      return h.message ?? `blocked by pre-tool hook for ${relPath}`;
    }
  }
  return null;
}

export function postCommands(hooks: HooksConfig, tool: string, relPath: string): string[] {
  return hooks.postToolUse
    .filter((h) => h.tool === tool && pathMatches(h.paths, relPath))
    .map((h) => h.run.split("{file}").join(relPath));
}
