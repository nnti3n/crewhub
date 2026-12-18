// Edge function: POST /functions/v1/assistant  { question: string }
//
// Business data is read only through a client built from the caller's
// Authorization header, so RLS limits the assistant exactly like the user.
// The service-role key is used for one call only: public.consume_ai_quota.
//
// Secrets: ANTHROPIC_API_KEY, or LLM_AUTH_TOKEN (OpenRouter; wins if both
// are set; LLM_BASE_URL optional). ANTHROPIC_MODEL (optional),
// ALLOWED_ORIGINS (optional, comma-separated web origins for CORS).
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are set by
// the Supabase runtime.
import Anthropic from "@anthropic-ai/sdk";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHandler } from "./handler.ts";
import { chooseModelConfig } from "./config.ts";
import { ANTHROPIC_CLIENT_OPTIONS, type ModelClient } from "./loop.ts";
import type { MeContext } from "./prompt.ts";

function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`missing env ${name}`);
  return v;
}

const SUPABASE_URL = env("SUPABASE_URL");
const SUPABASE_ANON_KEY = env("SUPABASE_ANON_KEY");
const SUPABASE_SERVICE_ROLE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const noSession = {
  autoRefreshToken: false,
  persistSession: false,
  detectSessionInUrl: false,
};

const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: noSession,
});

const modelConfig = chooseModelConfig((n) => Deno.env.get(n));
// With authToken only, the SDK sends "Authorization: Bearer" and sends no
// x-api-key. It also skips reading ANTHROPIC_API_KEY from the environment.
const anthropic = modelConfig.kind === "openrouter"
  ? new Anthropic({
    baseURL: modelConfig.baseURL,
    authToken: Deno.env.get("LLM_AUTH_TOKEN")!,
    ...ANTHROPIC_CLIENT_OPTIONS,
  })
  : modelConfig.kind === "anthropic"
  ? new Anthropic({
    apiKey: Deno.env.get("ANTHROPIC_API_KEY")!,
    ...ANTHROPIC_CLIENT_OPTIONS,
  })
  : null;
const model: ModelClient | null = anthropic && {
  async create(p) {
    const res = await anthropic.messages.create({
      model: p.model,
      max_tokens: p.max_tokens,
      system: p.system,
      messages: p.messages as Anthropic.MessageParam[],
      tools: p.tools as Anthropic.Tool[],
      ...(p.tool_choice ? { tool_choice: p.tool_choice } : {}),
      // Short lookups over a few tools: low effort keeps thinking well
      // inside the 1024-token cap.
      output_config: { effort: "low" },
    });
    return { content: res.content, stop_reason: res.stop_reason ?? "end_turn" };
  },
};

type MembershipRow = {
  role: "staff" | "manager";
  division: { name: string } | null;
};

Deno.serve(
  createHandler({
    async authenticate(authHeader) {
      const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: noSession,
        global: { headers: { Authorization: authHeader } },
      });
      // With a custom Authorization header, getUser() checks that token.
      const { data, error } = await db.auth.getUser();
      if (error || !data.user) return null;
      return { db, userId: data.user.id };
    },

    async loadMe(db: SupabaseClient, userId: string): Promise<MeContext> {
      const [profile, members] = await Promise.all([
        db
          .from("profiles")
          .select("full_name, is_admin")
          .eq("id", userId)
          .single(),
        db
          .from("division_members")
          .select("role, division:divisions(name)")
          .eq("user_id", userId),
      ]);
      if (profile.error) throw new Error(profile.error.message);
      if (members.error) throw new Error(members.error.message);
      return {
        name: profile.data.full_name,
        isAdmin: profile.data.is_admin,
        memberships: (members.data as unknown as MembershipRow[])
          .filter((m) => m.division)
          .map((m) => ({ division: m.division!.name, role: m.role })),
      };
    },

    async consumeQuota(ipKey) {
      const { data, error } = await service.rpc("consume_ai_quota", {
        p_ip: ipKey,
      });
      if (error) throw new Error(`consume_ai_quota: ${error.message}`);
      return data as { allowed: boolean; reason?: string };
    },

    // Reuse the service-role key as the HMAC secret: it is already a secret
    // in every Supabase function, so no new secret to manage.
    ipHashKey: SUPABASE_SERVICE_ROLE_KEY,
    model,
    modelId: modelConfig.model,
    allowedOrigins: (
      Deno.env.get("ALLOWED_ORIGINS") ??
        "http://localhost:5173,http://127.0.0.1:5173"
    )
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
  }),
);
