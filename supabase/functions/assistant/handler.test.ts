import { assertEquals } from "@std/assert";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHandler, type HandlerDeps } from "./handler.ts";
import type { ModelClient } from "./loop.ts";
import type { MeContext } from "./prompt.ts";

const lena: MeContext = {
  name: "Lena Park",
  isAdmin: false,
  memberships: [{ division: "Landscaping", role: "staff" }],
};
const ORIGIN = "http://localhost:5173";
const fakeDb = {} as SupabaseClient;
const IP_KEY = "test-ip-key";
// Expected values from: echo -n <ip> | openssl dgst -sha256 -hmac test-ip-key
const HMAC_203 =
  "ef4dfbd001abd6bb5ca5883cdfa4c912941a7fc1b4258f77c1a698c6c1341a80";
const HMAC_UNKNOWN =
  "40190552746825f63f8919a94549bbc33878b875b91c54a06cddb12a3a27bcc3";

function setup(over: Partial<HandlerDeps> = {}) {
  const log = {
    quotaIps: [] as string[],
    modelCalls: 0,
    tokens: [] as string[],
  };
  const model: ModelClient = {
    create() {
      log.modelCalls++;
      return Promise.resolve({
        content: [{ type: "text", text: "You have 6 jobs.", citations: null }],
        stop_reason: "end_turn",
      });
    },
  };
  const deps: HandlerDeps = {
    authenticate: (authHeader) => {
      log.tokens.push(authHeader);
      return Promise.resolve(
        authHeader === "Bearer good" ? { db: fakeDb, userId: "u1" } : null,
      );
    },
    loadMe: () => Promise.resolve(lena),
    consumeQuota: (ip) => {
      log.quotaIps.push(ip);
      return Promise.resolve({ allowed: true });
    },
    model,
    allowedOrigins: [ORIGIN],
    ipHashKey: IP_KEY,
    ...over,
  };
  return { handler: createHandler(deps), log };
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/functions/v1/assistant", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const auth = { authorization: "Bearer good" };

Deno.test("OPTIONS preflight returns CORS headers for the web origin", async () => {
  const { handler } = setup();
  const res = await handler(
    new Request("http://localhost/functions/v1/assistant", {
      method: "OPTIONS",
      headers: { origin: ORIGIN },
    }),
  );
  await res.body?.cancel();
  assertEquals(res.status, 204);
  assertEquals(res.headers.get("access-control-allow-origin"), ORIGIN);
  assertEquals(
    res.headers.get("access-control-allow-headers")?.includes("authorization"),
    true,
  );
});

Deno.test("an origin not on the list gets no allow-origin header", async () => {
  const { handler } = setup();
  const res = await handler(
    post({ question: "hi" }, { ...auth, origin: "https://evil.example" }),
  );
  await res.body?.cancel();
  assertEquals(res.headers.get("access-control-allow-origin"), null);
});

Deno.test("no Authorization header: 401 and no quota used", async () => {
  const { handler, log } = setup();
  const res = await handler(post({ question: "hi" }));
  assertEquals(res.status, 401);
  assertEquals((await res.json()).error, "unauthorized");
  assertEquals(log.quotaIps, []);
});

Deno.test("an invalid token: 401 and no quota used", async () => {
  const { handler, log } = setup();
  const res = await handler(
    post({ question: "hi" }, { authorization: "Bearer bad" }),
  );
  await res.body?.cancel();
  assertEquals(res.status, 401);
  assertEquals(log.quotaIps, []);
});

Deno.test("question must be 1-500 chars: otherwise 400 and no quota used", async () => {
  const { handler, log } = setup();
  for (
    const body of [
      { question: "" },
      { question: "   " },
      { question: "x".repeat(501) },
      {},
      "not json",
    ]
  ) {
    const res = await handler(post(body, auth));
    await res.body?.cancel();
    assertEquals(res.status, 400, `body ${JSON.stringify(body)}`);
  }
  const ok = await handler(post({ question: "x".repeat(500) }, auth));
  await ok.body?.cancel();
  assertEquals(ok.status, 200);
  assertEquals(log.quotaIps.length, 1);
});

Deno.test("quota refused: 429 with the limit message and no model call", async () => {
  const { handler, log } = setup({
    consumeQuota: () => Promise.resolve({ allowed: false, reason: "ip" }),
  });
  const res = await handler(post({ question: "hi" }, auth));
  assertEquals(res.status, 429);
  assertEquals(await res.json(), {
    error: "limit",
    message: "Today's demo AI limit is used up. Try again tomorrow.",
  });
  assertEquals(log.modelCalls, 0);
});

Deno.test("success: 200 with answer and toolsUsed; quota keyed on the first x-forwarded-for entry", async () => {
  const { handler, log } = setup();
  const res = await handler(
    post({ question: "How many jobs?" }, {
      ...auth,
      "x-forwarded-for": " 203.0.113.7 , 10.0.0.1",
    }),
  );
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { answer: "You have 6 jobs.", toolsUsed: [] });
  assertEquals(log.quotaIps, [HMAC_203]);
  assertEquals(res.headers.get("access-control-allow-origin"), ORIGIN);
});

