import { useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export const MIN_HOURS = 0.25
export const MAX_HOURS = 14

export type TimesheetFormJob = { id: string; name: string; division_id: string }
export type TimesheetFormValues = {
  job_id: string
  division_id: string
  work_date: string
  hours: number
}

/** Today in the browser's time zone, as `YYYY-MM-DD` for `<input type="date">`. */
export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** `null` when valid, otherwise the message to show. Mirrors the UI rule 0.25–14 h. */
export function validateHours(raw: string): string | null {
  const hours = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(hours)) {
    return 'Enter the hours worked.'
  }
  if (hours < MIN_HOURS || hours > MAX_HOURS || (hours * 4) % 1 !== 0) {
    return `Hours must be between ${MIN_HOURS} and ${MAX_HOURS}, in steps of 0.25.`
  }
  return null
}

const SELECT_CLASS =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30'

/**
 * Submit or edit one timesheet. In edit mode the job is fixed: the DB guard refuses a
 * job change, so the select is disabled.
 */
export function TimesheetForm({
  jobs,
  initial,
  lockJob = false,
  label,
  submitLabel,
  pending,
  onSubmit,
}: {
  jobs: TimesheetFormJob[]
  initial?: { job_id: string; work_date: string; hours: number }
  lockJob?: boolean
  /** Accessible name of the form, e.g. "Submit a timesheet". */
  label: string
  submitLabel: string
  pending: boolean
  onSubmit: (values: TimesheetFormValues) => Promise<unknown>
}) {
  const id = useId()
  const [jobId, setJobId] = useState(initial?.job_id ?? '')
  const [workDate, setWorkDate] = useState(initial?.work_date ?? todayIso())
  const [hours, setHours] = useState(initial ? String(initial.hours) : '')
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const job = jobs.find((j) => j.id === jobId)
    const problem = !job
      ? 'Choose a job.'
      : !workDate
        ? 'Choose a date.'
        : validateHours(hours)
    if (problem || !job) {
      setError(problem)
      return
    }
    setError(null)
    try {
      await onSubmit({
        job_id: job.id,
        division_id: job.division_id,
        work_date: workDate,
        hours: Number(hours),
      })
      if (!initial) setHours('')
    } catch {
      // The mutation's onError already shows a toast with the Postgres message.
    }
  }

  return (
    <form
      aria-label={label}
      noValidate
      onSubmit={(e) => void handleSubmit(e)}
      className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end"
    >
      <label className="grid gap-1 text-sm" htmlFor={`${id}-job`}>
        <span className="text-muted-foreground">Job</span>
        <select
          id={`${id}-job`}
          value={jobId}
          disabled={lockJob}
          onChange={(e) => setJobId(e.target.value)}
          className={SELECT_CLASS}
        >
          <option value="">Choose a job…</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm" htmlFor={`${id}-date`}>
        <span className="text-muted-foreground">Date</span>
        <Input
          id={`${id}-date`}
          type="date"
          value={workDate}
          onChange={(e) => setWorkDate(e.target.value)}
        />
      </label>
      <label className="grid gap-1 text-sm" htmlFor={`${id}-hours`}>
        <span className="text-muted-foreground">Hours</span>
        <Input
          id={`${id}-hours`}
          type="number"
          inputMode="decimal"
          min={MIN_HOURS}
          max={MAX_HOURS}
          step={0.25}
          value={hours}
          onChange={(e) => setHours(e.target.value)}
          aria-invalid={error ? true : undefined}
        />
      </label>
      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : submitLabel}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive sm:col-span-4">
          {error}
        </p>
      )}
    </form>
  )
}
