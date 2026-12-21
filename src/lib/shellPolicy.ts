// Permission tiers for agent shell commands.
// Tier 1 (auto-allow): read-only inspection commands.
// Tier 2 (prompt): anything else. Plan Mode refuses tier 2 outright.

const READ_ONLY_BINARIES = new Set([
  "ls", "dir", "cat", "type", "head", "tail", "pwd", "echo", "rg", "grep",
  "findstr", "wc", "which", "where", "file", "stat", "tree", "basename", "dirname",
]);

const READ_ONLY_GIT = new Set(["status", "diff", "log", "show", "rev-parse", "ls-files", "blame", "grep"]);

const VERSION_ONLY = new Set(["node", "npm", "npx", "cargo", "rustc", "tsc", "python", "python3", "git"]);

// Commands that must never receive a session-wide "always allow".
export const NEVER_ALWAYS_ALLOW = new Set([
  "rm", "del", "rmdir", "format", "sudo", "mkfs", "dd", "shutdown", "reg",
  "powershell", "pwsh", "curl", "wget", "chmod", "chown", "kill", "taskkill", "mv", "move",
]);

export function firstBinary(command: string): string {
  const token = command.trim().split(/\s+/)[0] ?? "";
  return token.toLowerCase().replace(/\.exe$/, "");
}

export function isReadOnlyCommand(command: string): boolean {
  // Redirects, backticks and command substitution can write or execute.
  if (/[<>`]|\$\(/.test(command)) return false;
  const segments = command
    .split(/&&|\|\||[;|&]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return false;

  return segments.every((seg) => {
    const [rawName, sub, ...rest] = seg.split(/\s+/);
    const name = rawName.toLowerCase().replace(/\.exe$/, "");
    if (READ_ONLY_BINARIES.has(name)) return true;
    if (name === "find") return !/-(exec|execdir|delete|fprint|fls|ok)\b/.test(seg);
    if (name === "git") {
      if (!READ_ONLY_GIT.has(sub ?? "")) return sub === "branch" && rest.length === 0;
      return true;
    }
    if (VERSION_ONLY.has(name)) return sub === "--version" || sub === "-v" || sub === "version";
    return false;
  });
}