Deno.test("no x-forwarded-for: the quota key is the HMAC of 'unknown'", async () => {
  const { handler, log } = setup();
  const res = await handler(post({ question: "hi" }, auth));
  await res.body?.cancel();
  assertEquals(log.quotaIps, [HMAC_UNKNOWN]);
});

Deno.test("no model configured: 500 before any quota is used", async () => {
  const { handler, log } = setup({ model: null });
  const res = await handler(post({ question: "hi" }, auth));
  await res.body?.cancel();
  assertEquals(res.status, 500);
  assertEquals(log.quotaIps, []);
});

Deno.test("non-POST methods get 405", async () => {
  const { handler } = setup();
  const res = await handler(
    new Request("http://localhost/functions/v1/assistant", { method: "GET" }),
  );
  await res.body?.cancel();
  assertEquals(res.status, 405);
});

Deno.test("the quota call gets an HMAC-SHA256 hex of the ip, never the raw ip", async () => {
  const { handler, log } = setup();
  for (const ip of ["203.0.113.7", "203.0.113.7", "198.51.100.9"]) {
    const res = await handler(
      post({ question: "hi" }, { ...auth, "x-forwarded-for": ip }),
    );
    await res.body?.cancel();
  }
  const [a, b, c] = log.quotaIps;
  for (const v of log.quotaIps) {
    assertEquals(/^[0-9a-f]{64}$/.test(v), true, `not 64-char hex: ${v}`);
    assertEquals(
      v.includes("203.0.113.7") || v.includes("198.51.100.9"),
      false,
    );
  }
  assertEquals(a, b, "same ip gives the same key");
  assertEquals(a === c, false, "different ips give different keys");
  assertEquals(a, HMAC_203);
});

Deno.test("the hash depends on the secret key", async () => {
  const { handler, log } = setup({ ipHashKey: "another-key" });
  const res = await handler(
    post({ question: "hi" }, { ...auth, "x-forwarded-for": "203.0.113.7" }),
  );
  await res.body?.cancel();
  assertEquals(log.quotaIps.length, 1);
  assertEquals(log.quotaIps[0] === HMAC_203, false);
});

Deno.test("cf-connecting-ip wins over x-forwarded-for", async () => {
  const { handler, log } = setup();
  const res = await handler(
    post({ question: "hi" }, {
      ...auth,
      "cf-connecting-ip": " 203.0.113.7 ",
      "x-forwarded-for": "198.51.100.9, 10.0.0.1",
    }),
  );
  await res.body?.cancel();
  assertEquals(log.quotaIps, [HMAC_203]);
});

Deno.test("empty cf-connecting-ip falls back to x-forwarded-for", async () => {
  const { handler, log } = setup();
  const res = await handler(
    post({ question: "hi" }, {
      ...auth,
      "cf-connecting-ip": "  ",
      "x-forwarded-for": "203.0.113.7, 10.0.0.1",
    }),
  );
  await res.body?.cancel();
  assertEquals(log.quotaIps, [HMAC_203]);
});

Deno.test("true-client-ip is ignored (client-spoofable)", async () => {
  const { handler, log } = setup();
  const cases: Record<string, string>[] = [
    { "true-client-ip": "198.51.100.9", "x-forwarded-for": "203.0.113.7" },
    { "true-client-ip": "198.51.100.9" },
  ];
  for (const h of cases) {
    const res = await handler(post({ question: "hi" }, { ...auth, ...h }));
    await res.body?.cancel();
  }
  assertEquals(log.quotaIps, [HMAC_203, HMAC_UNKNOWN]);
});
