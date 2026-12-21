// Provider-neutral streaming chat with tool calling.
// OpenAI-compatible: POST {base}/chat/completions (Ollama, OpenRouter, vLLM, LiteLLM, ...).
// Anthropic native:  POST {base}/v1/messages.
// Requests go through tauri-plugin-http, so they are not subject to browser CORS rules.
import { fetch } from "@tauri-apps/plugin-http";
import type {
  LlmMessage,
  LlmResult,
  ModelProfile,
  ToolCall,
  ToolSpec,
} from "../types";

export interface ChatOptions {
  system: string;
  tools?: ToolSpec[];
  signal?: AbortSignal;
  maxTokens?: number;
  onText?: (delta: string) => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

export async function chat(
  profile: ModelProfile,
  messages: LlmMessage[],
  opts: ChatOptions,
): Promise<LlmResult> {
  if (!profile.model.trim()) throw new Error("No model configured in Settings.");
  return profile.provider === "anthropic"
    ? anthropicChat(profile, messages, opts)
    : openaiChat(profile, messages, opts);
}

function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, "") + path;
}

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return typeof v === "object" && v !== null ? v : { value: v };
  } catch {
    return { _unparsed: raw };
  }
}

function randomId(): string {
  return `call_${Math.random().toString(36).slice(2, 10)}`;
}

async function* sseEvents(res: Response): AsyncGenerator<{ event?: string; data: string }> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event: string | undefined;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx = buffer.indexOf("\n");
    while (idx >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, "");
      buffer = buffer.slice(idx + 1);
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) yield { event, data: line.slice(5).trimStart() };
      else if (line === "") event = undefined;
      idx = buffer.indexOf("\n");
    }
  }
}

async function ensureOk(res: Response): Promise<void> {
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Model request failed (${res.status}): ${body.slice(0, 800)}`);
  }
}

// ---------- OpenAI-compatible ----------

function toOpenAI(messages: LlmMessage[]): Json[] {
  return messages.map((m): Json => {
    switch (m.role) {
      case "user":
        return { role: "user", content: m.content };
      case "assistant":
        if (m.toolCalls?.length) {
          return {
            role: "assistant",
            content: m.content || null,
            tool_calls: m.toolCalls.map((c) => ({
              id: c.id,
              type: "function",
              function: { name: c.name, arguments: JSON.stringify(c.args) },
            })),
          };
        }
        return { role: "assistant", content: m.content };
      case "tool":
        return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    }
  });
}

async function openaiChat(p: ModelProfile, messages: LlmMessage[], opts: ChatOptions): Promise<LlmResult> {
  const body: Json = {
    model: p.model,
    stream: true,
    stream_options: { include_usage: true },
    messages: [{ role: "system", content: opts.system }, ...toOpenAI(messages)],
  };
  if (opts.tools?.length) {
    body.tools = opts.tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }

  const res = await fetch(joinUrl(p.baseUrl, "/chat/completions"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {}),
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  await ensureOk(res);

  let text = "";
  const calls = new Map<number, { id: string; name: string; args: string }>();
  const usage = { input: 0, output: 0 };

  for await (const ev of sseEvents(res)) {
    if (ev.data === "[DONE]") break;
    let j: Json;
    try {
      j = JSON.parse(ev.data);
    } catch {
      continue;
    }
    if (j.usage) {
      usage.input = j.usage.prompt_tokens ?? usage.input;
      usage.output = j.usage.completion_tokens ?? usage.output;
    }
    const delta = j.choices?.[0]?.delta;
    if (!delta) continue;
    if (typeof delta.content === "string" && delta.content) {
      text += delta.content;
      opts.onText?.(delta.content);
    }
    for (const tc of delta.tool_calls ?? []) {
      const i: number = tc.index ?? 0;
      const cur = calls.get(i) ?? { id: "", name: "", args: "" };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.name += tc.function.name;
      if (tc.function?.arguments) cur.args += tc.function.arguments;
      calls.set(i, cur);
    }
  }

  const toolCalls: ToolCall[] = [...calls.values()]
    .filter((c) => c.name)
    .map((c) => ({ id: c.id || randomId(), name: c.name, args: parseArgs(c.args) }));
  return { text, toolCalls, usage };
}

// ---------- Anthropic native ----------

function toAnthropic(messages: LlmMessage[]): { role: "user" | "assistant"; content: Json[] | string }[] {
  const out: { role: "user" | "assistant"; content: Json[] | string }[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({ role: "user", content: m.content || " " });
    } else if (m.role === "assistant") {
      const blocks: Json[] = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const c of m.toolCalls ?? []) {
        blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      }
      out.push({ role: "assistant", content: blocks.length ? blocks : [{ type: "text", text: " " }] });
    } else {
      // Consecutive tool results are grouped into one user turn, as the Messages API requires.
      const block = { type: "tool_result", tool_use_id: m.toolCallId, content: m.content || " " };
      const last = out[out.length - 1];
      if (last && last.role === "user" && Array.isArray(last.content) && last.content[0]?.type === "tool_result") {
        last.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
    }
  }
  return out;
}

async function anthropicChat(p: ModelProfile, messages: LlmMessage[], opts: ChatOptions): Promise<LlmResult> {
  const body: Json = {
    model: p.model,
    max_tokens: opts.maxTokens ?? 8192,
    system: opts.system,
    messages: toAnthropic(messages),
    stream: true,
  };
  if (opts.tools?.length) {
    body.tools = opts.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));
  }

  const res = await fetch(joinUrl(p.baseUrl, "/v1/messages"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
      "x-api-key": p.apiKey,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  await ensureOk(res);

  let text = "";
  const blocks: Record<number, { type: string; id?: string; name?: string; json: string }> = {};
  const usage = { input: 0, output: 0 };

  for await (const ev of sseEvents(res)) {
    let j: Json;
    try {
      j = JSON.parse(ev.data);
    } catch {
      continue;
    }
    switch (j.type) {
      case "message_start":
        usage.input = j.message?.usage?.input_tokens ?? usage.input;
        usage.output = j.message?.usage?.output_tokens ?? usage.output;
        break;
      case "content_block_start":
        blocks[j.index] = {
          type: j.content_block?.type ?? "text",
          id: j.content_block?.id,
          name: j.content_block?.name,
          json: "",
        };
        break;
      case "content_block_delta": {
        const d = j.delta ?? {};
        if (d.type === "text_delta" && typeof d.text === "string") {
          text += d.text;
          opts.onText?.(d.text);
        } else if (d.type === "input_json_delta" && blocks[j.index]) {
          blocks[j.index].json += d.partial_json ?? "";
        }
        break;
      }
      case "message_delta":
        usage.output = j.usage?.output_tokens ?? usage.output;
        break;
      case "error":
        throw new Error(`Anthropic stream error: ${JSON.stringify(j.error)}`);
    }
  }

  const toolCalls: ToolCall[] = Object.values(blocks)
    .filter((b) => b.type === "tool_use" && b.name)
    .map((b) => ({ id: b.id || randomId(), name: b.name as string, args: parseArgs(b.json) }));
  return { text, toolCalls, usage };
}
