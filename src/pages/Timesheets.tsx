import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { formatDate, QueryState, StatusBadge } from '@/components/JobBits'
import {
  TimesheetForm,
  type TimesheetFormJob,
} from '@/components/TimesheetForm'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { canApprove } from '@/lib/access'
import {
  useApprovalQueue,
  useApprove,
  useEditTimesheet,
  useJobs,
  useMyTimesheets,
  useReject,
  useSubmitTimesheet,
  type MyTimesheet,
  type QueueTimesheet,
} from '@/lib/queries'
import { useMe, type Me } from '@/lib/session'

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}

const ROW_CLASS =
  'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl p-3 text-sm ring-1 ring-foreground/10'

/** Jobs the user can log time on: in a division they belong to, and not complete. */
function useLoggableJobs(me: Me): TimesheetFormJob[] {
  const jobsQuery = useJobs()
  return useMemo(() => {
    const mine = new Set(me.memberships.map((m) => m.divisionId))
    return (jobsQuery.data ?? [])
      .filter((j) => mine.has(j.division_id) && j.status !== 'complete')
      .map((j) => ({ id: j.id, name: j.name, division_id: j.division_id }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [jobsQuery.data, me.memberships])
}

function MyTimesheetRow({
  t,
  onEdit,
}: {
  t: MyTimesheet
  onEdit: (t: MyTimesheet) => void
}) {
  const editable = t.status === 'submitted' || t.status === 'rejected'
  return (
    <li className={ROW_CLASS}>
      <div className="min-w-0 space-y-1">
        <p className="font-medium break-words">{t.jobs?.name}</p>
        <p className="text-muted-foreground">
          {formatDate(t.work_date)} · {t.hours} h
        </p>
        {/* An approved row may still carry an old note; show it only while rejected. */}
        {t.status === 'rejected' && t.note && (
          <p className="break-words text-destructive">Rejected: {t.note}</p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <StatusBadge status={t.status} />
        {editable && (
          <Button variant="outline" size="sm" onClick={() => onEdit(t)}>
            Edit
          </Button>
        )}
      </div>
    </li>
  )
}

function EditDialog({
  editing,
  onClose,
}: {
  editing: MyTimesheet | null
  onClose: () => void
}) {
  const edit = useEditTimesheet()
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit timesheet</DialogTitle>
          <DialogDescription>
            {editing?.status === 'rejected'
              ? 'Saving sends it back for approval.'
              : 'You can change the date and hours. The job stays the same.'}
          </DialogDescription>
        </DialogHeader>
        {editing && (
          <TimesheetForm
            key={editing.id}
            label="Edit timesheet"
            submitLabel="Save"
            lockJob
            jobs={[
              {
                id: editing.job_id,
                name: editing.jobs?.name ?? 'This job',
                division_id: editing.division_id,
              },
            ]}
            initial={editing}
            pending={edit.isPending}
            onSubmit={async (v) => {
              await edit.mutateAsync({
                id: editing.id,
                work_date: v.work_date,
                hours: v.hours,
              })
              onClose()
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MyTimesheets({ me }: { me: Me }) {
  const query = useMyTimesheets(me.id)
  const jobs = useLoggableJobs(me)
  const submit = useSubmitTimesheet(me.id)
  const [editing, setEditing] = useState<MyTimesheet | null>(null)

  return (
    <Section title="My timesheets">
      <TimesheetForm
        label="Submit a timesheet"
        submitLabel="Submit"
        jobs={jobs}
        pending={submit.isPending}
        onSubmit={(v) => submit.mutateAsync(v)}
      />
      <QueryState query={query} label="your timesheets">
        {(query.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No timesheets yet.</p>
        ) : (
          <ul role="list" aria-label="My timesheets" className="space-y-2">
            {(query.data ?? []).map((t) => (
              <MyTimesheetRow key={t.id} t={t} onEdit={setEditing} />
            ))}
          </ul>
        )}
      </QueryState>
      <EditDialog editing={editing} onClose={() => setEditing(null)} />
    </Section>
  )
}

function RejectDialog({
  rejecting,
  onClose,
}: {
  rejecting: QueueTimesheet | null
  onClose: () => void
}) {
  const reject = useReject()
  const id = useId()
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    setNote('')
    setError(null)
    onClose()
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!rejecting) return
    const trimmed = note.trim()
    if (!trimmed) {
      setError('Say why, so they can fix it.')
      return
    }
    try {
      await reject.mutateAsync({ p_id: rejecting.id, p_note: trimmed })
      close()
    } catch {
      // onError already showed the Postgres message in a toast.
    }
  }

  return (
    <Dialog open={rejecting !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <form
          noValidate
          onSubmit={(e) => void handleSubmit(e)}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>Reject timesheet</DialogTitle>
            <DialogDescription>
              {rejecting &&
                `${rejecting.profiles?.full_name ?? 'Someone'} · ${rejecting.jobs?.name ?? ''} · ${formatDate(rejecting.work_date)} · ${rejecting.hours} h`}
            </DialogDescription>
          </DialogHeader>
          <label className="grid gap-1 text-sm" htmlFor={id}>
            <span className="text-muted-foreground">Reason</span>
            <textarea
              id={id}
              value={note}
              rows={3}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              aria-invalid={error ? true : undefined}
              className="w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm dark:bg-input/30"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={reject.isPending}
            >
              Reject timesheet
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ApprovalQueue({
  me,
  managedDivisionIds,
}: {
  me: Me
  managedDivisionIds: string[]
}) {
  const query = useApprovalQueue(managedDivisionIds)
  const approve = useApprove()
  const [rejecting, setRejecting] = useState<QueueTimesheet | null>(null)

  return (
    <Section title="Waiting for my approval">
      <QueryState query={query} label="the approval queue">
        {(query.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing is waiting for approval.
          </p>
        ) : (
          <ul
            role="list"
            aria-label="Waiting for my approval"
            className="space-y-2"
          >
            {(query.data ?? []).map((t) => {
              const busy = approve.isPending && approve.variables === t.id
              return (
                <li key={t.id} className={ROW_CLASS}>
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium break-words">
                      {t.profiles?.full_name ?? 'Someone'}
                    </p>
                    <p className="break-words text-muted-foreground">
                      {t.jobs?.name} · {formatDate(t.work_date)} · {t.hours} h
                    </p>
                  </div>
                  {canApprove(me, t) ? (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => approve.mutate(t.id)}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setRejecting(t)}
                      >
                        Reject
                      </Button>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t.user_id === me.id
                        ? 'Your own: another manager reviews it'
                        : 'You cannot review this one'}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </QueryState>
      <RejectDialog rejecting={rejecting} onClose={() => setRejecting(null)} />
    </Section>
  )
}

export default function Timesheets() {
  const { me } = useMe()
  const managedDivisionIds = useMemo(
    () =>
      (me?.memberships ?? [])
        .filter((m) => m.role === 'manager')
        .map((m) => m.divisionId)
        .sort(),
    [me],
  )
  if (!me) return null

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Timesheets</h1>
      {me.isAdmin ? (
        // The demo admin is read-only: RLS gives it no insert/update and the RPCs refuse it.
        <p className="text-sm text-muted-foreground">
          The demo admin is read-only: it can see every job&apos;s timesheets on
          the job pages, but cannot submit, edit, approve or reject.
        </p>
      ) : (
        <>
          {managedDivisionIds.length > 0 && (
            <ApprovalQueue me={me} managedDivisionIds={managedDivisionIds} />
          )}
          <MyTimesheets me={me} />
        </>
      )}
    </div>
  )
}
