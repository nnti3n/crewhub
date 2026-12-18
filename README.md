# CrewHub

Personal side project. All companies, people and data are fictional.

CrewHub is a small operations hub for a made-up trades business, "Ridgeline Building Group", with three divisions: Landscaping, Carpentry and Civil. Crew log timesheets, managers approve them and see job margins, and an AI assistant answers questions about the data. The point is the access model. Postgres row-level security (RLS) decides who sees what, by division and by role, and the assistant is bound by the same rules because it queries with the caller's own JWT.

Stack: Vite, React, TypeScript, Tailwind, shadcn/ui, TanStack Query. Supabase for Postgres, Auth, an Edge Function (Deno) and pg_cron. Claude API for the assistant.

**Live demo:** https://crewhub-ops.vercel.app

![Sign-in page with one-click demo accounts](docs/screenshots/sign-in.png)

## Demo accounts

Every account uses the password `crewhub-demo-2026`. The sign-in page has a button for each one. Sign-up is off.

| Button                          | Person | Email                              | Access                                                       |
| ------------------------------- | ------ | ---------------------------------- | ------------------------------------------------------------ |
| Landscaping staff               | Lena   | `landscaping.staff@crewhub.demo`   | Landscaping jobs, own timesheets, no money                   |
| Landscaping manager             | Liam   | `landscaping.manager@crewhub.demo` | Landscaping jobs, budgets, margins, approvals, audit log     |
| Carpentry staff                 | Cara   | `carpentry.staff@crewhub.demo`     | Carpentry jobs, own timesheets, no money                     |
| Carpentry manager               | Cole   | `carpentry.manager@crewhub.demo`   | Same as Liam, for Carpentry                                  |
| Civil manager + Carpentry staff | Vic    | `civil.manager@crewhub.demo`       | Manager in Civil, staff in Carpentry (one user, two roles)   |
| Admin (read-only)               | Ada    | `admin@crewhub.demo`               | Reads all three divisions. Has no write policy on any table. |

Visitors can edit data and even change demo passwords, so `private.reset_demo_data()` runs every hour (pg_cron job `reset-demo`, `0 * * * *`). It restores all business data and the demo credentials in place, and it re-seeds three audit rows (one per division) so the audit log is never empty. It first sets the six demo emails to null, then upserts them. A visitor who swaps two demo emails cannot break the reset on the unique email index.

## How access works

Every request goes through three questions:

1. Is the caller the demo admin? Then they can read everything and write nothing.
2. Is `row.division_id` one of the caller's divisions? If not, they get 0 rows.
3. Is the caller a manager of that division? Managers see money, materials, all timesheets and the audit log. Staff see jobs and their own timesheets.

`division_id` is stored on every child row, so no policy on a child table needs a join (the `profiles` policy is the one that uses a subquery). A trigger keeps it equal to the parent job's division, and another trigger blocks changing a job's division.

| Table                                 | Staff                                  | Manager                                          | Admin | Policies (`supabase/migrations/20261216000300_access.sql`)                             |
| ------------------------------------- | -------------------------------------- | ------------------------------------------------ | ----- | -------------------------------------------------------------------------------------- |
| divisions, profiles, division_members | shared divisions                       | shared divisions                                 | all   | `divisions_read_own_divisions`, `profiles_read_shared_divisions`, `*_admin_read`       |
| jobs                                  | read                                   | read, insert, update                             | read  | `jobs_read_own_divisions`, `jobs_managers_insert`, `jobs_managers_update`              |
| job_financials                        | none                                   | read, insert, update                             | read  | `job_financials_managers_only`                                                         |
| materials                             | none                                   | read, insert, update, delete                     | read  | `materials_managers_only`                                                              |
| member_rates (pay rates)              | own row and own timesheets             | rates in own divisions                           | read  | `member_rates_read_own`, `member_rates_managers_read_division` (migration 000400)      |
| timesheets                            | read own; insert own; edit own pending | read division; approve or reject through the RPC | read  | `timesheets_staff_read_own`, `timesheets_managers_read_division`, `timesheets_staff_*` |
| job_margins (view)                    | 0 rows                                 | read                                             | read  | `security_invoker = true`, see below                                                   |
| audit_log                             | none                                   | own divisions                                    | read  | `audit_log_managers_read_division`                                                     |
| ai_usage                              | none                                   | none                                             | read  | `ai_usage_admin_read`                                                                  |

