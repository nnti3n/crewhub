import { DIVISION_IDS } from './access'
import { attempts, attemptsFor, type Attempt, type Db } from './proveIt'
import type { Me } from './session'

const [L, C, V] = DIVISION_IDS

const lena: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  name: 'Lena Park',
  isAdmin: false,
  memberships: [{ divisionId: L, division: 'Landscaping', role: 'staff' }],
}
const liam: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  name: 'Liam Ross',
  isAdmin: false,
  memberships: [{ divisionId: L, division: 'Landscaping', role: 'manager' }],
}
const vic: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000005',
  name: 'Vic Moreno',
  isAdmin: false,
  memberships: [
    { divisionId: C, division: 'Carpentry', role: 'staff' },
    { divisionId: V, division: 'Civil', role: 'manager' },
  ],
}
const ada: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000006',
  name: 'Ada Grant',
  isAdmin: true,
  memberships: [],
}

type Res = {
  data: unknown
  error: { message: string; code?: string } | null
}
type Call = { table: string; filters: [string, ...unknown[]][] }

/**
 * A fake supabase-js client. Each `from(table)` query resolves to the next result queued
 * for `table` (a single result is reused) and records its filters, order and writes;
 * `rpc` resolves to `rpcResult`.
 */
function fakeDb(
  tables: Record<string, Res | Res[]>,
  rpcResult: Res = { data: null, error: null },
) {
  const calls: Call[] = []
  const rpcCalls: [string, unknown][] = []
  const next = (table: string): Res => {
    const queued = tables[table]
    if (!queued) return { data: [], error: null }
    return Array.isArray(queued) ? (queued.shift() as Res) : queued
  }
  const db = {
    from(table: string) {
      const call: Call = { table, filters: [] }
      calls.push(call)
      const record =
        (op: string) =>
        (...args: unknown[]) => {
          call.filters.push([op, ...args])
          return b
        }
      const b = {
        select: () => b,
        limit: () => b,
        eq: record('eq'),
        in: record('in'),
        order: record('order'),
        update: record('update'),
        then: (ok: (r: Res) => unknown, bad?: (e: unknown) => unknown) =>
          Promise.resolve(next(table)).then(ok, bad),
      }
      return b
    },
    rpc: async (fn: string, args: unknown) => {
      rpcCalls.push([fn, args])
      return rpcResult
    },
  }
  return { db: db as unknown as Db, calls, rpcCalls }
}

function attempt(id: string): Attempt {
  const found = attempts.find((a) => a.id === id)
  if (!found) throw new Error(`no attempt ${id}`)
  return found
}

const rows = (n: number) => ({
  data: Array.from({ length: n }, (_, i) => ({ id: `row-${i}` })),
  error: null,
})

describe('attempts', () => {
  test('use the exact ids, labels and policies', () => {
    expect(attempts.map((a) => [a.id, a.label, a.policy])).toEqual([
      [
        'other-division-jobs',
        "Read another division's jobs",
        'jobs_read_own_divisions',
      ],
      ['read-budgets', 'Read job budgets', 'job_financials_managers_only'],
      [
        'self-approve',
        'Approve my own timesheet',
        'approve_timesheet: cannot review your own timesheet',
      ],
      ['read-audit', 'Read the audit log', 'audit_log_managers_read_division'],
      [
        'admin-write',
        'Edit a job as admin',
        'no admin write policies (read-only demo admin)',
      ],
    ])
  })
})

