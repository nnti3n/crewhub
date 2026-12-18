import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { Toaster } from '@/components/ui/sonner'
import type { Me } from '@/lib/session'
import AuditLog from './AuditLog'
import Timesheets from './Timesheets'

type Row = Record<string, unknown>
type Result = { data: unknown; error: unknown; status: number }

/**
 * A fake supabase-js client. `from(table)` returns a chainable builder that applies
 * `eq` / `in` filters to `h.tables[table]`, so each hook gets only the rows its own
 * filters select. Writes are recorded in `h.writes` and applied to the matched rows;
 * `update().select()` returns those rows. `rpc` returns `h.rpcResult`.
 */
const h = vi.hoisted(() => {
  const state = {
    me: null as unknown,
    tables: {} as Record<string, Row[]>,
    writes: [] as { table: string; op: string; values: unknown }[],
    rpcResult: { data: null, error: null, status: 204 } as Result,
    /** Simulates RLS filtering an UPDATE silently: 0 rows come back, nothing changes. */
    updateMatchesNone: false,
  }
  const builder = (table: string) => {
    let rows = [...(state.tables[table] ?? [])]
    let write: { op: 'insert' | 'update'; values: unknown } | null = null
    // Like PostgREST: an insert without select returns no body; an update with select
    // returns the rows it changed (after the filters), with the new values applied.
    const resolve = (): Result => {
      if (write?.op === 'insert')
        return { data: null, error: null, status: 201 }
      if (write?.op === 'update') {
        if (state.updateMatchesNone)
          return { data: [], error: null, status: 200 }
        for (const r of rows) Object.assign(r, write.values)
        return { data: rows, error: null, status: 200 }
      }
      return { data: rows, error: null, status: 200 }
    }
    const b = {
      select: () => b,
      order: () => b,
      limit: () => b,
      eq: (col: string, v: unknown) => {
        rows = rows.filter((r) => r[col] === v)
        return b
      },
      in: (col: string, vs: unknown[]) => {
        rows = rows.filter((r) => vs.includes(r[col]))
        return b
      },
      insert: (values: unknown) => {
        state.writes.push({ table, op: 'insert', values })
        write = { op: 'insert', values }
        return b
      },
      update: (values: unknown) => {
        state.writes.push({ table, op: 'update', values })
        write = { op: 'update', values }
        return b
      },
      then: (ok: (v: Result) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve().then(resolve).then(ok, bad),
    }
    return b
  }
  const supabase = {
    from: vi.fn(builder),
    rpc: vi.fn(async () => state.rpcResult),
  }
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

const L = 'd0000000-0000-4000-8000-000000000001'
const C = 'd0000000-0000-4000-8000-000000000002'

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
const ada: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000006',
  name: 'Ada Grant',
  isAdmin: true,
  memberships: [],
}

const gardenJob = {
  id: 'b1',
  name: 'Hillcrest Garden Makeover',
  division_id: L,
  client_name: 'Hillcrest Client',
  site_suburb: 'Paddington',
  status: 'active',
  created_at: '2026-12-01T00:00:00Z',
  divisions: { name: 'Landscaping' },
}

function ts(
  id: string,
  owner: Me,
  status: 'submitted' | 'approved' | 'rejected',
  extra: Row = {},
): Row {
  return {
    id,
    job_id: 'b1',
    division_id: L,
    user_id: owner.id,
    work_date: '2026-12-10',
    hours: 7.5,
    status,
    note: null,
    reviewed_at: null,
    jobs: { name: 'Hillcrest Garden Makeover' },
    profiles: { full_name: owner.name },
    ...extra,
  }
}

function renderPage(page: 'timesheets' | 'audit') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        {page === 'timesheets' ? <Timesheets /> : <AuditLog />}
      </MemoryRouter>
      <Toaster />
    </QueryClientProvider>,
  )
}

async function queueRegion() {
  return screen.findByRole('region', { name: 'Waiting for my approval' })
}

beforeEach(() => {
  h.state.me = null
  h.state.tables = { jobs: [gardenJob] }
  h.state.writes = []
  h.state.rpcResult = { data: null, error: null, status: 204 }
  h.state.updateMatchesNone = false
  h.supabase.rpc.mockClear()
})

