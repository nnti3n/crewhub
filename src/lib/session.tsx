import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { unwrap } from './errors'
import { supabase } from './supabase'

export type Me = {
  id: string
  name: string
  isAdmin: boolean
  memberships: {
    divisionId: string
    division: string
    role: 'staff' | 'manager'
  }[]
}

type SessionValue = {
  me: Me | null
  loading: boolean
  error: Error | null
  signOut(): Promise<void>
}

const SessionContext = createContext<SessionValue | null>(null)

async function loadMe(userId: string): Promise<Me> {
  const [profile, members] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, is_admin')
      .eq('id', userId)
      .single()
      .then(unwrap),
    supabase
      .from('division_members')
      .select('division_id, role, divisions(name)')
      .eq('user_id', userId)
      .then(unwrap),
  ])
  return {
    id: profile.id,
    name: profile.full_name,
    isAdmin: profile.is_admin,
    memberships: members.map((m) => ({
      divisionId: m.division_id,
      division: m.divisions?.name ?? 'Unknown division',
      role: m.role,
    })),
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [userId, setUserId] = useState<string | null>(null)
  const [initializing, setInitializing] = useState(true)
  const userIdRef = useRef<string | null>(null)

  useEffect(() => {
    // INITIAL_SESSION fires on subscribe, then SIGNED_IN / SIGNED_OUT / TOKEN_REFRESHED.
    // Keep this callback synchronous: supabase-js warns against awaiting its own calls here.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null
      if (next !== userIdRef.current) {
        // Different person (or signed out): drop every cached row of the previous user.
        queryClient.clear()
        userIdRef.current = next
        setUserId(next)
      }
      setInitializing(false)
    })
    return () => data.subscription.unsubscribe()
  }, [queryClient])

  const meQuery = useQuery({
    queryKey: ['me', userId],
    queryFn: () => loadMe(userId as string),
    enabled: userId !== null,
    staleTime: Infinity,
  })

  const signOut = useCallback(async () => {
    // Local scope: clears this browser's session even if the token is already invalid.
    await supabase.auth.signOut({ scope: 'local' })
  }, [])

  const value = useMemo<SessionValue>(
    () => ({
      me: userId ? (meQuery.data ?? null) : null,
      loading: initializing || (userId !== null && meQuery.isPending),
      error: userId ? meQuery.error : null,
      signOut,
    }),
    [
      userId,
      meQuery.data,
      meQuery.isPending,
      meQuery.error,
      initializing,
      signOut,
    ],
  )

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  )
}

export function useMe(): SessionValue {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useMe must be used inside <SessionProvider>')
  return value
}
