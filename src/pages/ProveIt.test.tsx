import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me } from '@/lib/session'
import ProveIt from './ProveIt'

type Res = {
  data: unknown
  error: { message: string; code?: string } | null
}

/**
 * A fake supabase-js client: each `from(table)` query resolves to the next result queued
 * for `table` (a single result is reused); `rpc` resolves to `rpc`.
 */
const h = vi.hoisted(() => {
  const state = {
    me: null as unknown,
    tables: {} as Record<string, Res | Res[]>,
    rpc: { data: null, error: null } as Res,
  }
  const next = (table: string): Res => {
    const queued = state.tables[table]
    if (!queued) return { data: [], error: null }
    return Array.isArray(queued) ? (queued.shift() as Res) : queued
  }
  const builder = (table: string) => {
    const b = {
      select: () => b,
      eq: () => b,
      in: () => b,
      limit: () => b,
      order: () => b,
      update: () => b,
      then: (ok: (r: Res) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(next(table)).then(ok, bad),
    }
    return b
  }
  const supabase = { from: vi.fn(builder), rpc: vi.fn(async () => state.rpc) }
  return { state, supabase }
})

vi.mock('@/lib/supabase', () => ({ supabase: h.supabase }))
vi.mock('@/lib/session', () => ({
  useMe: () => ({
    me: h.state.me,
    loading: false,
    error: null,
    signOut: vi.fn(),
  }),
}))

const lena: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  name: 'Lena Park',
  isAdmin: false,
  memberships: [
    {
      divisionId: 'd0000000-0000-4000-8000-000000000001',
      division: 'Landscaping',
      role: 'staff',
    },
  ],
}
const liam: Me = {
  ...lena,
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  name: 'Liam Ross',
  memberships: [{ ...lena.memberships[0], role: 'manager' }],
}
const ada: Me = { ...lena, name: 'Ada Grant', isAdmin: true, memberships: [] }

beforeEach(() => {
  h.supabase.rpc.mockClear()
  h.state.me = lena
  h.state.tables = {
    timesheets: {
      data: [{ id: 't1', division_id: 'd0000000-0000-4000-8000-000000000001' }],
      error: null,
    },
  }
  h.state.rpc = {
    data: null,
    error: { message: 'not a manager of this division', code: '42501' },
  }
})

async function runAll() {
  render(<ProveIt />)
  await userEvent.click(screen.getByRole('button', { name: 'Run all' }))
  await screen.findByRole('button', { name: 'Run all' })
}

test('every attempt shows Blocked, its detail and its policy', async () => {
  await runAll()
  const rows = within(
    screen.getByRole('list', { name: 'Attempts' }),
  ).getAllByRole('listitem')
  expect(rows).toHaveLength(4)
  for (const row of rows) expect(row).toHaveTextContent('Blocked')
  const approve = screen.getByRole('listitem', {
    name: 'Approve my own timesheet',
  })
  expect(approve).toHaveTextContent('not a manager of this division')
  expect(approve).toHaveTextContent(
    'approve_timesheet: only a manager of the division can approve',
  )
  expect(approve).not.toHaveTextContent('cannot review your own timesheet')
  expect(
    screen.getByRole('listitem', { name: 'Read job budgets' }),
  ).toHaveTextContent('0 rows')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a leak is shown loudly', async () => {
  h.state.tables.audit_log = { data: [{ id: 'a1' }], error: null }
  await runAll()
  expect(
    screen.getByRole('listitem', { name: 'Read the audit log' }),
  ).toHaveTextContent('Leaked1 row')
  expect(screen.getByRole('alert')).toHaveTextContent(
    '1 request was not blocked',
  )
})

test('no timesheets at all shows Skipped, not Blocked or Leaked', async () => {
  h.state.tables.timesheets = { data: [], error: null }
  await runAll()
  const approve = screen.getByRole('listitem', {
    name: 'Approve my own timesheet',
  })
  expect(approve).toHaveTextContent('Skipped — you have no timesheets')
  expect(approve).not.toHaveTextContent(/Blocked|Leaked/)
  expect(h.supabase.rpc).not.toHaveBeenCalled()
})

test('a manager refused for owning the timesheet sees the own-timesheet policy', async () => {
  h.state.me = liam
  h.state.rpc = {
    data: null,
    error: { message: 'cannot review your own timesheet', code: '42501' },
  }
  await runAll()
  const approve = screen.getByRole('listitem', {
    name: 'Approve my own timesheet',
  })
  expect(approve).toHaveTextContent('Blocked')
  expect(approve).toHaveTextContent(
    'Policy: approve_timesheet: cannot review your own timesheet',
  )
})

test('only an approved own row: still Blocked with the own-timesheet policy', async () => {
  h.state.me = liam
  h.state.tables.timesheets = {
    data: [
      {
        id: 't-approved',
        division_id: 'd0000000-0000-4000-8000-000000000001',
        status: 'approved',
      },
    ],
    error: null,
  }
  h.state.rpc = {
    data: null,
    error: { message: 'cannot review your own timesheet', code: '42501' },
  }
  await runAll()
  const approve = screen.getByRole('listitem', {
    name: 'Approve my own timesheet',
  })
  expect(approve).toHaveTextContent('Blocked')
  expect(approve).not.toHaveTextContent('Skipped')
  expect(approve).toHaveTextContent(
    'Policy: approve_timesheet: cannot review your own timesheet',
  )
  expect(h.supabase.rpc).toHaveBeenCalledWith('approve_timesheet', {
    p_id: 't-approved',
  })
})

test('the admin runs the write attempt and sees it Blocked', async () => {
  h.state.me = ada
  h.state.tables.jobs = [
    { data: [{ id: 'j1', name: 'Deck replacement' }], error: null },
    { data: [], error: null },
  ]
  await runAll()
  const rows = within(
    screen.getByRole('list', { name: 'Attempts' }),
  ).getAllByRole('listitem')
  expect(rows).toHaveLength(1)
  expect(rows[0]).toHaveAccessibleName('Edit a job as admin')
  expect(rows[0]).toHaveTextContent('Blocked')
  expect(rows[0]).toHaveTextContent('0 rows')
  expect(rows[0]).toHaveTextContent(
    'no admin write policies (read-only demo admin)',
  )
})

test('the intro says every row should be Blocked or Skipped', () => {
  render(<ProveIt />)
  expect(
    screen.getByText(/every row should come back Blocked or Skipped\./),
  ).toBeVisible()
})
