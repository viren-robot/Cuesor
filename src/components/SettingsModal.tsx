import { useState } from "react";
import { useStore, setState } from "../store";
import { applySettings, notify } from "../actions";
import type { ModelProfile, McpServerConfig, Settings } from "../types";

function ProfileFields({
  title,
  hint,
  value,
  onChange,
}: {
  title: string;
  hint: string;
  value: ModelProfile;
  onChange: (v: ModelProfile) => void;
}) {
  const input = "w-full rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm text-zinc-100 outline-none focus:border-sky-500";
  return (
    <fieldset className="space-y-2 rounded-lg border border-zinc-800 p-3">
      <legend className="px-1 text-sm font-semibold text-zinc-200">{title}</legend>
      <p className="text-xs text-zinc-500">{hint}</p>
      <label className="block text-xs text-zinc-400">
        Provider
        <select
          className={input}
          value={value.provider}
          onChange={(e) => {
            const provider = e.target.value as ModelProfile["provider"];
            onChange({
              ...value,
              provider,
              baseUrl: provider === "anthropic" ? "https://api.anthropic.com" : "http://localhost:11434/v1",
            });
          }}
        >
          <option value="openai">OpenAI-compatible (Ollama, OpenRouter, vLLM, gateways)</option>
          <option value="anthropic">Anthropic native (Messages API)</option>
        </select>
      </label>
      <label className="block text-xs text-zinc-400">
        Base URL
        <input className={input} value={value.baseUrl} onChange={(e) => onChange({ ...value, baseUrl: e.target.value })} />
      </label>
      <label className="block text-xs text-zinc-400">
        API key
        <input
          className={input}
          type="password"
          autoComplete="off"
          value={value.apiKey}
          onChange={(e) => onChange({ ...value, apiKey: e.target.value })}
        />
      </label>
      <label className="block text-xs text-zinc-400">
        Model name
        <input className={input} value={value.model} onChange={(e) => onChange({ ...value, model: e.target.value })} />
      </label>
    </fieldset>
  );
}

export function SettingsModal() {
  const open = useStore((s) => s.settingsOpen);
  const current = useStore((s) => s.settings);
  const [draft, setDraft] = useState<Settings>(current);
  const [seenOpen, setSeenOpen] = useState(false);

  // Reset the draft each time the modal opens.
  if (open && !seenOpen) {
    setSeenOpen(true);
    setDraft(structuredClone(current));
  }
  if (!open && seenOpen) setSeenOpen(false);
  if (!open) return null;

  const close = () => setState({ settingsOpen: false });

  const updateServer = (idx: number, patch: Partial<McpServerConfig>) =>
    setDraft((d) => ({
      ...d,
      mcpServers: d.mcpServers.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));

  const addServer = () =>
    setDraft((d) => ({
      ...d,
      mcpServers: [
        ...d.mcpServers,
        { id: `${Date.now()}`, name: `server${d.mcpServers.length + 1}`, command: "", args: "", enabled: true },
      ],
    }));

  const save = async () => {
    close();
    try {
      await applySettings(draft);
      notify("Settings saved");
    } catch (e) {
      notify(`Settings saved, but MCP failed: ${String(e)}`);
    }
  };

  const numInput = "w-full rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm text-zinc-100 outline-none focus:border-sky-500";

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6" onMouseDown={close}>
      <div
        className="flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-zinc-800 px-4 py-3">
          <h2 className="font-semibold">Settings</h2>
          <button onClick={close} className="ml-auto rounded px-2 py-1 text-zinc-400 hover:text-zinc-100" aria-label="Close">
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <section className="grid gap-4 md:grid-cols-2">
            <ProfileFields
              title="Fast Inline model"
              hint="Low-latency single-file edits and sub-agents. Local models work well here."
              value={draft.fast}
              onChange={(fast) => setDraft((d) => ({ ...d, fast }))}
            />
            <ProfileFields
              title="Heavy reasoning model"
              hint="Plan Mode and the autonomous agent."
              value={draft.heavy}
              onChange={(heavy) => setDraft((d) => ({ ...d, heavy }))}
            />
          </section>

          <section className="grid gap-3 md:grid-cols-2">
            <label className="block text-xs text-zinc-400">
              Heavy model context limit (tokens)
              <input
                className={numInput}
                type="number"
                min={8000}
                value={draft.contextLimit}
                onChange={(e) => setDraft((d) => ({ ...d, contextLimit: Number(e.target.value) || 0 }))}
              />
            </label>
            <label className="block text-xs text-zinc-400">
              Max agent steps per turn
              <input
                className={numInput}
                type="number"
                min={1}
                max={200}
                value={draft.maxAgentSteps}
                onChange={(e) => setDraft((d) => ({ ...d, maxAgentSteps: Number(e.target.value) || 1 }))}
              />
            </label>
          </section>

          <section className="space-y-2 rounded-lg border border-zinc-800 p-3">
            <div className="flex items-center">
              <h3 className="text-sm font-semibold text-zinc-200">MCP servers (stdio)</h3>
              <button onClick={addServer} className="ml-auto rounded border border-zinc-700 px-2 py-1 text-xs hover:bg-zinc-800">
                Add server
              </button>
            </div>
            <p className="text-xs text-zinc-500">
              Each server is launched in the workspace folder and its tools appear to the agent as
              <code className="mx-1">mcp__name__tool</code>. Arguments are split on spaces (no quoting).
            </p>
            {draft.mcpServers.length === 0 && <div className="text-xs text-zinc-600">No servers configured.</div>}
            {draft.mcpServers.map((s, i) => (
              <div key={s.id} className="grid grid-cols-12 items-center gap-2">
                <input className={`${numInput} col-span-2`} value={s.name} onChange={(e) => updateServer(i, { name: e.target.value })} placeholder="name" />
                <input className={`${numInput} col-span-3`} value={s.command} onChange={(e) => updateServer(i, { command: e.target.value })} placeholder="command (e.g. npx)" />
                <input className={`${numInput} col-span-5`} value={s.args} onChange={(e) => updateServer(i, { args: e.target.value })} placeholder="args (e.g. -y @modelcontextprotocol/server-filesystem .)" />
                <label className="col-span-1 flex items-center gap-1 text-[11px] text-zinc-400">
                  <input type="checkbox" checked={s.enabled} onChange={(e) => updateServer(i, { enabled: e.target.checked })} />
                  on
                </label>
                <button
                  onClick={() => setDraft((d) => ({ ...d, mcpServers: d.mcpServers.filter((_, j) => j !== i) }))}
                  className="col-span-1 rounded px-1 text-xs text-rose-300 hover:bg-rose-500/10"
                >
                  remove
                </button>
              </div>
            ))}
          </section>

          <section className="rounded-lg border border-zinc-800 p-3 text-xs text-zinc-500">
            <h3 className="mb-1 text-sm font-semibold text-zinc-200">Permissions & hooks</h3>
            Read-only shell commands run automatically. Everything else asks first, and Plan Mode refuses it. Lifecycle hooks
            are read from <code>.agent/hooks.json</code> in each workspace. Post-edit hooks run shell commands, so Cuesor asks
            before enabling them.
          </section>
          <p className="text-[11px] text-zinc-600">
            Settings (including API keys) are stored locally in this app's browser storage on this machine. Use a key with
            the least privilege you can.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-4 py-3">
          <button onClick={close} className="rounded px-3 py-1.5 text-sm text-zinc-400 hover:text-zinc-100">
            Cancel
          </button>
          <button onClick={save} className="rounded bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500">
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
