import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { Me } from '@/lib/session'
import JobDetail from './JobDetail'
import Jobs from './Jobs'

const h = vi.hoisted(() => ({
  me: null as unknown,
  jobs: [] as unknown[],
  margins: [] as unknown[],
  materials: [] as unknown[],
  timesheets: [] as unknown[],
}))

const ok = (data: unknown) => ({
  data,
  status: 'success',
  isPending: false,
  error: null,
})

vi.mock('@/lib/session', () => ({
  useMe: () => ({ me: h.me, loading: false, error: null, signOut: vi.fn() }),
}))

vi.mock('@/lib/queries', () => ({
  useJobs: () => ok(h.jobs),
  useJob: (id: string) =>
    ok((h.jobs as { id: string }[]).find((j) => j.id === id) ?? null),
  useJobMargins: () => ok(h.margins),
  useMaterials: () => ok(h.materials),
  useJobTimesheets: () => ok(h.timesheets),
}))

const L = 'd0000000-0000-4000-8000-000000000001'
const C = 'd0000000-0000-4000-8000-000000000002'
const V = 'd0000000-0000-4000-8000-000000000003'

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
    { divisionId: V, division: 'Civil', role: 'manager' },
    { divisionId: C, division: 'Carpentry', role: 'staff' },
  ],
}

function job(id: string, name: string, divisionId: string, division: string) {
  return {
    id,
    name,
    division_id: divisionId,
    client_name: `${name} Client`,
    site_suburb: 'Paddington',
    status: 'active',
    created_at: '2026-12-01T00:00:00Z',
    divisions: { name: division },
  }
}

function margin(jobId: string, divisionId: string, overBudget: boolean) {
  return {
    job_id: jobId,
    division_id: divisionId,
    job_name: jobId,
    status: 'active',
    budget: 12450,
    contract_value: 20000,
    labour_cost: overBudget ? 10000 : 2000,
    materials_cost: overBudget ? 5000 : 1000,
    margin: overBudget ? 5000 : 17000,
    over_budget: overBudget,
  }
}

const gardenJob = job('j1', 'Hillcrest Garden Makeover', L, 'Landscaping')
const retainingJob = job('j2', 'Oak St Retaining Wall', L, 'Landscaping')
const culvertJob = job('j3', 'Mill Rd Culvert', V, 'Civil')
const deckJob = job('j4', 'Bayview Deck', C, 'Carpentry')

function renderJobs() {
  return render(
    <MemoryRouter initialEntries={['/jobs']}>
      <Routes>
        <Route path="/jobs" element={<Jobs />} />
      </Routes>
    </MemoryRouter>,
  )
}

