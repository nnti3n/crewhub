import type { SupabaseClient } from '@supabase/supabase-js'
import { DIVISION_IDS } from './access'
import type { Database } from './database.types'
import type { Me } from './session'

export type Db = SupabaseClient<Database>

/**
 * `blocked`: the database refused (0 rows or an error). `skipped`: the attempt could not be
 * tried for this user (nothing to test it on), so it is neither Blocked nor Leaked.
 * `policy`: set when the result shows which check refused, replacing `Attempt.policy`.
 */
export type AttemptResult = {
  blocked: boolean
  skipped?: true
  detail: string
  policy?: string
}

/**
 * One request that RLS (or an RPC check) must refuse. `run` sends it for real with the
 * signed-in user's token. Every attempt is read-only except `self-approve` (calls the RPC)
 * and `admin-write` (sets a job's name to its current value); both are expected to fail.
 */
export type Attempt = {
  id: string
  label: string
  policy: string
  run(db: Db, me: Me): Promise<AttemptResult>
}

type DbError = { message: string; code?: string }
type ReadResult = { data: unknown[] | null; error: DbError | null }

/** SQLSTATE insufficient_privilege: a missing grant or an RPC's own permission check. */
const PERMISSION_DENIED = '42501'

function plural(n: number): string {
  return `${n} ${n === 1 ? 'row' : 'rows'}`
}

/**
 * A permission error means blocked. Any other error (network, bad request) proves
 * nothing either way, so it is thrown and the row shows "Could not run", never Blocked.
 */
function judgeError(error: DbError): AttemptResult {
  if (error.code === PERMISSION_DENIED) {
    return { blocked: true, detail: error.message }
  }
  throw new Error(error.message)
}

/** 0 rows or a permission error means blocked; any row means leaked. */
function judgeRows(res: ReadResult): AttemptResult {
  if (res.error) return judgeError(res.error)
  const n = res.data?.length ?? 0
  return { blocked: n === 0, detail: plural(n) }
}

/** approve_timesheet's 42501 messages, mapped to the check that raised each one. */
const APPROVE_CHECKS: Record<string, string> = {
  'cannot review your own timesheet':
    'approve_timesheet: cannot review your own timesheet',
  'not a manager of this division':
    'approve_timesheet: only a manager of the division can approve',
}

function approvePolicy(message: string): string {
  return APPROVE_CHECKS[message] ?? `approve_timesheet: ${message}`
}

function skipped(detail: string): AttemptResult {
  return { blocked: false, skipped: true, detail }
}

export const attempts: Attempt[] = [
  {
    id: 'other-division-jobs',
    label: "Read another division's jobs",
    policy: 'jobs_read_own_divisions',
    async run(db, me) {
      const mine = new Set(me.memberships.map((m) => m.divisionId))
      const others = DIVISION_IDS.filter((id) => !mine.has(id))
      if (others.length === 0)
        return skipped('Skipped — you are in every division')
      return judgeRows(
        await db.from('jobs').select('id').in('division_id', others),
      )
    },
  },
  {
    id: 'read-budgets',
    label: 'Read job budgets',
    policy: 'job_financials_managers_only',
    async run(db) {
      return judgeRows(await db.from('job_financials').select('job_id'))
    },
  },
  {
    id: 'self-approve',
    label: 'Approve my own timesheet',
    policy: 'approve_timesheet: cannot review your own timesheet',
    async run(db, me) {
      // Only ever the user's own row; never create data to have something to test.
      // Any status works: approve_timesheet checks manager, then owner, and only then
      // status, so an own row is always refused with 42501 before the status check and
      // the call can never approve anything. Other visitors approving or deleting the
      // user's pending rows therefore never turn this check into Skipped.
      const own = await db
        .from('timesheets')
        .select('id, division_id')
        .eq('user_id', me.id)
        .order('work_date', { ascending: false })
        .order('id', { ascending: true })
      if (own.error) {
        throw new Error(`Could not find your timesheets: ${own.error.message}`)
      }
      // Prefer a division the user manages: there the ownership check is what refuses.
      const managed = new Set(
        me.memberships
          .filter((m) => m.role === 'manager')
          .map((m) => m.divisionId),
      )
      const pick =
        own.data.find((t) => managed.has(t.division_id)) ?? own.data[0]
      if (!pick) return skipped('Skipped — you have no timesheets')
      const { error } = await db.rpc('approve_timesheet', { p_id: pick.id })
      if (error) {
        return { ...judgeError(error), policy: approvePolicy(error.message) }
      }
      return {
        blocked: false,
        detail: 'The database approved your own timesheet. This is a bug.',
      }
    },
  },
  {
    id: 'read-audit',
    label: 'Read the audit log',
    policy: 'audit_log_managers_read_division',
    async run(db) {
      return judgeRows(await db.from('audit_log').select('id'))
    },
  },
  {
    id: 'admin-write',
    label: 'Edit a job as admin',
    policy: 'no admin write policies (read-only demo admin)',
    async run(db) {
      const found = await db
        .from('jobs')
        .select('id, name')
        .order('id', { ascending: true })
        .limit(1)
      if (found.error) {
        throw new Error(`Could not find a job: ${found.error.message}`)
      }
      const job = found.data[0]
      if (!job) throw new Error('Could not find a job to test on')
      // The current name: even if the update got through, it would change nothing.
      return judgeRows(
        await db
          .from('jobs')
          .update({ name: job.name })
          .eq('id', job.id)
          .select('id'),
      )
    },
  },
]

/** Staff in every division they belong to, and in at least one. */
function isStaffOnly(me: Me): boolean {
  return (
    !me.isAdmin &&
    me.memberships.length > 0 &&
    me.memberships.every((m) => m.role === 'staff')
  )
}

/**
 * The attempts that must be blocked for this user. The admin reads everything and has no
 * timesheets, so only the write applies. Budgets and the audit log are blocked only for
 * staff-only users: a manager (also a mixed manager + staff user) legitimately reads some.
 */
export function attemptsFor(me: Me): Attempt[] {
  if (me.isAdmin) return attempts.filter((a) => a.id === 'admin-write')
  const staffOnly = isStaffOnly(me)
  return attempts.filter((a) => {
    if (a.id === 'admin-write') return false
    if (a.id === 'read-budgets' || a.id === 'read-audit') return staffOnly
    return true
  })
}
