import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { SessionProvider } from '@/lib/session'
import App from './App'

type Listener = (event: string, session: unknown) => void

const h = vi.hoisted(() => {
  const state = {
    listener: null as Listener | null,
    initialSession: null as unknown,
    profile: null as unknown,
    members: [] as unknown[],
    profileStatus: 200,
  }
  const result = (data: unknown, status = 200) => ({
    data: status === 200 ? data : null,
    error: status === 200 ? null : { message: 'JWT expired', code: 'PGRST303' },
    status,
  })
  const builder = (table: string) => {
    const res = () =>
      table === 'profiles'
        ? result(state.profile, state.profileStatus)
        : table === 'division_members'
          ? result(state.members)
          : result([])
    const b = {
      select: () => b,
      eq: () => b,
      order: () => b,
      single: () => Promise.resolve(res()),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(res()).then(ok, bad),
    }
    return b
  }
  const supabase = {
    from: vi.fn(builder),
    auth: {
      onAuthStateChange: vi.fn((cb: Listener) => {
        state.listener = cb
        queueMicrotask(() => cb('INITIAL_SESSION', state.initialSession))
        return { data: { subscription: { unsubscribe: () => {} } } }
      }),
      signOut: vi.fn(async () => {
        state.listener?.('SIGNED_OUT', null)
        return { error: null }
      }),
      signInWithPassword: vi.fn(),
    },
  }
  return { state, supabase }
})

vi.mock('@/lib/supabase', () => ({ supabase: h.supabase }))

const L = 'd0000000-0000-4000-8000-000000000001'
const session = (id: string) => ({ user: { id } })

function signedInAs(id: string, name: string, role: 'staff' | 'manager'): void {
  h.state.initialSession = session(id)
  h.state.profile = { id, full_name: name, is_admin: false }
  h.state.members = [
    { division_id: L, role, divisions: { name: 'Landscaping' } },
  ]
}

beforeEach(() => {
  h.state.initialSession = null
  h.state.profile = null
  h.state.members = []
  h.state.profileStatus = 200
  h.supabase.auth.signOut.mockClear()
  window.history.pushState({}, '', '/')
})

test('signed out: / shows the demo sign-in buttons', async () => {
  render(<App />)
  expect(
    await screen.findByRole('button', { name: 'Landscaping staff' }),
  ).toBeInTheDocument()
  expect(window.location.pathname).toBe('/')
})

test('signed in as staff: redirects to /jobs, shows the banner, hides the audit log', async () => {
  signedInAs('aaaaaaaa-0000-4000-8000-000000000001', 'Lena Park', 'staff')
  render(<App />)
  expect(await screen.findByTestId('access-banner')).toHaveTextContent(
    'Signed in as: Landscaping · staff — you can see 1 of 3 divisions, no money',
  )
  expect(window.location.pathname).toBe('/jobs')
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('link', { name: 'Jobs' })).toBeInTheDocument()
  expect(
    within(nav).getByRole('link', { name: 'Prove it' }),
  ).toBeInTheDocument()
  expect(within(nav).queryByRole('link', { name: 'Audit log' })).toBeNull()
})

test('signed in as a manager: the audit log link is shown', async () => {
  signedInAs('aaaaaaaa-0000-4000-8000-000000000002', 'Liam Ross', 'manager')
  render(<App />)
  const nav = await screen.findByRole('navigation', { name: 'Main' })
  expect(
    within(nav).getByRole('link', { name: 'Audit log' }),
  ).toBeInTheDocument()
})

test('a SIGNED_OUT event returns to the sign-in page at /', async () => {
  signedInAs('aaaaaaaa-0000-4000-8000-000000000001', 'Lena Park', 'staff')
  render(<App />)
  await screen.findByTestId('access-banner')
  act(() => h.state.listener?.('SIGNED_OUT', null))
  expect(
    await screen.findByRole('button', { name: 'Landscaping staff' }),
  ).toBeInTheDocument()
  expect(window.location.pathname).toBe('/')
})

test('a 401 from a query signs the user out and returns to /', async () => {
  signedInAs('aaaaaaaa-0000-4000-8000-000000000001', 'Lena Park', 'staff')
  h.state.profileStatus = 401
  window.history.pushState({}, '', '/jobs')
  render(<App />)
  await waitFor(() =>
    expect(h.supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' }),
  )
  expect(
    await screen.findByRole('button', { name: 'Landscaping staff' }),
  ).toBeInTheDocument()
  expect(window.location.pathname).toBe('/')
})

test('a SIGNED_IN event for a different user clears the query cache', async () => {
  signedInAs('aaaaaaaa-0000-4000-8000-000000000002', 'Liam Ross', 'manager')
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <span />
      </SessionProvider>
    </QueryClientProvider>,
  )
  await waitFor(() =>
    expect(
      client.getQueryData(['me', 'aaaaaaaa-0000-4000-8000-000000000002']),
    ).toBeDefined(),
  )
  // Liam's money rows, cached while he was signed in.
  client.setQueryData(['margins'], [{ job_id: 'j1', budget: 12450 }])

  // The same user again (token refresh) keeps the cache.
  act(() =>
    h.state.listener?.(
      'TOKEN_REFRESHED',
      session('aaaaaaaa-0000-4000-8000-000000000002'),
    ),
  )
  expect(client.getQueryData(['margins'])).toBeDefined()

  act(() =>
    h.state.listener?.(
      'SIGNED_IN',
      session('aaaaaaaa-0000-4000-8000-000000000001'),
    ),
  )
  expect(client.getQueryData(['margins'])).toBeUndefined()
  expect(
    client.getQueryData(['me', 'aaaaaaaa-0000-4000-8000-000000000002']),
  ).toBeUndefined()
})
