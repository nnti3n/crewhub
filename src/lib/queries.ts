import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { Database } from './database.types'
import { unwrap } from './errors'
import { supabase } from './supabase'

type Tables = Database['public']['Tables']

export type Job = Tables['jobs']['Row'] & { divisions: { name: string } | null }
export type JobMargin = Database['public']['Views']['job_margins']['Row']
export type Material = Tables['materials']['Row']
/** No hourly_rate: staff see their own timesheets, and a rate is money. */
export type JobTimesheet = Pick<
  Tables['timesheets']['Row'],
  'id' | 'work_date' | 'hours' | 'status' | 'user_id'
> & { profiles: { full_name: string } | null }

/** One of the user's own timesheets. No hourly_rate: rates are money. */
export type MyTimesheet = Pick<
  Tables['timesheets']['Row'],
  | 'id'
  | 'job_id'
  | 'division_id'
  | 'user_id'
  | 'work_date'
  | 'hours'
  | 'status'
  | 'note'
  | 'reviewed_at'
> & { jobs: { name: string } | null }
/** A submitted timesheet in a division the user manages. No hourly_rate. */
export type QueueTimesheet = MyTimesheet & {
  profiles: { full_name: string } | null
}
export type AuditEntry = Pick<
  Tables['audit_log']['Row'],
  'id' | 'table_name' | 'row_id' | 'action' | 'actor_id' | 'at' | 'old' | 'new'
> & {
  /** `null` when profiles RLS hides the actor (no shared division) or there is none. */
  actorName: string | null
}
export type TimesheetDraft = {
  job_id: string
  division_id: string
  work_date: string
  hours: number
}

type Options = { enabled?: boolean }

const JOB_COLUMNS =
  'id, division_id, name, client_name, site_suburb, status, created_at, divisions(name)'

/** Jobs RLS lets this user read, optionally in one division. Newest first. */
export function useJobs(divisionId?: string) {
  return useQuery({
    queryKey: ['jobs', divisionId],
    queryFn: async (): Promise<Job[]> => {
      let q = supabase
        .from('jobs')
        .select(JOB_COLUMNS)
        .order('created_at', { ascending: false })
        .order('name')
      if (divisionId) q = q.eq('division_id', divisionId)
      return unwrap(await q)
    },
  })
}

/** One job, or `null` when it does not exist, RLS hides it, or the id is not a UUID. */
export function useJob(id: string) {
  return useQuery({
    queryKey: ['job', id],
    queryFn: async (): Promise<Job | null> => {
      const res = await supabase
        .from('jobs')
        .select(JOB_COLUMNS)
        .eq('id', id)
        .maybeSingle()
      // 22P02: invalid_text_representation, i.e. `/jobs/not-a-uuid`.
      if (res.error?.code === '22P02') return null
      return unwrap(res)
    },
  })
}

/**
 * Budget and margin per job. RLS returns rows only for divisions the user manages
 * (all for the admin), so a missing row means "no money access for this job".
 */
export function useJobMargins({ enabled = true }: Options = {}) {
  return useQuery({
    queryKey: ['margins'],
    queryFn: async (): Promise<JobMargin[]> =>
      unwrap(await supabase.from('job_margins').select('*')),
    enabled,
  })
}

export function useMaterials(jobId: string, { enabled = true }: Options = {}) {
  return useQuery({
    queryKey: ['materials', jobId],
    queryFn: async (): Promise<Material[]> =>
      unwrap(
        await supabase
          .from('materials')
          .select('*')
          .eq('job_id', jobId)
          .order('purchased_on', { ascending: false }),
      ),
    enabled,
  })
}

/** The job's timesheets RLS returns: staff get their own, managers the whole division. */
export function useJobTimesheets(jobId: string) {
  return useQuery({
    queryKey: ['timesheets', 'job', jobId],
    queryFn: async (): Promise<JobTimesheet[]> =>
      unwrap(
        await supabase
          .from('timesheets')
          .select(
            'id, work_date, hours, status, user_id, profiles!timesheets_user_id_fkey(full_name)',
          )
          .eq('job_id', jobId)
          .order('work_date', { ascending: false }),
      ),
  })
}

const TIMESHEET_COLUMNS =
  'id, job_id, division_id, user_id, work_date, hours, status, note, reviewed_at, jobs(name)'

/** The signed-in user's own timesheets, newest work date first. */
export function useMyTimesheets(
  userId: string,
  { enabled = true }: Options = {},
) {
  return useQuery({
    queryKey: ['timesheets', 'mine', userId],
    queryFn: async (): Promise<MyTimesheet[]> =>
      unwrap(
        await supabase
          .from('timesheets')
          .select(TIMESHEET_COLUMNS)
          .eq('user_id', userId)
          .order('work_date', { ascending: false }),
      ),
    enabled,
  })
}

