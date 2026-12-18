// HTTP handler for POST /functions/v1/assistant. Its I/O is injected so it
// can be tested without Supabase or Anthropic; index.ts wires the real ones.
import type { SupabaseClient } from "@supabase/supabase-js";
import { type ModelClient, runAssistant } from "./loop.ts";
import type { MeContext } from "./prompt.ts";
import { runTool } from "./tools.ts";

export type HandlerDeps = {
  /** Checks the caller's bearer token. Returns a client that queries as that user. */
  authenticate(
    authHeader: string,
  ): Promise<{ db: SupabaseClient; userId: string } | null>;
  loadMe(db: SupabaseClient, userId: string): Promise<MeContext>;
  /** The only service-role call: public.consume_ai_quota. Gets the hashed ip. */
  consumeQuota(ipKey: string): Promise<{ allowed: boolean; reason?: string }>;
  /** Secret for HMAC-ing visitor ips, so ai_usage never holds a raw ip. */
  ipHashKey: string;
  /** null when no model key is set (ANTHROPIC_API_KEY or LLM_AUTH_TOKEN). */
  model: ModelClient | null;
  modelId?: string;
  allowedOrigins: string[];
};

const MAX_QUESTION = 500;
const LIMIT_MESSAGE = "Today's demo AI limit is used up. Try again tomorrow.";

function brisbaneToday(): string {
  // en-CA formats as YYYY-MM-DD.
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "Australia/Brisbane",
  });
}

// Hosted Supabase (probed): cf-connecting-ip is the real client IP and a client
// cannot set it (Cloudflare rejects the request). The gateway overwrites a
// client-sent x-forwarded-for, so its first entry is the real IP too.
// true-client-ip passes through from the client, so it is never read.
function clientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const first = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return first || "unknown";
}

const encoder = new TextEncoder();

/** HMAC-SHA256(ip) as hex. Keyed, so the IPv4 space cannot be brute-forced back. */
async function hashIp(key: CryptoKey, ip: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(ip));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function createHandler(deps: HandlerDeps) {
  const ipKey = crypto.subtle.importKey(
    "raw",
    encoder.encode(deps.ipHashKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  function corsHeaders(req: Request): Record<string, string> {
    const h: Record<string, string> = {
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
      Vary: "Origin",
    };
    const origin = req.headers.get("origin");
    if (origin && deps.allowedOrigins.includes(origin)) {
      h["Access-Control-Allow-Origin"] = origin;
    }
    return h;
  }

  function json(req: Request, status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders(req), "Content-Type": "application/json" },
    });
  }

  return async function handler(req: Request): Promise<Response> {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }
    if (req.method !== "POST") {
      return json(req, 405, { error: "method_not_allowed" });
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader || !/^Bearer \S+$/i.test(authHeader)) {
      return json(req, 401, { error: "unauthorized" });
    }

    let question: unknown;
    try {
      question = (await req.json())?.question;
    } catch {
      question = undefined;
    }
    if (
      typeof question !== "string" ||
      question.trim().length === 0 ||
      question.length > MAX_QUESTION
    ) {
      return json(req, 400, {
        error: "bad_request",
        message: `question must be 1-${MAX_QUESTION} characters`,
      });
    }

    try {
      const user = await deps.authenticate(authHeader);
      if (!user) return json(req, 401, { error: "unauthorized" });

      // Check config before the quota, so a broken deploy uses no quota.
      if (!deps.model) {
        console.error(
          "assistant: no model key is set (ANTHROPIC_API_KEY or LLM_AUTH_TOKEN)",
        );
        return json(req, 500, {
          error: "config",
          message: "The assistant is not configured.",
        });
      }

      const quota = await deps.consumeQuota(
        await hashIp(await ipKey, clientIp(req)),
      );
      if (!quota.allowed) {
        return json(req, 429, { error: "limit", message: LIMIT_MESSAGE });
      }

      const me = await deps.loadMe(user.db, user.userId);
      const { answer, toolsUsed } = await runAssistant({
        model: deps.model,
        exec: (name, input) => runTool(user.db, name, input),
        question: question.trim(),
        me,
        modelId: deps.modelId,
        today: brisbaneToday(),
      });
      return json(req, 200, { answer, toolsUsed });
    } catch (e) {
      console.error("assistant: request failed", e);
      return json(req, 500, {
        error: "internal",
        message: "The assistant failed. Try again.",
      });
    }
  };
}