describe('Timesheets: approval queue', () => {
  test("as liam: lena's pending row has Approve, liam's own pending row does not", async () => {
    h.state.me = liam
    h.state.tables.timesheets = [
      ts('c13', lena, 'submitted'),
      ts('c18', liam, 'submitted', { hours: 5 }),
    ]
    renderPage('timesheets')
    const queue = await queueRegion()
    const lenaRow = (await within(queue).findByText('Lena Park')).closest(
      'li',
    ) as HTMLElement
    const liamRow = within(queue)
      .getByText('Liam Ross')
      .closest('li') as HTMLElement
    expect(
      within(lenaRow).getByRole('button', { name: 'Approve' }),
    ).toBeInTheDocument()
    expect(
      within(liamRow).queryByRole('button', { name: 'Approve' }),
    ).toBeNull()
    expect(within(liamRow).queryByRole('button', { name: 'Reject' })).toBeNull()
  })

  test('approve RPC fails with P0002: a toast shows the Postgres message and the page stays', async () => {
    h.state.me = liam
    h.state.tables.timesheets = [ts('c13', lena, 'submitted')]
    h.state.rpcResult = {
      data: null,
      error: { code: 'P0002', message: 'timesheet not found' },
      status: 400,
    }
    renderPage('timesheets')
    const queue = await queueRegion()
    await userEvent.click(
      await within(queue).findByRole('button', { name: 'Approve' }),
    )
    expect(h.supabase.rpc).toHaveBeenCalledWith('approve_timesheet', {
      p_id: 'c13',
    })
    expect(await screen.findByText('timesheet not found')).toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: 'Waiting for my approval' }),
    ).toBeInTheDocument()
    expect(within(queue).getByText('Lena Park')).toBeInTheDocument()
  })

  test('approve fails because another visitor reviewed the row: the queue refetches and drops it', async () => {
    h.state.me = liam
    h.state.tables.timesheets = [ts('c13', lena, 'submitted')]
    h.state.rpcResult = {
      data: null,
      error: { code: 'P0001', message: 'timesheet is not pending' },
      status: 400,
    }
    renderPage('timesheets')
    const queue = await queueRegion()
    const approve = await within(queue).findByRole('button', {
      name: 'Approve',
    })
    // Someone else approved c13 after this page loaded.
    h.state.tables.timesheets[0].status = 'approved'
    await userEvent.click(approve)
    expect(
      await screen.findByText('timesheet is not pending'),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(within(queue).queryByText('Lena Park')).toBeNull(),
    )
  })

  test('reject asks for a note and sends it to reject_timesheet', async () => {
    h.state.me = liam
    h.state.tables.timesheets = [ts('c13', lena, 'submitted')]
    renderPage('timesheets')
    const queue = await queueRegion()
    await userEvent.click(
      await within(queue).findByRole('button', { name: 'Reject' }),
    )
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(
      within(dialog).getByLabelText('Reason'),
      'Wrong job, please fix',
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Reject timesheet' }),
    )
    await waitFor(() =>
      expect(h.supabase.rpc).toHaveBeenCalledWith('reject_timesheet', {
        p_id: 'c13',
        p_note: 'Wrong job, please fix',
      }),
    )
  })
})

