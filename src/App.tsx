import { QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/AppShell'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { createQueryClient } from '@/lib/queryClient'
import { SessionProvider, useMe } from '@/lib/session'
import { supabase } from '@/lib/supabase'
import AuditLog from '@/pages/AuditLog'
import JobDetail from '@/pages/JobDetail'
import Jobs from '@/pages/Jobs'
import ProveIt from '@/pages/ProveIt'
import SignIn from '@/pages/SignIn'
import Timesheets from '@/pages/Timesheets'

function Loading() {
  return (
    <p className="p-6 text-sm text-muted-foreground" aria-live="polite">
      Loading…
    </p>
  )
}

function ProfileError({ message }: { message: string }) {
  const { signOut } = useMe()
  return (
    <main className="mx-auto max-w-md space-y-4 p-6">
      <p role="alert" className="text-sm text-destructive">
        Could not load your profile: {message}
      </p>
      <Button variant="outline" onClick={() => void signOut()}>
        Sign out
      </Button>
    </main>
  )
}

/** `/`: the sign-in page when signed out, otherwise go to the jobs list. */
function Home() {
  const { me, loading, error } = useMe()
  if (loading) return <Loading />
  if (error) return <ProfileError message={error.message} />
  return me ? <Navigate to="/jobs" replace /> : <SignIn />
}

/** Every page behind sign-in. Signing out (or a 401) returns to `/`. */
function SignedIn() {
  const { me, loading, error, signOut } = useMe()
  if (loading) return <Loading />
  if (error) return <ProfileError message={error.message} />
  if (!me) return <Navigate to="/" replace />
  return <AppShell me={me} onSignOut={() => void signOut()} />
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route element={<SignedIn />}>
        <Route path="/jobs" element={<Jobs />} />
        <Route path="/jobs/:id" element={<JobDetail />} />
        <Route path="/timesheets" element={<Timesheets />} />
        <Route path="/audit" element={<AuditLog />} />
        <Route path="/prove-it" element={<ProveIt />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  const [queryClient] = useState(() =>
    createQueryClient({
      // A 401 from any query or mutation: drop the session; the router then returns to `/`.
      onAuthError: () => void supabase.auth.signOut({ scope: 'local' }),
    }),
  )
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SessionProvider>
          <AppRoutes />
        </SessionProvider>
      </BrowserRouter>
      <Toaster />
    </QueryClientProvider>
  )
}
