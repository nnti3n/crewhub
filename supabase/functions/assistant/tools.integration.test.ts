// Integration tests for the tool layer against local Supabase.
//
// Needs the local stack with seed data: `pnpm db:start` (and `pnpm db:reset`
// for fresh data). Then, from the repo root:
//   deno test -A supabase/functions/assistant/tools.integration.test.ts
// Override the target with SUPABASE_URL and SUPABASE_ANON_KEY if needed.
// When the stack is down the integration tests are skipped, unless
// REQUIRE_SUPABASE=1 (set in CI): then the run fails.
//
// Each client signs in through Supabase Auth as a demo user, so every query
// runs under that user's RLS, exactly as the edge function does.
import { assert, assertEquals, assertRejects } from "@std/assert";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { runTool, toolDefs } from "./tools.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "http://127.0.0.1:54321";
// The well-known anon key of every local Supabase stack (not a secret).
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const PASSWORD = "crewhub-demo-2026";

const LANDSCAPING = "d0000000-0000-4000-8000-000000000001";
const LENA_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const LANDSCAPING_JOB = "b0000000-0000-4000-8000-000000000001";
const CARPENTRY_JOB = "b0000000-0000-4000-8000-000000000007";

const noSession = {
  autoRefreshToken: false,
  persistSession: false,
  detectSessionInUrl: false,
};

async function signIn(
  email: string,
): Promise<{ db: SupabaseClient; token: string }> {
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: noSession });
  const { data, error } = await db.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error || !data.session) {
    throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  }
  return { db, token: data.session.access_token };
}

/** Same construction as index.ts: no session, only the caller's bearer header. */
function headerClient(token: string): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: noSession,
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

/** True when the local Supabase API answers. Sign-in errors still fail the run. */
async function reachable(): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
      headers: { apikey: SUPABASE_ANON_KEY },
    });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

const ready = await reachable();
// CI sets REQUIRE_SUPABASE=1: there a down stack is a failure, not a skip.
const required = Deno.env.get("REQUIRE_SUPABASE") === "1";
if (!ready && required) {
  Deno.test("local Supabase is reachable (REQUIRE_SUPABASE=1)", () => {
    throw new Error(
      `local Supabase is not reachable at ${SUPABASE_URL}, and REQUIRE_SUPABASE=1 ` +
        "forbids skipping the integration tests.",
    );
  });
} else if (!ready) {
  console.warn(
    `tools.integration: local Supabase is not reachable at ${SUPABASE_URL}; ` +
      "skipping the integration tests. Run `pnpm db:start` to include them.",
  );
}

let lenaDb!: SupabaseClient;
let liamDb!: SupabaseClient;
let liamToken = "";
if (ready) {
  const lena = await signIn("landscaping.staff@crewhub.demo");
  const liam = await signIn("landscaping.manager@crewhub.demo");
  lenaDb = lena.db;
  liamDb = liam.db;
  liamToken = liam.token;
}

/** A test that needs the local stack: ignored (with the warning above) when it is down. */
function itest(name: string, fn: () => Promise<void>) {
  Deno.test({ name, ignore: !ready, fn });
}

Deno.test("toolDefs: the five read-only tools, nothing else", () => {
  assertEquals(toolDefs.map((t) => t.name).sort(), [
    "get_job",
    "get_job_margins",
    "get_pending_approvals",
    "list_jobs",
    "list_timesheets",
  ]);
});

itest("get_job_margins: lena (staff) gets 0 rows", async () => {
  const r = await runTool(lenaDb, "get_job_margins", {});
  assertEquals(r.count, 0);
  assertEquals(r.rows, []);
});

itest("get_job_margins: liam (manager) gets 6 rows", async () => {
  const r = await runTool(liamDb, "get_job_margins", {});
  assertEquals(r.count, 6);
  assertEquals(r.rows.length, 6);
});

itest(
  "get_job_margins over_budget_only returns only over-budget rows",
  async () => {
    const r = await runTool(liamDb, "get_job_margins", {
      over_budget_only: true,
    });
    assert(r.count <= 6);
    assert(
      (r.rows as { over_budget: boolean }[]).every((m) =>
        m.over_budget === true
      ),
    );
  },
);

