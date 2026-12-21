import type { Settings } from "../types";

const KEY = "cuesor.settings.v1";

export const DEFAULT_SETTINGS: Settings = {
  fast: {
    provider: "openai",
    baseUrl: "http://localhost:11434/v1", // Ollama's OpenAI-compatible endpoint
    apiKey: "ollama",
    model: "qwen2.5-coder:7b",
  },
  heavy: {
    provider: "anthropic",
    baseUrl: "https://api.anthropic.com",
    apiKey: "",
    model: "claude-sonnet-5-5",
  },
  contextLimit: 160_000,
  maxAgentSteps: 40,
  mcpServers: [],
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Settings>;
      return {
        ...structuredClone(DEFAULT_SETTINGS),
        ...parsed,
        fast: { ...DEFAULT_SETTINGS.fast, ...parsed.fast },
        heavy: { ...DEFAULT_SETTINGS.heavy, ...parsed.heavy },
      };
    }
  } catch {
    // Corrupt settings fall back to defaults.
  }
  return structuredClone(DEFAULT_SETTINGS);
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}
