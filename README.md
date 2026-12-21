# Cuesor

A standalone desktop AI coding agent. It combines Cursor-style **hunk-by-hunk diff review** and **multi-model routing** with Claude Code-style **autonomous terminal execution**, **Plan Mode** and **MCP** support.

- **Stack:** Tauri v2 (Rust backend) + React, TypeScript and Tailwind CSS v4 frontend
- **Editor and diff:** Monaco (`@monaco-editor/react`), inline and side-by-side
- **Terminal:** xterm.js on a real PTY (`portable-pty`, ConPTY on Windows)
- **Output:** a Windows NSIS installer (`.exe`), a portable `.exe`, and a static download page in `website/`

## Features

| Area | What it does |
| --- | --- |
| Modes | **Fast Inline** streams a single-file (or selection-only) edit into the review. **Agent** runs an autonomous loop. Toggle with `Ctrl+Alt+M`. |
| Plan Mode | `Shift+Tab` (outside the editor) turns on a read-only mode. The agent explores, writes a Markdown plan, and waits for **Approve & execute**. |
| Diff review | Every agent or Fast write is queued. Accept or reject each hunk, then **Save to disk**. Undecided hunks are rejected. |
| Checkpoints | A shadow git snapshot is taken before each autonomous turn. **Restore checkpoint** rolls back files and the conversation together. Your repo's `.git` is never touched. |
| Model routing | Two profiles: a *Fast* model (e.g. Ollama) and a *Heavy* model (e.g. Anthropic). Each is OpenAI-compatible (`base_url`, `api_key`, `model`) or native Anthropic. |
| Tools | `read_file`, `write_file` (goes through review), `search_code` (ripgrep), `run_shell` (permission tiers), `spawn_subagent` (isolated context, read-only). |
| Safety tiers | Read-only commands (`ls`, `cat`, `rg`, `git status`, …) run automatically. Anything else asks, with *Allow once*, *Always allow this session*, or *Deny*. Plan Mode refuses non-read-only commands. |
| AGENT.md | Cascades `~/.cuesor/AGENT.md` → repo root `AGENT.md` → each directory down to the active file. More specific files take precedence. |
| Hooks | `.agent/hooks.json`: pre-tool `block` rules and post-tool shell commands such as a formatter. |
| MCP | Stdio MCP servers, configured in Settings. Their tools appear as `mcp__<server>__<tool>`. |
| Compaction | Tracks token usage. Past 75% of the context limit, older tool outputs are reduced to head and tail excerpts. |

### `.agent/hooks.json`

```json
{
  "preToolUse": [
    { "tool": "write_file", "paths": [".env", ".env.*", "**/*.pem"], "action": "block", "message": "Secrets are off-limits" }
  ],
  "postToolUse": [
    { "tool": "write_file", "paths": ["**/*.{ts,tsx,js,jsx,json,css}"], "run": "npx prettier --write {file}" }
  ]
}
```

Pre-tool hooks always apply. Post-tool hooks run shell commands, so Cuesor asks once per session before enabling them. Post-tool hooks run after an accepted write lands on disk.

## Development

Prerequisites:

- Node.js 20 or later and npm
- Rust (stable, `rustup`) with the `x86_64-pc-windows-msvc` target for Windows builds
- Windows: Visual Studio Build Tools with the "Desktop development with C++" workload
- WebView2 runtime (preinstalled on Windows 11)
- `ripgrep` (`rg`) on `PATH` for `search_code`, and `git` for checkpoints

```bash
npm install
npm run tauri:dev       # runs Vite on :1420 and the Tauri shell
```

## Build the Windows `.exe`

From the repository root, on Windows:

```bash
npm install
npm run tauri build
```

`npm run tauri build` runs `npm run build` (type-check and Vite bundle) and then compiles the Rust backend in release mode. Outputs:

| Artifact | Path |
| --- | --- |
| NSIS installer (per-user) | `src-tauri\target\release\bundle\nsis\Cuesor_0.1.0_x64-setup.exe` |
| Portable executable (no install, needs WebView2) | `src-tauri\target\release\cuesor.exe` |

