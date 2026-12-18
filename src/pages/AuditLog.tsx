import { QueryState } from '@/components/JobBits'
import { Badge } from '@/components/ui/badge'
import { canSeeAuditLog } from '@/lib/access'
import { AUDIT_LIMIT, useAuditLog, type AuditEntry } from '@/lib/queries'
import { useMe } from '@/lib/session'

const TABLE_LABEL: Record<string, string> = {
  jobs: 'Job',
  job_financials: 'Job financials',
  materials: 'Material',
  timesheets: 'Timesheet',
}

const ACTION_LABEL: Record<string, string> = {
  INSERT: 'Created',
  UPDATE: 'Updated',
  DELETE: 'Deleted',
}

/**
 * Fields left out of the diff. Ids and review stamps are noise in a short diff;
 * hourly_rate is a pay rate, and the UI shows no rates anywhere.
 */
const HIDDEN_FIELDS = new Set([
  'id',
  'hourly_rate',
  'reviewed_by',
  'reviewed_at',
  'created_at',
])
const MAX_FIELDS = 4

function isShown(key: string): boolean {
  return !HIDDEN_FIELDS.has(key) && !key.endsWith('_id')
}

type JsonObject = Record<string, unknown>

function asObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {}
}

/** Longest value shown in a diff line; text columns have no length limit in the DB. */
const MAX_VALUE_LENGTH = 60

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return text.length > MAX_VALUE_LENGTH
    ? `${text.slice(0, MAX_VALUE_LENGTH)}…`
    : text
}

/** e.g. `status: submitted → approved` for updates, `hours: 7.5` for inserts. */
function describeChanges(
  entry: Pick<AuditEntry, 'action' | 'old' | 'new'>,
): string[] {
  const before = asObject(entry.old)
  const after = asObject(entry.new)
  if (entry.action === 'UPDATE') {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    return keys
      .filter(
        (k) =>
          isShown(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]),
      )
      .map((k) => `${k}: ${show(before[k])} → ${show(after[k])}`)
  }
  const row = entry.action === 'DELETE' ? before : after
  return Object.keys(row)
    .filter((k) => isShown(k) && row[k] !== null && row[k] !== undefined)
    .map((k) => `${k}: ${show(row[k])}`)
}

const timeFormat = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Australia/Brisbane',
})

function Actor({ entry }: { entry: AuditEntry }) {
  if (entry.actorName) return <>{entry.actorName}</>
  if (!entry.actor_id) return <>System</>
  // profiles RLS hides people who share no division with the viewer.
  return <span title={`User ${entry.actor_id.slice(0, 8)}`}>Someone</span>
}

function Entry({ entry }: { entry: AuditEntry }) {
  const changes = describeChanges(entry)
  const shown = changes.slice(0, MAX_FIELDS)
  return (
    <li className="space-y-1 rounded-xl p-3 text-sm ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <time
          dateTime={entry.at}
          className="text-muted-foreground tabular-nums"
        >
          {timeFormat.format(new Date(entry.at))}
        </time>
        <span className="font-medium">
          <Actor entry={entry} />
        </span>
        <Badge variant="outline">
          {TABLE_LABEL[entry.table_name] ?? entry.table_name}
        </Badge>
        <span>{ACTION_LABEL[entry.action] ?? entry.action}</span>
      </div>
      {shown.length > 0 && (
        <ul className="space-y-0.5 font-mono text-xs break-words text-muted-foreground">
          {shown.map((c) => (
            <li key={c}>{c}</li>
          ))}
          {changes.length > shown.length && (
            <li>+{changes.length - shown.length} more</li>
          )}
        </ul>
      )}
    </li>
  )
}

function AuditList() {
  const query = useAuditLog()
  const entries = query.data ?? []
  return (
    <QueryState query={query} label="the audit log">
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No changes recorded yet.
        </p>
      ) : (
        <ul role="list" aria-label="Audit log" className="space-y-2">
          {entries.map((e) => (
            <Entry key={e.id} entry={e} />
          ))}
        </ul>
      )}
    </QueryState>
  )
}

export default function AuditLog() {
  const { me } = useMe()
  // RLS returns 0 rows to staff anyway; say why instead of showing an empty list.
  if (!me || !canSeeAuditLog(me)) {
    return (
      <div className="space-y-2">
        <h1 className="text-xl font-semibold">Audit log</h1>
        <p className="text-sm text-muted-foreground">
          Managers and admins only
        </p>
      </div>
    )
  }
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Audit log</h1>
        <p className="text-sm text-muted-foreground">
          The latest {AUDIT_LIMIT} changes{' '}
          {me.isAdmin ? 'in every division' : 'in the divisions you manage'}.
        </p>
      </div>
      <AuditList />
    </div>
  )
}
