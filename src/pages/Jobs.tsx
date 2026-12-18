import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Money,
  OverBudgetBadge,
  QueryState,
  StatusBadge,
} from '@/components/JobBits'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { canSeeMoney } from '@/lib/access'
import { useJobMargins, useJobs, type Job, type JobMargin } from '@/lib/queries'
import { useMe } from '@/lib/session'

type Division = { id: string; name: string }

/** Divisions that appear in the jobs RLS returned, sorted by name. */
function divisionsOf(jobs: Job[]): Division[] {
  const byId = new Map<string, string>()
  for (const j of jobs) {
    byId.set(j.division_id, j.divisions?.name ?? 'Unknown division')
  }
  return [...byId]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

function DivisionFilter({
  divisions,
  value,
  onChange,
}: {
  divisions: Division[]
  value: string
  onChange: (id: string) => void
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Division</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
      >
        <option value="">All divisions</option>
        {divisions.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>
    </label>
  )
}

type MoneyStatus = 'pending' | 'error' | 'success'

type MoneyProps = {
  showMoney: boolean
  moneyStatus: MoneyStatus
  marginFor: (jobId: string) => JobMargin | null
}

function BudgetCell({
  margin,
  status,
}: {
  margin: JobMargin | null
  status: MoneyStatus
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Money value={margin ? margin.budget : null} status={status} />
      {margin?.over_budget && <OverBudgetBadge />}
    </span>
  )
}

function JobsTable({
  jobs,
  showMoney,
  moneyStatus,
  marginFor,
}: { jobs: Job[] } & MoneyProps) {
  return (
    <div className="hidden lg:block">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Job</TableHead>
            <TableHead>Client</TableHead>
            <TableHead>Suburb</TableHead>
            <TableHead>Division</TableHead>
            <TableHead>Status</TableHead>
            {showMoney && <TableHead className="text-right">Budget</TableHead>}
            {showMoney && <TableHead className="text-right">Margin</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {jobs.map((job) => {
            const margin = marginFor(job.id)
            return (
              <TableRow key={job.id}>
                <TableCell className="font-medium whitespace-normal">
                  <Link to={`/jobs/${job.id}`} className="hover:underline">
                    {job.name}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-normal">
                  {job.client_name}
                </TableCell>
                <TableCell>{job.site_suburb}</TableCell>
                <TableCell>{job.divisions?.name}</TableCell>
                <TableCell>
                  <StatusBadge status={job.status} />
                </TableCell>
                {showMoney && (
                  <TableCell className="text-right">
                    <BudgetCell margin={margin} status={moneyStatus} />
                  </TableCell>
                )}
                {showMoney && (
                  <TableCell className="text-right">
                    <Money
                      value={margin ? margin.margin : null}
                      status={moneyStatus}
                    />
                  </TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

/** Phones and tablets: one card per job, nothing scrolls sideways. */
function JobCards({
  jobs,
  showMoney,
  moneyStatus,
  marginFor,
}: { jobs: Job[] } & MoneyProps) {
  return (
    <ul
      role="list"
      aria-label="Jobs"
      className="grid gap-3 sm:grid-cols-2 lg:hidden"
    >
      {jobs.map((job) => {
        const margin = marginFor(job.id)
        return (
          <li
            key={job.id}
            className="min-w-0 space-y-2 rounded-xl p-4 text-sm ring-1 ring-foreground/10"
          >
            <div className="flex items-start justify-between gap-2">
              <Link
                to={`/jobs/${job.id}`}
                className="min-w-0 font-medium break-words hover:underline"
              >
                {job.name}
              </Link>
              <StatusBadge status={job.status} />
            </div>
            <p className="break-words text-muted-foreground">
              {job.client_name} · {job.site_suburb}
            </p>
            <p className="text-muted-foreground">{job.divisions?.name}</p>
            {showMoney && (
              <dl className="grid grid-cols-2 gap-2 border-t pt-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Budget</dt>
                  <dd>
                    <BudgetCell margin={margin} status={moneyStatus} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Margin</dt>
                  <dd>
                    <Money
                      value={margin ? margin.margin : null}
                      status={moneyStatus}
                    />
                  </dd>
                </div>
              </dl>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export default function Jobs() {
  const { me } = useMe()
  const showMoney = me ? canSeeMoney(me) : false
  const jobsQuery = useJobs()
  // Staff never request money: RLS would return 0 rows, so skip the round trip.
  const marginsQuery = useJobMargins({ enabled: showMoney })
  const [params, setParams] = useSearchParams()
  const division = params.get('division') ?? ''

  const allJobs = useMemo(() => jobsQuery.data ?? [], [jobsQuery.data])
  const divisions = useMemo(() => divisionsOf(allJobs), [allJobs])
  const jobs = division
    ? allJobs.filter((j) => j.division_id === division)
    : allJobs

  const marginsById = useMemo(
    () => new Map((marginsQuery.data ?? []).map((m) => [m.job_id, m])),
    [marginsQuery.data],
  )
  const money: MoneyProps = {
    showMoney,
    moneyStatus: marginsQuery.status,
    marginFor: (jobId) => marginsById.get(jobId) ?? null,
  }

  const setDivision = (id: string) =>
    setParams(id ? { division: id } : {}, { replace: true })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Jobs</h1>
        {divisions.length > 1 && (
          <DivisionFilter
            divisions={divisions}
            value={division}
            onChange={setDivision}
          />
        )}
      </div>
      <QueryState query={jobsQuery} label="jobs">
        {showMoney && marginsQuery.error && (
          <p role="alert" className="text-sm text-destructive">
            Could not load budgets: {marginsQuery.error.message}
          </p>
        )}
        {jobs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No jobs to show.</p>
        ) : (
          <>
            <JobsTable jobs={jobs} {...money} />
            <JobCards jobs={jobs} {...money} />
          </>
        )}
      </QueryState>
    </div>
  )
}