/**
 * Submitted timesheets in the divisions this user manages, the user's own included (they
 * show without Approve). Filtered by division so vic's own Carpentry row, which he reads
 * as staff, does not appear in his Civil queue.
 */
export function useApprovalQueue(managedDivisionIds: string[]) {
  return useQuery({
    queryKey: ['timesheets', 'queue', managedDivisionIds],
    queryFn: async (): Promise<QueueTimesheet[]> =>
      unwrap(
        await supabase
          .from('timesheets')
          .select(
            `${TIMESHEET_COLUMNS}, profiles!timesheets_user_id_fkey(full_name)`,
          )
          .eq('status', 'submitted')
          .in('division_id', managedDivisionIds)
          .order('work_date', { ascending: true }),
      ),
    enabled: managedDivisionIds.length > 0,
  })
}

export const AUDIT_LIMIT = 100

/**
 * The latest audit rows RLS returns (managers: their divisions; admin: all), with actor
 * names. audit_log has no FK to profiles, so names come from a second query; profiles RLS
 * returns only people who share a division with the viewer.
 */
export function useAuditLog() {
  return useQuery({
    queryKey: ['audit'],
    queryFn: async (): Promise<AuditEntry[]> => {
      const rows = unwrap(
        await supabase
          .from('audit_log')
          .select('id, table_name, row_id, action, actor_id, at, old, new')
          .order('at', { ascending: false })
          .order('id', { ascending: false })
          .limit(AUDIT_LIMIT),
      )
      const actorIds = [
        ...new Set(rows.flatMap((r) => (r.actor_id ? [r.actor_id] : []))),
      ]
      const names = new Map<string, string>()
      if (actorIds.length > 0) {
        const people = unwrap(
          await supabase
            .from('profiles')
            .select('id, full_name')
            .in('id', actorIds),
        )
        for (const p of people) names.set(p.id, p.full_name)
      }
      return rows.map((r) => ({
        ...r,
        actorName: r.actor_id ? (names.get(r.actor_id) ?? null) : null,
      }))
    },
  })
}

/**
 * Timesheet writes change the lists, the job's margin and the audit log. The lists are
 * refreshed on error too: an error such as `timesheet is not pending` usually means another
 * visitor changed the row, so the stale row must leave the screen.
 */
function useTimesheetMutation<Vars>(
  mutationFn: (vars: Vars) => Promise<void>,
  successMessage: string,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => {
      toast.success(successMessage)
    },
    // The Postgres message, e.g. `timesheet not found` or `cannot review your own timesheet`.
    onError: (error: Error) => {
      toast.error(error.message)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['timesheets'] })
      void queryClient.invalidateQueries({ queryKey: ['margins'] })
      void queryClient.invalidateQueries({ queryKey: ['audit'] })
    },
  })
}

/**
 * Logs the user's own time. Status and note take their defaults ('submitted', null) and
 * a trigger sets hourly_rate, so neither is sent. division_id is required by the insert
 * type; a trigger overwrites it from the job anyway.
 */
export function useSubmitTimesheet(userId: string) {
  return useTimesheetMutation(async (draft: TimesheetDraft) => {
    const row = { ...draft, user_id: userId }
    unwrap(
      await supabase
        .from('timesheets')
        // The generated Insert type requires hourly_rate; the DB trigger sets it.
        .insert(row as Tables['timesheets']['Insert']),
    )
  }, 'Timesheet submitted')
}

/**
 * Edits the date and hours of the user's own submitted or rejected row. The job cannot
 * change (the DB guard refuses it). Editing a rejected row resubmits it server-side.
 */
export function useEditTimesheet() {
  return useTimesheetMutation(
    async ({
      id,
      work_date,
      hours,
    }: {
      id: string
      work_date: string
      hours: number
    }) => {
      const updated = unwrap(
        await supabase
          .from('timesheets')
          .update({ work_date, hours })
          .eq('id', id)
          .select('id'),
      )
      // RLS filters the UPDATE silently: 0 rows means it was reviewed since the page loaded.
      if (updated.length === 0) {
        throw new Error('This timesheet can no longer be edited')
      }
    },
    'Timesheet updated',
  )
}

export function useApprove() {
  return useTimesheetMutation(async (p_id: string) => {
    unwrap(await supabase.rpc('approve_timesheet', { p_id }))
  }, 'Timesheet approved')
}

export function useReject() {
  return useTimesheetMutation(
    async ({ p_id, p_note }: { p_id: string; p_note: string }) => {
      unwrap(await supabase.rpc('reject_timesheet', { p_id, p_note }))
    },
    'Timesheet rejected',
  )
}
