import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import type { Database } from '@/lib/database.types'
import { formatAud } from '@/lib/money'
import { cn } from '@/lib/utils'

type Enums = Database['public']['Enums']

const STATUS_VARIANT = {
  quoted: 'outline',
  active: 'default',
  complete: 'secondary',
  submitted: 'outline',
  approved: 'secondary',
  rejected: 'destructive',
} as const

const STATUS_LABEL = {
  quoted: 'Quoted',
  active: 'Active',
  complete: 'Complete',
  submitted: 'Submitted',
  approved: 'Approved',
  rejected: 'Rejected',
} as const

export function StatusBadge({
  status,
}: {
  status: Enums['job_status'] | Enums['timesheet_status']
}) {
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>
}

export function OverBudgetBadge() {
  return <Badge variant="destructive">Over budget</Badge>
}

function Unavailable({ label, title }: { label: string; title: string }) {
  return (
    <span title={title} className="text-muted-foreground">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}

/**
 * A money value. `null` means RLS returned no money row for this job (e.g. a manager who
 * is only staff in this job's division): show a dash labelled "No access", never `$0`.
 * `status` is the state of the margins query, so a slow or failed load never reads as
 * "No access".
 */
export function Money({
  value,
  status = 'success',
}: {
  value: number | null
  status?: 'pending' | 'error' | 'success'
}) {
  if (status === 'pending') {
    return <Unavailable label="Loading" title="Loading" />
  }
  if (status === 'error') {
    return <Unavailable label="Not loaded" title="Could not load money" />
  }
  if (value === null) {
    return (
      <Unavailable label="No access" title="No money access for this job" />
    )
  }
  return (
    <span className={cn('tabular-nums', value < 0 && 'text-destructive')}>
      {formatAud(value)}
    </span>
  )
}

/** Loading / error / content for a query, so every section reads the same. */
export function QueryState({
  query,
  label,
  children,
}: {
  query: { isPending: boolean; error: Error | null }
  label: string
  children: ReactNode
}) {
  if (query.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load {label}: {query.error.message}
      </p>
    )
  }
  if (query.isPending) {
    return (
      <p className="text-sm text-muted-foreground" aria-live="polite">
        Loading {label}…
      </p>
    )
  }
  return <>{children}</>
}

const dateFormat = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})

/** A Postgres `date` (`2026-12-10`) as `10 Dec 2026`, with no time-zone shift. */
export function formatDate(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? isoDate : dateFormat.format(d)
}