itest("list_jobs: every row lena sees is in Landscaping", async () => {
  const r = await runTool(lenaDb, "list_jobs", {});
  assertEquals(r.count, 6);
  assert(
    (r.rows as { division_id: string }[]).every((j) =>
      j.division_id === LANDSCAPING
    ),
  );
});

itest("list_jobs status filter", async () => {
  const r = await runTool(lenaDb, "list_jobs", { status: "complete" });
  assert(r.count > 0);
  assert(
    (r.rows as { status: string }[]).every((j) => j.status === "complete"),
  );
});

itest("list_timesheets: lena sees only her own", async () => {
  const r = await runTool(lenaDb, "list_timesheets", {});
  assert(r.count > 0);
  assert((r.rows as { user_id: string }[]).every((t) => t.user_id === LENA_ID));
  assert(
    (r.rows as Record<string, unknown>[]).every((t) => !("hourly_rate" in t)),
    "tools never return pay rates",
  );
});

itest(
  "get_pending_approvals: liam gets lena's submitted rows, not his own (header client, as index.ts)",
  async () => {
    const r = await runTool(
      headerClient(liamToken),
      "get_pending_approvals",
      {},
    );
    const ids = (r.rows as { id: string }[]).map((t) => t.id).sort();
    assertEquals(ids, [
      "c0000000-0000-4000-8000-000000000013",
      "c0000000-0000-4000-8000-000000000017",
    ]);
    assertEquals(r.count, 2);
  },
);

itest("get_pending_approvals: lena (staff) has none", async () => {
  const r = await runTool(lenaDb, "get_pending_approvals", {});
  assertEquals(r.count, 0);
});

itest("get_job: lena sees a Landscaping job but not its money", async () => {
  const r = await runTool(lenaDb, "get_job", { id: LANDSCAPING_JOB });
  assertEquals(r.count, 1);
  assertEquals((r.rows[0] as { job_financials: unknown }).job_financials, null);
});

itest("get_job: liam sees the money on the same job", async () => {
  const r = await runTool(liamDb, "get_job", { id: LANDSCAPING_JOB });
  assertEquals(r.count, 1);
  const f =
    (r.rows[0] as { job_financials: { budget: number } | null }).job_financials;
  assert(f !== null && typeof f.budget === "number");
});

itest("get_job: lena cannot see a Carpentry job", async () => {
  const r = await runTool(lenaDb, "get_job", { id: CARPENTRY_JOB });
  assertEquals(r.count, 0);
});

itest("bad input is rejected before any query", async () => {
  await assertRejects(
    () => runTool(lenaDb, "get_job", { id: "1; drop table jobs" }),
    Error,
    "uuid",
  );
  await assertRejects(
    () => runTool(lenaDb, "list_jobs", { status: "bogus" }),
    Error,
    "status",
  );
  await assertRejects(
    () => runTool(lenaDb, "list_timesheets", { from: "yesterday" }),
    Error,
    "from",
  );
});

itest("an unknown tool name throws 'unknown tool'", async () => {
  await assertRejects(
    () => runTool(lenaDb, "drop_tables", {}),
    Error,
    "unknown tool",
  );
});

itest(
  "long text from the database reaches the model cut to 200 chars",
  async () => {
    // liam (manager) may rename jobs; any demo visitor with his password can.
    const { data: before, error: readError } = await liamDb
      .from("jobs").select("name").eq("id", LANDSCAPING_JOB).single();
    if (readError) throw readError;
    const { error: renameError } = await liamDb
      .from("jobs").update({ name: "x".repeat(5000) }).eq(
        "id",
        LANDSCAPING_JOB,
      );
    if (renameError) throw renameError;
    // Check, then always put the old name back before reporting a failure.
    let failure: unknown = null;
    try {
      const r = await runTool(lenaDb, "get_job", { id: LANDSCAPING_JOB });
      const name = (r.rows[0] as { name: string }).name;
      assert(name.length <= 201, `name has ${name.length} chars`);
      assertEquals(name, "x".repeat(200) + "…");
    } catch (e) {
      failure = e;
    }
    const { error: restoreError } = await liamDb
      .from("jobs").update({ name: before.name }).eq("id", LANDSCAPING_JOB);
    if (restoreError) throw restoreError;
    if (failure) throw failure;
  },
);

itest("list_jobs reports truncated: false below the row cap", async () => {
  const r = await runTool(lenaDb, "list_jobs", {});
  assertEquals(r.truncated, false);
});
