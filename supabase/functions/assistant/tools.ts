// Read-only tools for the assistant. Every query goes through the caller's
// Supabase client (their JWT), so RLS decides what each tool returns: staff
// get no money rows, nobody sees another division. There is no raw SQL tool.
// Inputs come from the model, so each one is checked before any query.
import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";

export const MAX_ROWS = 50;
// Text in rows can be written by any demo visitor (e.g. a 5,000-char job
// name). Every result is re-sent on each later model call, so long text
// would raise every visitor's AI cost. Cut strings and cap the whole result.
export const MAX_STRING = 200;
export const MAX_RESULT_BYTES = 16 * 1024;

const JOB_STATUSES = ["quoted", "active", "complete"] as const;
const TIMESHEET_STATUSES = ["submitted", "approved", "rejected"] as const;

export const toolDefs: Anthropic.Tool[] = [
  {
    name: "list_jobs",
    description:
      "List jobs the user can see (newest first, at most 50): name, client, suburb, status, division.",
    input_schema: {
      type: "object",
      properties: {
        status: { type: "string", enum: [...JOB_STATUSES] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_job_margins",
    description:
      "Budget, contract value, labour cost, materials cost, margin and over_budget flag per job. Managers only: returns no rows for staff.",
    input_schema: {
      type: "object",
      properties: {
        over_budget_only: {
          type: "boolean",
          description: "Only jobs whose costs are above budget.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_timesheets",
    description:
      "List timesheets the user can see (newest work_date first, at most 50). Staff see only their own; managers see their divisions.",
    input_schema: {
      type: "object",
      properties: {
        status: { type: "string", enum: [...TIMESHEET_STATUSES] },
        from: {
          type: "string",
          description: "Earliest work_date, YYYY-MM-DD.",
        },
        to: { type: "string", description: "Latest work_date, YYYY-MM-DD." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_pending_approvals",
    description:
      "Submitted timesheets the user could approve or reject: other people's timesheets in divisions where the user is a manager.",
    input_schema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_job",
    description:
      "One job by id, with its division and, for managers, its budget and contract value (job_financials is null for staff).",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Job id (uuid)." } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

type Input = Record<string, unknown>;
export type ToolResult = {
  rows: unknown[];
  count: number;
  /** true when rows were left out: the row cap was hit or the size cap cut rows. */
  truncated: boolean;
};

function asInput(input: unknown): Input {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new Error("tool input must be an object");
  }
  return input as Input;
}

function optEnum<T extends string>(
  v: unknown,
  name: string,
  allowed: readonly T[],
): T | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !allowed.includes(v as T)) {
    throw new Error(`${name} must be one of ${allowed.join(", ")}`);
  }
  return v as T;
}

function optBool(v: unknown, name: string): boolean {
  if (v === undefined || v === null) return false;
  if (typeof v !== "boolean") throw new Error(`${name} must be a boolean`);
  return v;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function optDate(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !DATE.test(v) || isNaN(Date.parse(v))) {
    throw new Error(`${name} must be a date as YYYY-MM-DD`);
  }
  return v;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function reqUuid(v: unknown, name: string): string {
  if (typeof v !== "string" || !UUID.test(v)) {
    throw new Error(`${name} must be a uuid`);
  }
  return v;
}

function clip(v: unknown): unknown {
  if (typeof v === "string") {
    return v.length > MAX_STRING ? v.slice(0, MAX_STRING) + "…" : v;
  }
  if (Array.isArray(v)) return v.map(clip);
  if (v !== null && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, clip(x)]),
    );
  }
  return v;
}

const encoder = new TextEncoder();

/**
 * Cuts long strings, then drops trailing rows until the result, serialized
 * as the loop sends it ({count, truncated, rows}), fits in MAX_RESULT_BYTES.
 */
export function shapeResult(rows: unknown[], rowCapHit: boolean): ToolResult {
  const kept = rows.map(clip);
  let truncated = rowCapHit;
  // Measured with truncated: false, the longer spelling, so the real
  // payload is never larger than what was measured.
  const size = () =>
    encoder.encode(
      JSON.stringify({ count: kept.length, truncated: false, rows: kept }),
    ).length;
  while (kept.length > 0 && size() > MAX_RESULT_BYTES) {
    kept.pop();
    truncated = true;
  }
  return { rows: kept, count: kept.length, truncated };
}

function result(
  data: unknown[] | null,
  error: { message: string } | null,
): ToolResult {
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  return shapeResult(rows, rows.length >= MAX_ROWS);
}

// Pay rates are left out on purpose: the tools never return hourly_rate.
const TIMESHEET_COLUMNS =
  "id, work_date, hours, status, note, reviewed_at, user_id, job_id, division_id, " +
  "person:profiles!timesheets_user_id_fkey(full_name), job:jobs(name)";

export async function runTool(
  db: SupabaseClient,
  name: string,
  input: unknown,
): Promise<ToolResult> {
  switch (name) {
    case "list_jobs": {
      const i = asInput(input);
      const status = optEnum(i.status, "status", JOB_STATUSES);
      let q = db
        .from("jobs")
        .select(
          "id, name, client_name, site_suburb, status, created_at, division_id, division:divisions(name)",
        );
      if (status) q = q.eq("status", status);
      const { data, error } = await q
        .order("created_at", { ascending: false })
        .limit(MAX_ROWS);
      return result(data, error);
    }

    case "get_job_margins": {
      const i = asInput(input);
      const overOnly = optBool(i.over_budget_only, "over_budget_only");
      let q = db.from("job_margins").select("*");
      if (overOnly) q = q.eq("over_budget", true);
      const { data, error } = await q.order("job_name").limit(MAX_ROWS);
      return result(data, error);
    }

    case "list_timesheets": {
      const i = asInput(input);
      const status = optEnum(i.status, "status", TIMESHEET_STATUSES);
      const from = optDate(i.from, "from");
      const to = optDate(i.to, "to");
      let q = db.from("timesheets").select(TIMESHEET_COLUMNS);
      if (status) q = q.eq("status", status);
      if (from) q = q.gte("work_date", from);
      if (to) q = q.lte("work_date", to);
      const { data, error } = await q
        .order("work_date", { ascending: false })
        .limit(MAX_ROWS);
      return result(data, error);
    }

    case "get_pending_approvals": {
      asInput(input);
      // RLS already limits rows to the user's own timesheets (staff
      // divisions) and the whole team's (manager divisions). Dropping the
      // user's own rows leaves exactly what they may review.
      const { data: auth, error: authError } = await db.auth.getUser();
      if (authError || !auth.user) throw new Error("not signed in");
      const { data, error } = await db
        .from("timesheets")
        .select(TIMESHEET_COLUMNS)
        .eq("status", "submitted")
        .neq("user_id", auth.user.id)
        .order("work_date", { ascending: true })
        .limit(MAX_ROWS);
      return result(data, error);
    }

    case "get_job": {
      const i = asInput(input);
      const id = reqUuid(i.id, "id");
      const { data, error } = await db
        .from("jobs")
        .select(
          "id, name, client_name, site_suburb, status, created_at, division_id, division:divisions(name), job_financials(budget, contract_value)",
        )
        .eq("id", id)
        .limit(1);
      return result(data, error);
    }

    default:
      throw new Error("unknown tool");
  }
}
