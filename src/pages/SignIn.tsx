import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DEMO_PASSWORD, demoAccounts } from '@/lib/demoAccounts'
import { supabase } from '@/lib/supabase'

/** Shown under "Invalid login credentials": another visitor may have changed the password. */
const CHANGED_PASSWORD_HINT =
  'This demo account may have been changed by another visitor. Demo accounts reset at the top of every hour — try another account.'

function isBadCredentials(error: { message: string; code?: string }): boolean {
  return (
    error.code === 'invalid_credentials' ||
    error.message === 'Invalid login credentials'
  )
}

export default function SignIn() {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)

  async function signIn(key: string, email: string) {
    setPending(key)
    setError(null)
    setHint(null)
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password: DEMO_PASSWORD,
      })
      // On success the session listener redirects to /jobs.
      if (error) {
        setError(error.message)
        if (isBadCredentials(error)) setHint(CHANGED_PASSWORD_HINT)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      // Never leave the buttons disabled, whatever happened.
      setPending(null)
    }
  }

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center gap-6 px-4 py-10">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">CrewHub</h1>
        <p className="text-sm text-muted-foreground">
          Operations hub for Ridgeline Building Group, a fictional trades
          company. Pick a demo account to see what that role can and cannot
          access.
        </p>
      </header>
      <div className="grid gap-2">
        {demoAccounts.map((a) => (
          <Button
            key={a.key}
            size="lg"
            variant={a.key === 'ada' ? 'outline' : 'default'}
            className="h-11 justify-start text-base"
            disabled={pending !== null}
            onClick={() => void signIn(a.key, a.email)}
          >
            {a.label}
          </Button>
        ))}
      </div>
      {pending && !error && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Signing in…
        </p>
      )}
      {error && (
        <div role="alert" className="space-y-1 text-sm">
          <p className="text-destructive">{error}</p>
          {hint && <p className="text-muted-foreground">{hint}</p>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Demo data resets every hour. All names are fictional.
      </p>
    </main>
  )
}
