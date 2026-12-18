import { QueryClientProvider } from '@tanstack/react-query'
import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createQueryClient } from '@/lib/queryClient'
import type { Me } from '@/lib/session'
import { AssistantPanel } from './AssistantPanel'

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: { functions: { invoke: h.invoke } },
}))

const L = 'd0000000-0000-4000-8000-000000000001'
const V = 'd0000000-0000-4000-8000-000000000003'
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
const vic: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000005',
  name: 'Vic Moreno',
  isAdmin: false,
  memberships: [
    { divisionId: V, division: 'Civil', role: 'manager' },
    { divisionId: C, division: 'Carpentry', role: 'staff' },
  ],
}
const ada: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000006',
  name: 'Ada Grant',
  isAdmin: true,
  memberships: [],
}

const STAFF_QUESTIONS = [
  'What jobs am I on this week?',
  'Which of my timesheets are still waiting for approval?',
  'What is the budget on my jobs?',
]
const MANAGER_QUESTIONS = [
  'Which jobs are over budget?',
  "What's waiting for my approval?",
  'Which jobs have the lowest margin?',
]

function answer(body: unknown) {
  return { data: body, error: null }
}

function httpError(status: number, body: unknown) {
  return {
    data: null,
    error: new FunctionsHttpError(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    ),
  }
}

function setup(me: Me, onAuthError = vi.fn()) {
  const client = createQueryClient({ onAuthError })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <AssistantPanel me={me} />
    </QueryClientProvider>,
  )
  return { user, onAuthError }
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /ask the assistant/i }))
  return screen.findByRole('dialog')
}

async function ask(user: ReturnType<typeof userEvent.setup>, q: string) {
  await user.type(screen.getByLabelText(/your question/i), q)
  await user.click(screen.getByRole('button', { name: /^send$/i }))
}

beforeEach(() => {
  h.invoke.mockReset()
})