`tauri.conf.json` sets `bundle.targets` to `["nsis"]`. Tauri v2 has no built-in "portable" bundle target, so the portable build is the raw release binary. Rename it to `Cuesor-portable.exe` when you publish it.

Typical binary sizes are 10–20 MB, depending on the version and compression.

### Verify without a Windows machine

```bash
npm run build                     # TypeScript + Vite production bundle
cd src-tauri && cargo check       # Rust backend type/borrow check
```

## Deploy the download page (`/website`)

`website/index.html` is a single file that uses the Tailwind CDN. Its download buttons point at:

```
website/downloads/Cuesor_0.1.0_x64-setup.exe
website/downloads/Cuesor-portable.exe
```

Copy the artifacts into place, then publish the `website/` folder:

```powershell
New-Item -ItemType Directory -Force website\downloads | Out-Null
Copy-Item src-tauri\target\release\bundle\nsis\Cuesor_0.1.0_x64-setup.exe website\downloads\
Copy-Item src-tauri\target\release\cuesor.exe website\downloads\Cuesor-portable.exe
```

Any static host works. For example:

- **GitHub Pages:** push `website/` to a `gh-pages` branch, or set Pages to serve from `/website`.
- **Netlify or Cloudflare Pages:** set the publish directory to `website`.
- **Any web server:** upload the `website/` folder as-is.

For large binaries, attach the installer to a GitHub Release and change the two `href`s in the `RELEASE` object at the top of `website/index.html` to the release asset URLs.

## Configuration

Open **Settings** in the app:

- **Fast Inline model:** for example `openai` with `http://localhost:11434/v1`, key `ollama`, model `qwen2.5-coder:7b`.
- **Heavy reasoning model:** for example `anthropic` with `https://api.anthropic.com`, your key, and a model name.
- **MCP servers:** a name, a command (such as `npx`), and space-separated arguments.

Settings, including API keys, are kept in the app's local storage on this machine. Use keys with the least privilege you can.

## Keyboard

| Shortcut | Action |
| --- | --- |
| `Shift+Tab` | Plan Mode on/off (outside the editor and terminal) |
| `Ctrl+Alt+M` | Fast Inline ⇄ Agent |
| `Ctrl+S` | Save the active file |
| `Enter` / `Shift+Enter` | Send / newline in chat |
| `Esc` | Stop the running agent |

## Project layout

```
src/                     React frontend
  actions.ts             workspace, review queue, checkpoints, permissions (side effects)
  controller.ts          user intents: send message, approve plan, stop
  store.ts               Zustand state
  agent/runner.ts        agent loop, Plan Mode, Fast Inline streaming
  agent/tools.ts         tool specs and execution, sub-agent
  lib/llm.ts             OpenAI-compatible and Anthropic streaming adapters
  lib/diff.ts            hunk computation and reconstruction
  lib/hooks.ts           .agent/hooks.json
  lib/context.ts         AGENT.md cascade, token estimate, compaction
  lib/shellPolicy.ts     read-only vs. prompt tiers
  lib/mcp.ts             MCP tool exposure and routing
  components/            UI
src-tauri/src/           Rust backend
  fs_cmds.rs             filesystem and ripgrep
  shell.rs               captured shell execution with timeout
  pty.rs                 PTY sessions streamed to xterm.js
  git.rs                 shadow-repo checkpoints
  mcp.rs                 stdio JSON-RPC MCP client
website/index.html       static download page
```

## Limitations

- The MCP client supports stdio servers and the core `tools/*` methods. Resources, prompts and sampling are not implemented. MCP arguments are split on whitespace, with no quoting.
- The "always allow" choice is per executable for the session, so `npm` covers every `npm` command. Destructive binaries such as `rm`, `del`, `curl` and `powershell` never get that option.
- Auto-formatting and other hooks run through the shell. Only enable hook files you trust.
- Checkpoints record the whole workspace (respecting `.gitignore`). Very large repositories take longer per turn.
- The binary is unsigned by default. Add a code-signing certificate for SmartScreen reputation.
