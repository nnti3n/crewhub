import { assertEquals } from "@std/assert";
import { chooseModelConfig } from "./config.ts";

const fromMap = (m: Record<string, string>) => (k: string) => m[k];

Deno.test("openrouter path: default base URL and model", () => {
  assertEquals(chooseModelConfig(fromMap({ LLM_AUTH_TOKEN: "t" })), {
    kind: "openrouter",
    baseURL: "https://openrouter.ai/api",
    model: "anthropic/claude-haiku-5.5",
  });
});

Deno.test("openrouter path: LLM_BASE_URL overrides the base URL", () => {
  const c = chooseModelConfig(
    fromMap({ LLM_AUTH_TOKEN: "t", LLM_BASE_URL: "http://localhost:1/x" }),
  );
  assertEquals(c.baseURL, "http://localhost:1/x");
});

Deno.test("direct path: ANTHROPIC_API_KEY only", () => {
  assertEquals(chooseModelConfig(fromMap({ ANTHROPIC_API_KEY: "k" })), {
    kind: "anthropic",
    model: "claude-haiku-5-5",
  });
});

Deno.test("neither key set: no model", () => {
  assertEquals(chooseModelConfig(fromMap({})).kind, "none");
  assertEquals(chooseModelConfig(fromMap({ LLM_BASE_URL: "x" })).kind, "none");
});

Deno.test("ANTHROPIC_MODEL overrides on both paths", () => {
  assertEquals(
    chooseModelConfig(fromMap({ LLM_AUTH_TOKEN: "t", ANTHROPIC_MODEL: "m1" }))
      .model,
    "m1",
  );
  assertEquals(
    chooseModelConfig(
      fromMap({ ANTHROPIC_API_KEY: "k", ANTHROPIC_MODEL: "m2" }),
    )
      .model,
    "m2",
  );
});

Deno.test("both set: OpenRouter wins", () => {
  const c = chooseModelConfig(
    fromMap({ LLM_AUTH_TOKEN: "t", ANTHROPIC_API_KEY: "k" }),
  );
  assertEquals(c.kind, "openrouter");
});

Deno.test("whitespace-only keys count as unset", () => {
  assertEquals(
    chooseModelConfig(fromMap({ LLM_AUTH_TOKEN: "  \n" })).kind,
    "none",
  );
  assertEquals(
    chooseModelConfig(fromMap({ ANTHROPIC_API_KEY: " \t " })).kind,
    "none",
  );
  assertEquals(
    chooseModelConfig(fromMap({ LLM_AUTH_TOKEN: " ", ANTHROPIC_API_KEY: "k" }))
      .kind,
    "anthropic",
  );
});