describe('Timesheets: my timesheets', () => {
  test('as lena: no queue; the rejection note shows only on the rejected row', async () => {
    h.state.me = lena
    h.state.tables.timesheets = [
      ts('c12', lena, 'rejected', { note: 'Check the hours' }),
      ts('c01', lena, 'approved', { note: 'Old note' }),
    ]
    renderPage('timesheets')
    const mine = await screen.findByRole('region', { name: 'My timesheets' })
    expect(await within(mine).findByText(/Check the hours/)).toBeInTheDocument()
    expect(within(mine).queryByText(/Old note/)).toBeNull()
    expect(within(mine).getAllByRole('button', { name: 'Edit' })).toHaveLength(
      1,
    )
    expect(
      screen.queryByRole('region', { name: 'Waiting for my approval' }),
    ).toBeNull()
    expect(document.body.textContent).not.toContain('$')
  })

  test('as lena: hours outside 0.25–14 are refused before any insert', async () => {
    h.state.me = lena
    h.state.tables.timesheets = []
    renderPage('timesheets')
    const form = await screen.findByRole('form', { name: 'Submit a timesheet' })
    await within(form).findByRole('option', {
      name: 'Hillcrest Garden Makeover',
    })
    await userEvent.selectOptions(
      within(form).getByLabelText('Job'),
      'Hillcrest Garden Makeover',
    )
    const hours = within(form).getByLabelText('Hours')
    await userEvent.clear(hours)
    await userEvent.type(hours, '15')
    await userEvent.click(within(form).getByRole('button', { name: 'Submit' }))
    expect(within(form).getByRole('alert')).toHaveTextContent(/0\.25 and 14/)
    expect(h.state.writes).toHaveLength(0)

    await userEvent.clear(hours)
    await userEvent.type(hours, '7.5')
    await userEvent.click(within(form).getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(h.state.writes).toHaveLength(1))
    const { values } = h.state.writes[0] as { values: Row }
    expect(values).toMatchObject({
      job_id: 'b1',
      division_id: L,
      user_id: lena.id,
      hours: 7.5,
    })
    expect(values).not.toHaveProperty('hourly_rate')
    expect(values).not.toHaveProperty('status')
  })

  test('as lena: editing a rejected row sends only work_date and hours, then closes', async () => {
    h.state.me = lena
    h.state.tables.timesheets = [
      ts('c12', lena, 'rejected', {
        note: 'Check the hours',
        work_date: '2026-12-06',
        hours: 9,
      }),
    ]
    renderPage('timesheets')
    const mine = await screen.findByRole('region', { name: 'My timesheets' })
    await userEvent.click(
      await within(mine).findByRole('button', { name: 'Edit' }),
    )
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Saving sends it back for approval.')
    fireEvent.change(within(dialog).getByLabelText('Date'), {
      target: { value: '2026-12-07' },
    })
    const hours = within(dialog).getByLabelText('Hours')
    await userEvent.clear(hours)
    await userEvent.type(hours, '8')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(h.state.writes).toEqual([
      {
        table: 'timesheets',
        op: 'update',
        values: { work_date: '2026-12-07', hours: 8 },
      },
    ])
    expect(await screen.findByText('Timesheet updated')).toBeInTheDocument()
  })

  test('as lena: an edit that matches 0 rows shows an error and keeps the dialog open', async () => {
    h.state.me = lena
    h.state.updateMatchesNone = true
    h.state.tables.timesheets = [ts('c12', lena, 'rejected', { hours: 9 })]
    renderPage('timesheets')
    const mine = await screen.findByRole('region', { name: 'My timesheets' })
    await userEvent.click(
      await within(mine).findByRole('button', { name: 'Edit' }),
    )
    const dialog = await screen.findByRole('dialog')
    const hours = within(dialog).getByLabelText('Hours')
    await userEvent.clear(hours)
    await userEvent.type(hours, '8')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect(
      await screen.findByText('This timesheet can no longer be edited'),
    ).toBeInTheDocument()
    expect(h.state.writes).toHaveLength(1)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  test('as the admin: read-only, no submit form and no review buttons', async () => {
    h.state.me = ada
    h.state.tables.timesheets = [ts('c13', lena, 'submitted')]
    renderPage('timesheets')
    expect(await screen.findByText(/read-only/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('form', { name: 'Submit a timesheet' }),
    ).toBeNull()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
  })
})

describe('Audit log', () => {
  test('staff who type the URL see "Managers and admins only"', () => {
    h.state.me = lena
    renderPage('audit')
    expect(screen.getByText('Managers and admins only')).toBeInTheDocument()
    expect(h.supabase.from).not.toHaveBeenCalledWith('audit_log')
  })

  test('as liam: actor name, action, changed fields; unknown actors read "Someone"; no rates', async () => {
    h.state.me = liam
    h.state.tables.audit_log = [
      {
        id: 2,
        table_name: 'timesheets',
        row_id: 'c13',
        action: 'UPDATE',
        actor_id: liam.id,
        division_id: L,
        old: { id: 'c13', status: 'submitted', hours: 7.5, hourly_rate: 45 },
        new: { id: 'c13', status: 'approved', hours: 7.5, hourly_rate: 45 },
        at: '2026-12-16T01:00:00Z',
      },
      {
        id: 1,
        table_name: 'jobs',
        row_id: 'b9',
        action: 'UPDATE',
        actor_id: 'ffffffff-0000-4000-8000-000000000009',
        division_id: C,
        old: { id: 'b9', status: 'quoted' },
        new: { id: 'b9', status: 'active', name: 'X'.repeat(5000) },
        at: '2026-12-15T01:00:00Z',
      },
    ]
    h.state.tables.profiles = [{ id: liam.id, full_name: 'Liam Ross' }]
    renderPage('audit')
    expect(await screen.findByText('Liam Ross')).toBeInTheDocument()
    expect(screen.getByText('Someone')).toBeInTheDocument()
    expect(screen.getAllByText(/submitted → approved/).length).toBeGreaterThan(
      0,
    )
    expect(document.body.textContent).not.toMatch(/hourly_rate|hourly rate/i)
    expect(document.body.textContent).not.toContain('$45')
    // A huge value is cut short so the entry stays readable on a phone.
    expect(document.body.textContent).not.toContain('X'.repeat(200))
    expect(screen.getByText(/^name: — → X+…$/)).toBeInTheDocument()
  })
})
