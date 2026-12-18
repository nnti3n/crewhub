import { describeAccess, TOTAL_DIVISIONS } from '@/lib/access'
import type { Me } from '@/lib/session'

/** The first thing a reviewer reads after sign-in: who they are and what this role can see. */
export function AccessBanner({ me }: { me: Me }) {
  return (
    <div className="border-b bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-50">
      <p
        data-testid="access-banner"
        className="mx-auto max-w-6xl px-4 py-2 text-sm"
      >
        <span className="font-medium">Signed in as:</span>{' '}
        {describeAccess(me, TOTAL_DIVISIONS)}
      </p>
    </div>
  )
}
