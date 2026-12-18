import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { attemptsFor, type Attempt, type AttemptResult } from '@/lib/proveIt'
import type { Me } from '@/lib/session'
import { useMe } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

type RowState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; result: AttemptResult }
  | { status: 'error'; message: string }

const IDLE: RowState = { status: 'idle' }

function isLeak(state: RowState): boolean {
  return (
    state.status === 'done' && !state.result.blocked && !state.result.skipped
  )
}

function Outcome({ state }: { state: RowState }) {
  switch (state.status) {
    case 'idle':
      return <Badge variant="outline">Not run</Badge>
    case 'running':
      return <Badge variant="outline">Running…</Badge>
    case 'error':
      return <Badge variant="outline">Could not run</Badge>
    case 'done':
      if (state.result.skipped) return <Badge variant="outline">Skipped</Badge>
      return state.result.blocked ? (
        <Badge variant="secondary">
          <span aria-hidden="true">✅</span> Blocked
        </Badge>
      ) : (
        <Badge variant="destructive">
          <span aria-hidden="true">❌</span> Leaked
        </Badge>
      )
  }
}

function detailOf(state: RowState): string | null {
  if (state.status === 'done') return state.result.detail
  if (state.status === 'error') return state.message
  return null
}

function AttemptRow({ attempt, state }: { attempt: Attempt; state: RowState }) {
  const detail = detailOf(state)
  // A result can name the exact check that refused (e.g. which approve_timesheet rule).
  const policy =
    (state.status === 'done' && state.result.policy) || attempt.policy
  const leak = isLeak(state)
  return (
    <li
      aria-label={attempt.label}
      className={cn(
        'space-y-1 rounded-xl p-3 text-sm ring-1 ring-foreground/10',
        leak && 'bg-destructive/5 ring-2 ring-destructive',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{attempt.label}</span>
        <Outcome state={state} />
      </div>
      {detail && (
        <p
          className={cn(
            'break-words',
            leak ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {detail}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Policy:{' '}
        <code className="font-mono break-all text-foreground">{policy}</code>
      </p>
    </li>
  )
}

function Panel({ me }: { me: Me }) {
  const list = attemptsFor(me)
  const [states, setStates] = useState<Record<string, RowState>>({})
  const stateOf = (a: Attempt) => states[a.id] ?? IDLE
  const running = list.some((a) => stateOf(a).status === 'running')
  const leaks = list.filter((a) => isLeak(stateOf(a))).length

  function runAll() {
    const set = (id: string, s: RowState) =>
      setStates((prev) => ({ ...prev, [id]: s }))
    for (const a of list) {
      set(a.id, { status: 'running' })
      a.run(supabase, me).then(
        (result) => set(a.id, { status: 'done', result }),
        (e: unknown) =>
          set(a.id, {
            status: 'error',
            message: e instanceof Error ? e.message : String(e),
          }),
      )
    }
  }

  return (
    <div className="space-y-4">
      <Button onClick={runAll} disabled={running}>
        {running ? 'Running…' : 'Run all'}
      </Button>
      {leaks > 0 && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {leaks === 1 ? '1 request was' : `${leaks} requests were`} not
          blocked. This is a real security bug.
        </p>
      )}
      <ul role="list" aria-label="Attempts" className="space-y-2">
        {list.map((a) => (
          <AttemptRow key={a.id} attempt={a} state={stateOf(a)} />
        ))}
      </ul>
    </div>
  )
}

export default function ProveIt() {
  const { me } = useMe()
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Prove it</h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          Each check below is a real query, sent to the database with your own
          sign-in token, for data you should not be able to see or change.
          Postgres row-level security decides the result live, so every row
          should come back Blocked or Skipped.
        </p>
      </div>
      {me && <Panel key={me.id} me={me} />}
    </div>
  )
}