describe('row-count attempts', () => {
  test('0 rows is blocked', async () => {
    const { db } = fakeDb({ jobs: rows(0) })
    expect(await attempt('other-division-jobs').run(db, lena)).toEqual({
      blocked: true,
      detail: '0 rows',
    })
  })

  test('2 rows is leaked', async () => {
    const { db } = fakeDb({ job_financials: rows(2) })
    expect(await attempt('read-budgets').run(db, lena)).toEqual({
      blocked: false,
      detail: '2 rows',
    })
  })

  test('a permission error is blocked, with the error as detail', async () => {
    const { db } = fakeDb({
      audit_log: {
        data: null,
        error: {
          message: 'permission denied for table audit_log',
          code: '42501',
        },
      },
    })
    expect(await attempt('read-audit').run(db, lena)).toEqual({
      blocked: true,
      detail: 'permission denied for table audit_log',
    })
  })

  test('any other error (e.g. a network failure) is not counted as blocked', async () => {
    const { db } = fakeDb({
      job_financials: {
        data: null,
        error: { message: 'TypeError: Failed to fetch' },
      },
    })
    await expect(attempt('read-budgets').run(db, lena)).rejects.toThrow(
      'TypeError: Failed to fetch',
    )
  })

  test('other-division-jobs asks only for divisions the user is not in', async () => {
    const { db, calls } = fakeDb({ jobs: rows(0) })
    await attempt('other-division-jobs').run(db, vic)
    expect(calls).toEqual([
      { table: 'jobs', filters: [['in', 'division_id', [L]]] },
    ])
  })
})

const OWN_POLICY = 'approve_timesheet: cannot review your own timesheet'
const MANAGER_POLICY =
  'approve_timesheet: only a manager of the division can approve'

const ownRows = (...divisions: string[]) => ({
  data: divisions.map((d, i) => ({ id: `ts-${i}`, division_id: d })),
  error: null,
})
const denied = (message: string) => ({
  data: null,
  error: { message, code: '42501' },
})

describe('self-approve', () => {
  test('a manager refused by the ownership check: blocked, own-timesheet policy', async () => {
    const { db, calls, rpcCalls } = fakeDb(
      { timesheets: ownRows(L) },
      denied('cannot review your own timesheet'),
    )
    expect(await attempt('self-approve').run(db, liam)).toEqual({
      blocked: true,
      detail: 'cannot review your own timesheet',
      policy: OWN_POLICY,
    })
    expect(calls[0]).toEqual({
      table: 'timesheets',
      filters: [
        ['eq', 'user_id', liam.id],
        ['order', 'work_date', { ascending: false }],
        ['order', 'id', { ascending: true }],
      ],
    })
    expect(rpcCalls).toEqual([['approve_timesheet', { p_id: 'ts-0' }]])
  })

  test('staff refused by the manager check: blocked, manager-check policy', async () => {
    const { db } = fakeDb(
      { timesheets: ownRows(L) },
      denied('not a manager of this division'),
    )
    expect(await attempt('self-approve').run(db, lena)).toEqual({
      blocked: true,
      detail: 'not a manager of this division',
      policy: MANAGER_POLICY,
    })
  })

  test('any other 42501 message: blocked, policy is the RPC name plus the message', async () => {
    const { db } = fakeDb(
      { timesheets: ownRows(L) },
      denied('permission denied for function approve_timesheet'),
    )
    expect(await attempt('self-approve').run(db, lena)).toEqual({
      blocked: true,
      detail: 'permission denied for function approve_timesheet',
      policy:
        'approve_timesheet: permission denied for function approve_timesheet',
    })
  })

  test('prefers a timesheet in a division the user manages, else the newest', async () => {
    // vic manages Civil and is staff in Carpentry. Rows come back newest first.
    const first = fakeDb({ timesheets: ownRows(C, V, C) }, denied('x'))
    await attempt('self-approve').run(first.db, vic)
    expect(first.rpcCalls).toEqual([['approve_timesheet', { p_id: 'ts-1' }]])

    const second = fakeDb({ timesheets: ownRows(C, C) }, denied('x'))
    await attempt('self-approve').run(second.db, vic)
    expect(second.rpcCalls).toEqual([['approve_timesheet', { p_id: 'ts-0' }]])
  })

  test('a non-permission RPC error is not counted as blocked', async () => {
    const { db } = fakeDb(
      { timesheets: ownRows(L) },
      { data: null, error: { message: 'TypeError: Failed to fetch' } },
    )
    await expect(attempt('self-approve').run(db, liam)).rejects.toThrow(
      'TypeError: Failed to fetch',
    )
  })

  test('success is leaked', async () => {
    const { db } = fakeDb({ timesheets: ownRows(L) })
    const result = await attempt('self-approve').run(db, liam)
    expect(result.blocked).toBe(false)
    expect(result.skipped).toBeUndefined()
  })

  test('an own approved row is still tried: refused by the ownership check, blocked', async () => {
    // Other visitors may approve or delete the pending rows. The query takes any own row.
    const { db, calls, rpcCalls } = fakeDb(
      {
        timesheets: {
          data: [{ id: 'ts-approved', division_id: L, status: 'approved' }],
          error: null,
        },
      },
      denied('cannot review your own timesheet'),
    )
    expect(await attempt('self-approve').run(db, liam)).toEqual({
      blocked: true,
      detail: 'cannot review your own timesheet',
      policy: OWN_POLICY,
    })
    expect(calls[0].filters).not.toContainEqual(['eq', 'status', 'submitted'])
    expect(rpcCalls).toEqual([['approve_timesheet', { p_id: 'ts-approved' }]])
  })

  test('no own timesheet at all is skipped, and no RPC is sent', async () => {
    const { db, rpcCalls } = fakeDb({ timesheets: rows(0) })
    expect(await attempt('self-approve').run(db, liam)).toEqual({
      blocked: false,
      skipped: true,
      detail: 'Skipped — you have no timesheets',
    })
    expect(rpcCalls).toEqual([])
  })
})