describe('AssistantPanel', () => {
  it('renders an answer as literal text, never as HTML', async () => {
    h.invoke.mockResolvedValue(
      answer({
        answer: '<img src=x onerror=alert(1)> Two jobs\nSecond line',
        toolsUsed: [],
      }),
    )
    const { user } = setup(liam)
    const dialog = await open(user)
    await ask(user, 'Which jobs are over budget?')

    const text = await screen.findByText(/Two jobs/)
    expect(text.textContent).toBe('<img src=x onerror=alert(1)> Two jobs')
    expect(screen.getByText('Second line')).toBeInTheDocument()
    expect(dialog.querySelector('img')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
  })

  it('renders bold and "- " lines as strong text and list items', async () => {
    h.invoke.mockResolvedValue(
      answer({
        answer:
          'Two jobs are over budget:\n\n- **Pool surrounds** (active): $12,765\n* **Retaining wall** costs more',
        toolsUsed: [],
      }),
    )
    const { user } = setup(liam)
    const dialog = await open(user)
    await ask(user, 'Which jobs are over budget?')

    const items = await screen.findAllByRole('listitem')
    const answerItems = items.filter(
      (li) => !li.querySelector('li') && li.querySelector('strong'),
    )
    expect(answerItems).toHaveLength(2)
    expect(answerItems[0].querySelector('strong')?.textContent).toBe(
      'Pool surrounds',
    )
    expect(answerItems[0].textContent).toBe('Pool surrounds (active): $12,765')
    expect(answerItems[1].textContent).toBe('Retaining wall costs more')
    expect(dialog.textContent).not.toContain('**')
  })

  it('shows which tools ran and their row counts', async () => {
    h.invoke.mockResolvedValue(
      answer({
        answer: 'You cannot see budgets.',
        toolsUsed: [
          { name: 'get_job_margins', input: {}, count: 0 },
          { name: 'list_jobs', input: {}, count: 1 },
          { name: 'list_timesheets', input: {}, count: 50, truncated: true },
        ],
      }),
    )
    const { user } = setup(lena)
    await open(user)
    await ask(user, 'What is the budget on my jobs?')

    await user.click(await screen.findByText('What the assistant looked at'))
    expect(screen.getByText('get_job_margins · 0 rows')).toBeVisible()
    expect(screen.getByText('list_jobs · 1 row')).toBeVisible()
    expect(
      screen.getByText('list_timesheets · 50 rows (more not shown)'),
    ).toBeVisible()
  })

  it('sends only the new question', async () => {
    h.invoke.mockResolvedValue(answer({ answer: 'ok', toolsUsed: [] }))
    const { user } = setup(lena)
    await open(user)
    await ask(user, 'first')
    await screen.findByText('ok')
    await ask(user, 'second')
    await waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(2))
    expect(h.invoke).toHaveBeenLastCalledWith('assistant', {
      body: { question: 'second' },
    })
  })

  it('shows the limit message from a 429', async () => {
    h.invoke.mockResolvedValue(
      httpError(429, {
        error: 'limit',
        message: "Today's demo AI limit is used up. Try again tomorrow.",
      }),
    )
    const { user } = setup(lena)
    await open(user)
    await ask(user, 'What jobs am I on this week?')
    expect(
      await screen.findByText(
        "Today's demo AI limit is used up. Try again tomorrow.",
      ),
    ).toBeInTheDocument()
  })

  it('shows a clear error for a 500 and for a network failure', async () => {
    h.invoke
      .mockResolvedValueOnce(
        httpError(500, {
          error: 'internal',
          message: 'The assistant failed. Try again.',
        }),
      )
      .mockResolvedValueOnce({
        data: null,
        error: new FunctionsFetchError(new TypeError('Failed to fetch')),
      })
    const { user } = setup(lena)
    await open(user)
    await ask(user, 'one')
    expect(
      await screen.findByText('The assistant failed. Try again.'),
    ).toBeInTheDocument()
    await ask(user, 'two')
    expect(
      await screen.findByText(
        'Could not reach the assistant. Check your connection and try again.',
      ),
    ).toBeInTheDocument()
  })

  it('signs out on a 401', async () => {
    h.invoke.mockResolvedValue(httpError(401, { error: 'unauthorized' }))
    const { user, onAuthError } = setup(lena)
    await open(user)
    await ask(user, 'hello')
    await waitFor(() => expect(onAuthError).toHaveBeenCalled())
  })

  it('enforces the 500-character limit', async () => {
    const { user } = setup(lena)
    await open(user)
    const input = screen.getByLabelText(/your question/i)
    const send = screen.getByRole('button', { name: /^send$/i })
    expect(send).toBeDisabled()
    expect(screen.getByText('0/500')).toBeInTheDocument()

    await user.click(input)
    await user.paste('a'.repeat(500))
    expect(screen.getByText('500/500')).toBeInTheDocument()
    expect(send).toBeEnabled()

    await user.paste('b')
    expect(screen.getByText('501/500')).toBeInTheDocument()
    expect(send).toBeDisabled()
  })

  it.each([
    ['lena (staff)', lena, STAFF_QUESTIONS, MANAGER_QUESTIONS],
    ['liam (manager)', liam, MANAGER_QUESTIONS, STAFF_QUESTIONS],
    ['vic (manager + staff)', vic, MANAGER_QUESTIONS, STAFF_QUESTIONS],
    ['ada (admin)', ada, MANAGER_QUESTIONS, STAFF_QUESTIONS],
  ])('suggests role questions for %s', async (_label, me, shown, hidden) => {
    const { user } = setup(me)
    await open(user)
    for (const q of shown) {
      expect(screen.getByRole('button', { name: q })).toBeInTheDocument()
    }
    for (const q of hidden) {
      expect(screen.queryByRole('button', { name: q })).toBeNull()
    }
  })

  it('two clicks before the next render send the question once', async () => {
    let finish: (v: unknown) => void = () => {}
    h.invoke.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const { user } = setup(liam)
    await open(user)
    const button = screen.getByRole('button', {
      name: 'Which jobs are over budget?',
    })
    // Both clicks run before React re-renders, so isPending is still false in both.
    act(() => {
      button.click()
      button.click()
    })
    await waitFor(() => expect(h.invoke).toHaveBeenCalledTimes(1))
    await act(async () =>
      finish(answer({ answer: 'Two jobs.', toolsUsed: [] })),
    )
    expect(await screen.findByText('Two jobs.')).toBeInTheDocument()
    expect(h.invoke).toHaveBeenCalledTimes(1)
    expect(screen.getAllByText('Which jobs are over budget?')).toHaveLength(1)
  })

  it('asks a suggested question when clicked', async () => {
    h.invoke.mockResolvedValue(answer({ answer: 'Two jobs.', toolsUsed: [] }))
    const { user } = setup(liam)
    await open(user)
    await user.click(
      screen.getByRole('button', { name: 'Which jobs are over budget?' }),
    )
    expect(await screen.findByText('Two jobs.')).toBeInTheDocument()
    expect(h.invoke).toHaveBeenCalledWith('assistant', {
      body: { question: 'Which jobs are over budget?' },
    })
  })
})