![Jobs as Liam, a manager: budgets and margins are visible](docs/screenshots/jobs-liam-manager.png)
![Jobs as Lena, staff: the same division, no money](docs/screenshots/jobs-lena-staff.png)
![Jobs as Liam on a 375 px phone](docs/screenshots/jobs-phone.png)

Design decisions:

- **Helpers are `security definer` in schema `private`.** `private.is_admin()`, `member_division_ids()` and `manager_division_ids()` read `profiles` and `division_members` without RLS. A policy on `division_members` that queried `division_members` would recurse. The helpers break that loop. They are `stable` with `set search_path = ''`. The `private` schema is not exposed by the API. Policies call them as `(select private.fn())`, so Postgres evaluates each once per statement.
- **Roles are read at query time, not from JWT claims.** A custom-claims hook would put the role in the token. That is faster per request, but a demoted manager keeps manager access until the token expires. Reading `division_members` on every query means a role change applies at once. The cost is a few indexed lookups per statement.
- **Pay rates are in a manager-only table.** The first version had `division_members.hourly_rate`, which any coworker could read. A rate is money, so migration `20261216000400_member_rates.sql` moved it to `member_rates`. A trigger copies the rate onto each timesheet. Staff see only their own `member_rates` row and their own timesheets.
- **Approvals go through RPCs.** `approve_timesheet` and `reject_timesheet` check that the caller manages the division, is not the timesheet's owner, and the row is still `submitted`. A guard trigger blocks direct changes to `status`, `reviewed_by`, `hourly_rate` and the other review fields, unless the RPC has set a transaction-local flag. Clients cannot set that flag.
- **Defaults are tightened, not closed.** Functions created by `postgres` get no PUBLIC execute (migration 000400). Supabase still grants new `public` functions to `anon` and `authenticated`, so each RPC revokes explicitly and grants back only what it needs (`approve_timesheet`, `consume_ai_quota`). `TRUNCATE` is revoked from `anon` and `authenticated`, because it skips RLS. Every policy is `to authenticated`, so `anon` reads 0 rows.

