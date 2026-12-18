import { DEFAULT_MODEL } from "./loop.ts";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api";
export const OPENROUTER_DEFAULT_MODEL = "anthropic/claude-haiku-5.5";

export type ModelConfig =
  | { kind: "openrouter"; baseURL: string; model: string }
  | { kind: "anthropic"; baseURL?: undefined; model: string }
  | { kind: "none"; baseURL?: undefined; model: string };

/**
 * Picks the model backend from env values. Returns no secrets.
 * LLM_AUTH_TOKEN selects OpenRouter (Bearer auth, Anthropic-compatible
 * Messages endpoint). If both LLM_AUTH_TOKEN and ANTHROPIC_API_KEY are set,
 * OpenRouter wins. ANTHROPIC_MODEL overrides the model id on both paths.
 */
export function chooseModelConfig(
  env: (name: string) => string | undefined,
): ModelConfig {
  const override = env("ANTHROPIC_MODEL") || undefined;
  if (env("LLM_AUTH_TOKEN")?.trim()) {
    return {
      kind: "openrouter",
      baseURL: env("LLM_BASE_URL") || OPENROUTER_BASE_URL,
      model: override ?? OPENROUTER_DEFAULT_MODEL,
    };
  }
  return {
    kind: env("ANTHROPIC_API_KEY")?.trim() ? "anthropic" : "none",
    model: override ?? DEFAULT_MODEL,
  };
}
