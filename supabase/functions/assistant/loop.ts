// The tool-use loop. The model and the tool executor are injected, so tests
// run it with fakes and index.ts runs it with the Anthropic SDK and the
// caller's Supabase client.
import type Anthropic from "@anthropic-ai/sdk";
import { buildSystemPrompt, type MeContext } from "./prompt.ts";
import { toolDefs } from "./tools.ts";

export type ContentBlock = Anthropic.ContentBlock;

export interface ModelClient {
  create(p: {
    system: string;
    messages: unknown[];
    tools: unknown[];
    max_tokens: number;
    model: string;
    /** Sent only on the call after the last allowed tool round. */
    tool_choice?: { type: "none" };
  }): Promise<{ content: ContentBlock[]; stop_reason: string }>;
}

export type ToolUse = {
  name: string;
  input: unknown;
  count: number;
  error?: string;
};

export const DEFAULT_MODEL = "claude-haiku-5-5";
export const MAX_TOKENS = 1024;
export const DEFAULT_MAX_ROUNDS = 4;

// Anthropic client: SDK defaults are a 10-minute timeout and 2 retries, far past the
// edge function's wall clock. One call that hangs fails after 30 s; one retry.
export const ANTHROPIC_CLIENT_OPTIONS = {
  timeout: 30_000,
  maxRetries: 1,
} as const;

const NO_ANSWER = "Sorry, I could not answer that. Try asking in another way.";

function textOf(content: ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

export async function runAssistant(o: {
  model: ModelClient;
  exec: (
    name: string,
    input: unknown,
  ) => Promise<{ rows: unknown[]; count: number; truncated?: boolean }>;
  question: string;
  me: MeContext;
  maxRounds?: number;
  modelId?: string;
  today?: string;
}): Promise<{ answer: string; toolsUsed: ToolUse[] }> {
  const maxRounds = o.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const system = buildSystemPrompt(o.me, o.today);
  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: o.question },
  ];
  const toolsUsed: ToolUse[] = [];
  const textSoFar: string[] = [];

  for (let round = 0;; round++) {
    // After the last allowed tool round, one more call with tools forbidden
    // (they stay defined: the history holds tool_use blocks), so this paid
    // call must answer from the results it already has.
    const last = round >= maxRounds;
    const res = await o.model.create({
      system,
      messages,
      tools: toolDefs,
      max_tokens: MAX_TOKENS,
      model: o.modelId ?? DEFAULT_MODEL,
      ...(last ? { tool_choice: { type: "none" as const } } : {}),
    });
    const text = textOf(res.content);
    if (text) textSoFar.push(text);

    const calls = res.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
    );
    if (last) {
      const note = `(stopped after ${maxRounds} tool rounds)`;
      const body = text || textSoFar.join("\n\n");
      return { answer: body ? `${body}\n\n${note}` : note, toolsUsed };
    }
    if (res.stop_reason !== "tool_use" || calls.length === 0) {
      return { answer: text || NO_ANSWER, toolsUsed };
    }

    // Send the assistant turn back unchanged (thinking blocks included),
    // then one user message with a result for every tool call.
    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const call of calls) {
      try {
        const r = await o.exec(call.name, call.input);
        toolsUsed.push({ name: call.name, input: call.input, count: r.count });
        results.push({
          type: "tool_result",
          tool_use_id: call.id,
          content: JSON.stringify({
            count: r.count,
            truncated: r.truncated ?? false,
            rows: r.rows,
          }),
        });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        toolsUsed.push({ name: call.name, input: call.input, count: 0, error });
        results.push({
          type: "tool_result",
          tool_use_id: call.id,
          content: `Error: ${error}`,
          is_error: true,
        });
      }
    }
    messages.push({ role: "user", content: results });
  }
}
