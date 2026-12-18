import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import SignIn from './SignIn'

const { signInWithPassword } = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { signInWithPassword } },
}))

const LABELS = [
  'Landscaping staff',
  'Landscaping manager',
  'Carpentry staff',
  'Carpentry manager',
  'Civil manager + Carpentry staff',
  'Admin (read-only)',
]

beforeEach(() => {
  signInWithPassword.mockReset()
  signInWithPassword.mockResolvedValue({ data: {}, error: null })
})

function renderSignIn() {
  return render(
    <MemoryRouter>
      <SignIn />
    </MemoryRouter>,
  )
}

test('shows one button per demo account', () => {
  renderSignIn()
  for (const label of LABELS) {
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
  }
  expect(screen.getAllByRole('button')).toHaveLength(6)
})

test('clicking a demo button signs in with that account', async () => {
  renderSignIn()
  await userEvent.click(
    screen.getByRole('button', { name: 'Landscaping staff' }),
  )
  expect(signInWithPassword).toHaveBeenCalledWith({
    email: 'landscaping.staff@crewhub.demo',
    password: 'crewhub-demo-2026',
  })
})

test('shows the error when sign-in fails', async () => {
  signInWithPassword.mockResolvedValue({
    data: {},
    error: { message: 'Invalid login credentials' },
  })
  renderSignIn()
  await userEvent.click(
    screen.getByRole('button', { name: 'Admin (read-only)' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Invalid login credentials',
  )
})

test('invalid credentials add a hint that another visitor may have changed the account', async () => {
  signInWithPassword.mockResolvedValue({
    data: {},
    error: {
      message: 'Invalid login credentials',
      code: 'invalid_credentials',
    },
  })
  renderSignIn()
  await userEvent.click(
    screen.getByRole('button', { name: 'Landscaping staff' }),
  )
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Invalid login credentials')
  expect(alert).toHaveTextContent(
    'This demo account may have been changed by another visitor. Demo accounts reset at the top of every hour — try another account.',
  )
  for (const label of LABELS) {
    expect(screen.getByRole('button', { name: label })).toBeEnabled()
  }
})

test('other errors show no hint', async () => {
  signInWithPassword.mockResolvedValue({
    data: {},
    error: { message: 'Email rate limit exceeded' },
  })
  renderSignIn()
  await userEvent.click(
    screen.getByRole('button', { name: 'Landscaping staff' }),
  )
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Email rate limit exceeded')
  expect(alert).not.toHaveTextContent(/changed by another visitor/)
})

test('a thrown sign-in call shows the error and re-enables the buttons', async () => {
  signInWithPassword.mockRejectedValue(new TypeError('Failed to fetch'))
  renderSignIn()
  await userEvent.click(
    screen.getByRole('button', { name: 'Landscaping staff' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch')
  for (const label of LABELS) {
    expect(screen.getByRole('button', { name: label })).toBeEnabled()
  }
})