The **Prove it** page runs the attacks live. Each check is a real query sent with the signed-in user's token. It shows the policy that refused it. There are five checks. Each user gets the ones that must fail for them: staff get four (other division's jobs, job budgets, approve own timesheet, read the audit log), managers get two (other division's jobs, approve own timesheet), and the admin gets one (edit a job). For the approval, the policy text comes from the database error. Every other check returns 0 rows, and the page names the policy that hid them.

![Prove it as Lena after Run all: four blocked](docs/screenshots/prove-it-lena.png)

## The AI assistant

The assistant is the Edge Function `supabase/functions/assistant/`. It calls Claude with five typed, read-only tools: `list_jobs`, `get_job_margins`, `list_timesheets`, `get_pending_approvals`, `get_job`. There is no SQL tool.

- **Same JWT.** The function builds its Supabase client from the caller's `Authorization` header. Tool queries run under the same RLS as the browser. Asking "which jobs are over budget?" as staff returns nothing, because staff cannot read `job_financials`. Job names are editable by managers, so text that reaches the model is untrusted. A prompt injection can still only read what that user can read, and it cannot write.
- **The service-role key never reads business data.** It only calls the quota RPC and keys the IP hash below. `consume_ai_quota` is executable by `service_role` only.
- **Quota.** 15 questions per IP per day and 300 per day for everyone, counted by calendar day in `Australia/Brisbane`. The check runs before the model call. A conditional upsert takes the slot under a row lock, so parallel calls cannot both take the last one. The visitor IP is `cf-connecting-ip`, else the first `x-forwarded-for` entry (`true-client-ip` is never read, as clients can set it). Visitor IPs are stored as HMAC-SHA256, keyed with the service-role key, so `ai_usage` holds no raw address.
- **Bounds.** `max_tokens` 1024. At most 4 tool rounds, and the final call sends `tool_choice: none`. Each tool returns at most 50 rows. Strings are cut to 200 characters and a result to 16 KB. Questions are capped at 500 characters.
- **Model.** `ANTHROPIC_MODEL`, default `claude-haiku-5-5`. The model key lives only in Supabase function secrets. The function can call Claude directly with `ANTHROPIC_API_KEY`, or through OpenRouter's Anthropic-compatible endpoint with `LLM_AUTH_TOKEN` (optional `LLM_BASE_URL`, default `https://openrouter.ai/api`; the default model is then `anthropic/claude-haiku-5.5`). If both keys are set, OpenRouter is used. `ANTHROPIC_MODEL` must use the id format of the active path (`claude-haiku-5-5` direct, `anthropic/claude-haiku-5.5` on OpenRouter).

The screenshots do not include the assistant, because the local build had no model key. The Deno tests run the tool layer and loop with the model mocked.

## One hard problem: margins without leaking money

Managers need a per-job margin: contract value minus approved labour minus materials. Staff must never see any of it. The obvious solution is a view over `jobs`, `job_financials`, `timesheets` and `materials`. That is the leak. A normal Postgres view runs with the privileges of its owner, here `postgres`, which bypasses RLS. Grant `select` on it to `authenticated` and every staff user can read every division's budgets, whatever the table policies say.

The fix has two parts. First, the money lives in its own table, `job_financials`, with manager-only policies, instead of being columns on `jobs` that I would have to hide. Second, `job_margins` is created `with (security_invoker = true)`, so the view runs as the caller and every underlying table applies its own policies. It inner-joins `job_financials`, so staff get 0 rows. Managers can read every approved timesheet and material in their division, so their totals are complete. The invoker policies also call the `private` helpers, which is why those must be `security definer`: the `division_members` policy calls `member_division_ids()`, which reads `division_members`, so without it the policy would recurse. `03_access.test.sql` asserts the view is `security_invoker`, and checks 0 rows for staff and correct rows for managers.

## Tests

| Command                       | What it runs                                                                                                                                            | Count                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `pnpm db:test`                | pgTAP against local Postgres: schema, hourly reset, per-identity access on every table, view and RPC, approvals, quota                                  | 281 tests in 5 files    |
| `pnpm test`                   | Vitest, frontend logic and pages with a mocked client                                                                                                   | 87 tests in 10 files    |
| `pnpm test:functions`         | Deno, assistant tool layer, loop limits, handler, prompt, and tool queries against local Supabase (the integration tests are skipped if it is not up)   | 58 tests                |
| `pnpm e2e`                    | Playwright smoke test as lena, liam, vic and ada at 375, 768 and 1280 px: banner, job count, money shown or hidden, no sideways scroll, prove-it blocks | 15 tests (5 x 3 widths) |
| `pnpm typecheck`, `pnpm lint` | TypeScript and ESLint                                                                                                                                   | clean                   |

pgTAP tests impersonate each demo identity (`set local role authenticated` plus the JWT claims) and assert what it can and cannot select, insert, update and delete, including cross-division attempts, staff reading money, self-approval and admin writes. CI (`.github/workflows/ci.yml`) runs all of the above against a local Supabase stack, with e2e at 375 and 1280 px only.

A daily workflow (`.github/workflows/keep-alive.yml`) reads the REST API so the free Supabase project does not pause. GitHub disables scheduled workflows after 60 days without repository activity, so push a commit now and then.

## Run locally

You need Node 23, pnpm, Docker and Deno (for the function tests). The Supabase CLI is a dev dependency.

```sh
pnpm install
pnpm db:start        # local Supabase in Docker
pnpm db:reset        # applies migrations/ and seed.sql
cp .env.example .env.local
pnpm supabase status -o env   # copy ANON_KEY into VITE_SUPABASE_ANON_KEY in .env.local
pnpm dev
```

To try the assistant locally, serve the function with a key of your own. Use `LLM_AUTH_TOKEN=<openrouter key>` instead of `ANTHROPIC_API_KEY` to go through OpenRouter:

```sh
echo 'ANTHROPIC_API_KEY=sk-ant-...' > supabase/functions/.env
pnpm supabase functions serve assistant --env-file supabase/functions/.env
```

Schema changes are always new files in `supabase/migrations/`. After one, run `pnpm db:reset` and `pnpm gen:types`.

## Not built

Real sign-up, AI write actions (a possible next step: the assistant proposes "approve timesheet X" and a manager confirms), accounting or payment integrations, multi-tenancy.