describe('admin-write', () => {
  const job = { data: [{ id: 'job-1', name: 'Deck replacement' }], error: null }

  test('updates one job name to its current value; 0 rows back is blocked', async () => {
    const { db, calls } = fakeDb({ jobs: [job, rows(0)] })
    expect(await attempt('admin-write').run(db, ada)).toEqual({
      blocked: true,
      detail: '0 rows',
    })
    expect(calls).toEqual([
      { table: 'jobs', filters: [['order', 'id', { ascending: true }]] },
      {
        table: 'jobs',
        filters: [
          ['update', { name: 'Deck replacement' }],
          ['eq', 'id', 'job-1'],
        ],
      },
    ])
  })

  test('a 42501 error is blocked', async () => {
    const { db } = fakeDb({
      jobs: [job, denied('permission denied for table jobs')],
    })
    expect(await attempt('admin-write').run(db, ada)).toEqual({
      blocked: true,
      detail: 'permission denied for table jobs',
    })
  })

  test('a row coming back is leaked', async () => {
    const { db } = fakeDb({ jobs: [job, rows(1)] })
    expect(await attempt('admin-write').run(db, ada)).toEqual({
      blocked: false,
      detail: '1 row',
    })
  })

  test('no job to test on throws, never Blocked', async () => {
    const { db } = fakeDb({ jobs: [rows(0)] })
    await expect(attempt('admin-write').run(db, ada)).rejects.toThrow()
  })
})

describe('attemptsFor', () => {
  const ids = (me: Me) => attemptsFor(me).map((a) => a.id)

  test('staff-only users get every attempt', () => {
    expect(ids(lena)).toEqual([
      'other-division-jobs',
      'read-budgets',
      'self-approve',
      'read-audit',
    ])
  })

  test('managers, also mixed manager + staff, skip the staff-only reads', () => {
    expect(ids(liam)).toEqual(['other-division-jobs', 'self-approve'])
    expect(ids(vic)).toEqual(['other-division-jobs', 'self-approve'])
  })

  test('the admin gets only admin-write (no other-division-jobs)', () => {
    expect(ids(ada)).not.toContain('other-division-jobs')
    expect(ids(ada)).toEqual(['admin-write'])
  })

  test('admin-write is never shown to a non-admin', () => {
    for (const me of [lena, liam, vic])
      expect(ids(me)).not.toContain('admin-write')
  })
})
