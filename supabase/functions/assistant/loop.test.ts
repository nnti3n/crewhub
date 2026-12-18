import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import Anthropic from "@anthropic-ai/sdk";
import {
  ANTHROPIC_CLIENT_OPTIONS,
  type ContentBlock,
  type ModelClient,
  runAssistant,
} from "./loop.ts";
import type { MeContext } from "./prompt.ts";

const liam: MeContext = {
  name: "Liam Ross",
  isAdmin: false,
  memberships: [{ division: "Landscaping", role: "manager" }],
};

type CreateParams = Parameters<ModelClient["create"]>[0];

function text(t: string): ContentBlock {
  return { type: "text", text: t, citations: null } as ContentBlock;
}
function toolUse(id: string, name: string, input: unknown): ContentBlock {
  return {
    type: "tool_use",
    id,
    name,
    input,
    caller: { type: "direct" },
  } as ContentBlock;
}

/** A fake model that replays scripted responses and records each request. */
function scripted(
  responses: { content: ContentBlock[]; stop_reason: string }[],
): ModelClient & { calls: CreateParams[] } {
  const calls: CreateParams[] = [];
  return {
    calls,
    create(p) {
      // Copy messages: the loop appends to the same array after this call.
      calls.push({ ...p, messages: [...p.messages] });
      const next = responses.shift();
      if (!next) throw new Error("fake model: no more scripted responses");
      return Promise.resolve(next);
    },
  };
}

Deno.test("one tool round then text: toolsUsed lists the tool with its row count, answer is the final text", async () => {
  const model = scripted([
    {
      content: [
        text("Let me check margins."),
        toolUse("tu_1", "get_job_margins", { over_budget_only: true }),
      ],
      stop_reason: "tool_use",
    },
    {
      content: [text("Two jobs are over budget.")],
      stop_reason: "end_turn",
    },
  ]);
  const execCalls: { name: string; input: unknown }[] = [];
  const exec = (name: string, input: unknown) => {
    execCalls.push({ name, input });
    return Promise.resolve({
      rows: [{ job_name: "A" }, { job_name: "B" }],
      count: 2,
    });
  };

  const out = await runAssistant({
    model,
    exec,
    question: "Which jobs are over budget?",
    me: liam,
  });

  assertEquals(out.answer, "Two jobs are over budget.");
  assertEquals(out.toolsUsed, [
    { name: "get_job_margins", input: { over_budget_only: true }, count: 2 },
  ]);
  assertEquals(execCalls, [{
    name: "get_job_margins",
    input: { over_budget_only: true },
  }]);

  // Request shape: system prompt for the user, tools, 1024 max tokens, default model.
  assertEquals(model.calls.length, 2);
  const first = model.calls[0];
  assertStringIncludes(first.system, "Liam Ross");
  assertEquals(first.max_tokens, 1024);
  assertEquals(first.model, "claude-haiku-5-5");
  assert(first.tools.length === 5, "all five tool definitions are sent");
  assertEquals(first.messages, [{
    role: "user",
    content: "Which jobs are over budget?",
  }]);

  // Second request carries the assistant turn unchanged and a tool_result for tu_1.
  const second = model.calls[1].messages as {
    role: string;
    content: unknown;
  }[];
  assertEquals(second.length, 3);
  assertEquals(second[1].role, "assistant");
  assertEquals(second[1].content, [
    text("Let me check margins."),
    toolUse("tu_1", "get_job_margins", { over_budget_only: true }),
  ]);
  const results = second[2].content as {
    type: string;
    tool_use_id: string;
    content: string;
    is_error?: boolean;
  }[];
  assertEquals(second[2].role, "user");
  assertEquals(results.length, 1);
  assertEquals(results[0].type, "tool_result");
  assertEquals(results[0].tool_use_id, "tu_1");
  assertEquals(JSON.parse(results[0].content), {
    count: 2,
    truncated: false,
    rows: [{ job_name: "A" }, { job_name: "B" }],
  });
});

Deno.test("a model that always asks for a tool: exec runs exactly 4 times and the answer says it stopped", async () => {
  let n = 0;
  const toolChoices: unknown[] = [];
  const model: ModelClient = {
    create(p) {
      n++;
      toolChoices.push(p.tool_choice);
      return Promise.resolve({
        content: [text(`step ${n}`), toolUse(`tu_${n}`, "list_jobs", {})],
        stop_reason: "tool_use",
      });
    },
  };
  let execCount = 0;
  const exec = () => {
    execCount++;
    return Promise.resolve({ rows: [], count: 0 });
  };

  const out = await runAssistant({
    model,
    exec,
    question: "loop forever",
    me: liam,
  });

  assertEquals(execCount, 4);
  assertEquals(out.toolsUsed.length, 4);
  assert(
    out.answer.endsWith("(stopped after 4 tool rounds)"),
    `answer should end with the stop note, got: ${out.answer}`,
  );
  // The answer is the last call's text, not every preamble.
  assertEquals(out.answer, "step 5\n\n(stopped after 4 tool rounds)");
  // Only the call after the 4th round forbids tools.
  assertEquals(toolChoices, [
    undefined,
    undefined,
    undefined,
    undefined,
    { type: "none" },
  ]);
});

