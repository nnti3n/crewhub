import { ArrowLeftIcon } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import {
  formatDate,
  Money,
  OverBudgetBadge,
  QueryState,
  StatusBadge,
} from '@/components/JobBits'
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { canSeeMoney } from '@/lib/access'
import {
  useJob,
  useJobMargins,
  useJobTimesheets,
  useMaterials,
  type Job,
  type JobMargin,
  type JobTimesheet,
  type Material,
} from '@/lib/queries'
import { formatAud } from '@/lib/money'
import { useMe, type Me } from '@/lib/session'
import { cn } from '@/lib/utils'

function BackLink() {
  return (
    <Link
      to="/jobs"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeftIcon className="size-4" aria-hidden="true" />
      All jobs
    </Link>
  )
}

function Header({ job }: { job: Job }) {
  return (
    <header className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 text-xl font-semibold break-words">
          {job.name}
        </h1>
        <StatusBadge status={job.status} />
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Client</dt>
          <dd className="break-words">{job.client_name}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Site suburb</dt>
          <dd>{job.site_suburb}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Division</dt>
          <dd>{job.divisions?.name}</dd>
        </div>
      </dl>
    </header>
  )
}

/** A figure from the margins view. The view coalesces costs to 0; a null still shows `—`. */
function Amount({ value }: { value: number | null }) {
  return (
    <span
      className={cn(
        'tabular-nums',
        value !== null && value < 0 && 'text-destructive',
      )}
    >
      {formatAud(value)}
    </span>
  )
}

function MarginCard({ margin }: { margin: JobMargin }) {
  const rows = [
    ['Contract value', margin.contract_value],
    ['Budget', margin.budget],
    ['Labour', margin.labour_cost],
    ['Materials', margin.materials_cost],
  ] as const
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Margin</h2>
        </CardTitle>
        {margin.over_budget && (
          <CardAction>
            <OverBudgetBadge />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd>
                <Amount value={value} />
              </dd>
            </div>
          ))}
          <div>
            <dt className="text-xs text-muted-foreground">Margin</dt>
            <dd className="font-semibold">
              <Amount value={margin.margin} />
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  )
}

function MaterialsSection({ materials }: { materials: Material[] }) {
  if (materials.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">No materials recorded.</p>
    )
  }
  return (
    <>
      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Description</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead>Purchased</TableHead>
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {materials.map((m) => (
              <TableRow key={m.id}>
                <TableCell className="whitespace-normal">
                  {m.description}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {m.supplier}
                </TableCell>
                <TableCell>{formatDate(m.purchased_on)}</TableCell>
                <TableCell className="text-right">
                  <Money value={m.amount} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul role="list" aria-label="Materials" className="space-y-2 md:hidden">
        {materials.map((m) => (
          <li
            key={m.id}
            className="min-w-0 rounded-xl p-3 text-sm ring-1 ring-foreground/10"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 font-medium break-words">
                {m.description}
              </span>
              <Money value={m.amount} />
            </div>
            <p className="break-words text-muted-foreground">
              {m.supplier} · {formatDate(m.purchased_on)}
            </p>
          </li>
        ))}
      </ul>
    </>
  )
}

function TimesheetsSection({ timesheets }: { timesheets: JobTimesheet[] }) {
  if (timesheets.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No timesheets on this job yet.
      </p>
    )
  }
  return (
    <>
      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Person</TableHead>
              <TableHead className="text-right">Hours</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {timesheets.map((t) => (
              <TableRow key={t.id}>
                <TableCell>{formatDate(t.work_date)}</TableCell>
                <TableCell>{t.profiles?.full_name}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {t.hours}
                </TableCell>
                <TableCell>
                  <StatusBadge status={t.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul role="list" aria-label="Timesheets" className="space-y-2 md:hidden">
        {timesheets.map((t) => (
          <li
            key={t.id}
            className="flex items-center justify-between gap-2 rounded-xl p-3 text-sm ring-1 ring-foreground/10"
          >
            <div className="min-w-0">
              <p className="font-medium break-words">{t.profiles?.full_name}</p>
              <p className="text-muted-foreground">
                {formatDate(t.work_date)} · {t.hours} h
              </p>
            </div>
            <StatusBadge status={t.status} />
          </li>
        ))}
      </ul>
    </>
  )
}

/** Managers of the job's division and the admin see every timesheet; staff their own. */
function seesAllTimesheets(me: Me, job: Job): boolean {
  return (
    me.isAdmin ||
    me.memberships.some(
      (m) => m.divisionId === job.division_id && m.role === 'manager',
    )
  )
}

function JobBody({ job, me }: { job: Job; me: Me | null }) {
  const showMoney = me ? canSeeMoney(me) : false
  const marginsQuery = useJobMargins({ enabled: showMoney })
  // Money is per job: vic manages Civil but is staff in Carpentry, so a Carpentry job has
  // no margin row for him. No row: no margin card and no materials.
  const margin = marginsQuery.data?.find((m) => m.job_id === job.id) ?? null
  const materialsQuery = useMaterials(job.id, { enabled: margin !== null })
  const timesheetsQuery = useJobTimesheets(job.id)

  return (
    <div className="space-y-6">
      <BackLink />
      <Header job={job} />
      {showMoney && marginsQuery.error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load the margin: {marginsQuery.error.message}
        </p>
      )}
      {margin && (
        <>
          <MarginCard margin={margin} />
          <section className="space-y-3">
            <h2 className="text-base font-semibold">Materials</h2>
            <QueryState query={materialsQuery} label="materials">
              <MaterialsSection materials={materialsQuery.data ?? []} />
            </QueryState>
          </section>
        </>
      )}
      <section className="space-y-3">
        <h2 className="text-base font-semibold">Timesheets</h2>
        {me && !seesAllTimesheets(me, job) && (
          <p className="text-sm text-muted-foreground">
            You see your own timesheets only.
          </p>
        )}
        <QueryState query={timesheetsQuery} label="timesheets">
          <TimesheetsSection timesheets={timesheetsQuery.data ?? []} />
        </QueryState>
      </section>
    </div>
  )
}

export default function JobDetail() {
  const { id = '' } = useParams()
  const { me } = useMe()
  const jobQuery = useJob(id)

  return (
    <QueryState query={jobQuery} label="the job">
      {jobQuery.data ? (
        <JobBody job={jobQuery.data} me={me} />
      ) : (
        <div className="space-y-4">
          <BackLink />
          <p className="text-sm">Job not found.</p>
        </div>
      )}
    </QueryState>
  )
}