function renderDetail(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/jobs/${id}`]}>
      <Routes>
        <Route path="/jobs/:id" element={<JobDetail />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  h.me = null
  h.jobs = []
  h.margins = []
  h.materials = []
  h.timesheets = []
})

describe('Jobs list', () => {
  test('as lena (staff): job names, no Budget header and no $ anywhere', () => {
    h.me = lena
    h.jobs = [gardenJob, retainingJob]
    renderJobs()
    const table = screen.getByRole('table')
    expect(
      within(table).getByRole('link', { name: 'Hillcrest Garden Makeover' }),
    ).toBeInTheDocument()
    expect(
      within(table).getByRole('link', { name: 'Oak St Retaining Wall' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Budget' })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Margin' })).toBeNull()
    expect(screen.queryByText(/budget/i)).toBeNull()
    expect(document.body.textContent).not.toContain('$')
  })

  test('as liam (manager): Budget header and an Over budget badge on the over-budget row', () => {
    h.me = liam
    h.jobs = [gardenJob, retainingJob]
    h.margins = [margin('j1', L, true), margin('j2', L, false)]
    renderJobs()
    const table = screen.getByRole('table')
    expect(
      within(table).getByRole('columnheader', { name: 'Budget' }),
    ).toBeInTheDocument()
    const overRow = within(table)
      .getByRole('link', { name: 'Hillcrest Garden Makeover' })
      .closest('tr') as HTMLElement
    expect(within(overRow).getByText('Over budget')).toBeInTheDocument()
    expect(within(overRow).getByText('$12,450')).toBeInTheDocument()
    const okRow = within(table)
      .getByRole('link', { name: 'Oak St Retaining Wall' })
      .closest('tr') as HTMLElement
    expect(within(okRow).queryByText('Over budget')).toBeNull()
  })

  test('as vic: money only on jobs with a margin row; others show "No access", never $0', () => {
    h.me = vic
    h.jobs = [culvertJob, deckJob]
    h.margins = [margin('j3', V, false)]
    renderJobs()
    const table = screen.getByRole('table')
    const deckRow = within(table)
      .getByRole('link', { name: 'Bayview Deck' })
      .closest('tr') as HTMLElement
    expect(within(deckRow).getAllByText('No access')).toHaveLength(2)
    expect(deckRow.textContent).not.toContain('$')
    const culvertRow = within(table)
      .getByRole('link', { name: 'Mill Rd Culvert' })
      .closest('tr') as HTMLElement
    expect(within(culvertRow).getByText('$12,450')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('$0')
  })

  test('the division filter shows only for a user who sees more than one division', async () => {
    h.me = lena
    h.jobs = [gardenJob, retainingJob]
    const { unmount } = renderJobs()
    expect(screen.queryByLabelText('Division')).toBeNull()
    unmount()

    h.me = vic
    h.jobs = [culvertJob, deckJob]
    renderJobs()
    const filter = screen.getByLabelText('Division')
    await userEvent.selectOptions(filter, 'Civil')
    const table = screen.getByRole('table')
    expect(
      within(table).getByRole('link', { name: 'Mill Rd Culvert' }),
    ).toBeInTheDocument()
    expect(
      within(table).queryByRole('link', { name: 'Bayview Deck' }),
    ).toBeNull()
  })

  test('phones get stacked cards with the same jobs', () => {
    h.me = lena
    h.jobs = [gardenJob]
    renderJobs()
    const cards = screen.getByRole('list', { name: 'Jobs' })
    expect(
      within(cards).getByRole('link', { name: 'Hillcrest Garden Makeover' }),
    ).toBeInTheDocument()
  })
})

describe('Job detail', () => {
  test('as lena: header and own timesheets, no margin card, no materials, no $', () => {
    h.me = lena
    h.jobs = [gardenJob]
    h.timesheets = [
      {
        id: 't1',
        work_date: '2026-12-10',
        hours: 7.5,
        status: 'submitted',
        user_id: lena.id,
        profiles: { full_name: 'Lena Park' },
      },
    ]
    renderDetail('j1')
    expect(
      screen.getByRole('heading', { name: 'Hillcrest Garden Makeover' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Margin' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Materials' })).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'Timesheets' }),
    ).toBeInTheDocument()
    expect(screen.getAllByText('Lena Park').length).toBeGreaterThan(0)
    expect(document.body.textContent).not.toContain('$')
  })

  test('as liam: margin card and materials list', () => {
    h.me = liam
    h.jobs = [gardenJob]
    h.margins = [margin('j1', L, true)]
    h.materials = [
      {
        id: 'm1',
        job_id: 'j1',
        division_id: L,
        description: 'Sandstone blocks',
        supplier: 'Brisbane Stone Co',
        purchased_on: '2026-12-02',
        amount: 5000,
      },
    ]
    renderDetail('j1')
    const card = screen
      .getByRole('heading', { name: 'Margin' })
      .closest('[data-slot="card"]') as HTMLElement
    expect(within(card).getByText('$12,450')).toBeInTheDocument()
    expect(within(card).getByText('Over budget')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Materials' }),
    ).toBeInTheDocument()
    expect(screen.getAllByText('Sandstone blocks').length).toBeGreaterThan(0)
  })

  test('as vic on a Carpentry job (no margin row): no margin card, no materials', () => {
    h.me = vic
    h.jobs = [deckJob]
    h.margins = [margin('j3', V, false)]
    renderDetail('j4')
    expect(
      screen.getByRole('heading', { name: 'Bayview Deck' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Margin' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Materials' })).toBeNull()
  })

  test('an unknown job id shows not found', () => {
    h.me = lena
    h.jobs = []
    renderDetail('nope')
    expect(screen.getByText('Job not found.')).toBeInTheDocument()
  })
})