Deno.test("after 4 rounds the final call (tool_choice none) answers in text: answer plus stop note", async () => {
  let n = 0;
  const model: ModelClient = {
    create(p) {
      n++;
      if (p.tool_choice?.type === "none") {
        return Promise.resolve({
          content: [text("Here is what I found.")],
          stop_reason: "end_turn",
        });
      }
      return Promise.resolve({
        content: [toolUse(`tu_${n}`, "list_jobs", {})],
        stop_reason: "tool_use",
      });
    },
  };
  let execCount = 0;
  const out = await runAssistant({
    model,
    exec: () => {
      execCount++;
      return Promise.resolve({ rows: [], count: 0 });
    },
    question: "q",
    me: liam,
  });
  assertEquals(n, 5);
  assertEquals(execCount, 4);
  assertEquals(
    out.answer,
    "Here is what I found.\n\n(stopped after 4 tool rounds)",
  );
});

Deno.test("a truncated tool result is marked truncated for the model", async () => {
  const model = scripted([
    { content: [toolUse("tu_1", "list_jobs", {})], stop_reason: "tool_use" },
    { content: [text("ok")], stop_reason: "end_turn" },
  ]);
  await runAssistant({
    model,
    exec: () => Promise.resolve({ rows: [1], count: 1, truncated: true }),
    question: "q",
    me: liam,
  });
  const last = model.calls[1].messages.at(-1) as {
    content: { content: string }[];
  };
  assertEquals(JSON.parse(last.content[0].content), {
    count: 1,
    truncated: true,
    rows: [1],
  });
});

Deno.test("maxRounds is configurable", async () => {
  const model: ModelClient = {
    create: () =>
      Promise.resolve({
        content: [toolUse("tu", "list_jobs", {})],
        stop_reason: "tool_use",
      }),
  };
  let execCount = 0;
  const exec = () => {
    execCount++;
    return Promise.resolve({ rows: [], count: 0 });
  };
  const out = await runAssistant({
    model,
    exec,
    question: "q",
    me: liam,
    maxRounds: 2,
  });
  assertEquals(execCount, 2);
  assertEquals(out.answer, "(stopped after 2 tool rounds)");
});

Deno.test("a failing tool is reported to the model as an error result, and the loop continues", async () => {
  const model = scripted([
    {
      content: [toolUse("tu_1", "get_job", { id: "nope" })],
      stop_reason: "tool_use",
    },
    { content: [text("That job id is not valid.")], stop_reason: "end_turn" },
  ]);
  const exec = () => Promise.reject(new Error("id must be a uuid"));

  const out = await runAssistant({
    model,
    exec,
    question: "job nope?",
    me: liam,
  });

  assertEquals(out.answer, "That job id is not valid.");
  assertEquals(out.toolsUsed, [
    {
      name: "get_job",
      input: { id: "nope" },
      count: 0,
      error: "id must be a uuid",
    },
  ]);
  const last = model.calls[1].messages.at(-1) as {
    content: { is_error?: boolean; content: string }[];
  };
  assertEquals(last.content[0].is_error, true);
  assertStringIncludes(last.content[0].content, "id must be a uuid");
});

Deno.test("parallel tool calls in one turn: every result goes back in a single user message", async () => {
  const model = scripted([
    {
      content: [
        toolUse("a", "list_jobs", {}),
        toolUse("b", "get_pending_approvals", {}),
      ],
      stop_reason: "tool_use",
    },
    { content: [text("done")], stop_reason: "end_turn" },
  ]);
  const exec = (name: string) =>
    Promise.resolve(
      name === "list_jobs"
        ? { rows: [1, 2, 3], count: 3 }
        : { rows: [], count: 0 },
    );

  const out = await runAssistant({ model, exec, question: "q", me: liam });

  assertEquals(out.toolsUsed.map((t) => [t.name, t.count]), [
    ["list_jobs", 3],
    ["get_pending_approvals", 0],
  ]);
  const last = model.calls[1].messages.at(-1) as {
    role: string;
    content: { tool_use_id: string }[];
  };
  assertEquals(last.role, "user");
  assertEquals(last.content.map((r) => r.tool_use_id), ["a", "b"]);
});

Deno.test("a response with no text gets a fallback answer instead of an empty string", async () => {
  const model = scripted([{ content: [], stop_reason: "max_tokens" }]);
  const out = await runAssistant({
    model,
    exec: () => Promise.resolve({ rows: [], count: 0 }),
    question: "q",
    me: liam,
  });
  assert(out.answer.length > 0);
});

Deno.test("modelId overrides the default model", async () => {
  const model = scripted([{ content: [text("hi")], stop_reason: "end_turn" }]);
  await runAssistant({
    model,
    exec: () => Promise.resolve({ rows: [], count: 0 }),
    question: "q",
    me: liam,
    modelId: "claude-sonnet-5-5",
  });
  assertEquals(model.calls[0].model, "claude-sonnet-5-5");
});

Deno.test("the Anthropic client gets a 30 s timeout and 1 retry", () => {
  // The real SDK constructor: a misspelled option name would be ignored silently.
  const client = new Anthropic({ apiKey: "test", ...ANTHROPIC_CLIENT_OPTIONS });
  assertEquals(client.timeout, 30_000);
  assertEquals(client.maxRetries, 1);
});
