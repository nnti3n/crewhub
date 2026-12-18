import type { Me } from './session'

/**
 * The demo company's (Ridgeline Building Group) 3 divisions, with the fixed ids from the
 * seed: Landscaping, Carpentry, Civil. Non-admins cannot list or count divisions from the
 * client: RLS only returns their own.
 */
export const DIVISION_IDS = [
  'd0000000-0000-4000-8000-000000000001',
  'd0000000-0000-4000-8000-000000000002',
  'd0000000-0000-4000-8000-000000000003',
] as const

export const TOTAL_DIVISIONS = DIVISION_IDS.length

type Membership = Me['memberships'][number]

function isManager(me: Me): boolean {
  return me.memberships.some((m) => m.role === 'manager')
}

/** Managers first, then by division name, so the banner never depends on row order. */
function byRoleThenName(a: Membership, b: Membership): number {
  if (a.role !== b.role) return a.role === 'manager' ? -1 : 1
  return a.division.localeCompare(b.division)
}

/** Money (budgets, margins, rates) is visible to the admin and to managers. */
export function canSeeMoney(me: Me): boolean {
  return me.isAdmin || isManager(me)
}

/** The audit log is readable by the admin and by managers (RLS limits rows to their divisions). */
export function canSeeAuditLog(me: Me): boolean {
  return me.isAdmin || isManager(me)
}

/**
 * Mirrors `approve_timesheet`: a manager of the row's division, not the row's owner, and
 * only while it is submitted. The demo admin is read-only and approves nothing.
 */
export function canApprove(
  me: Me,
  ts: { division_id: string; user_id: string; status: string },
): boolean {
  if (me.isAdmin || ts.status !== 'submitted' || ts.user_id === me.id) {
    return false
  }
  return me.memberships.some(
    (m) => m.divisionId === ts.division_id && m.role === 'manager',
  )
}

/** Banner text, e.g. `Landscaping · staff — you can see 1 of 3 divisions, no money`. */
export function describeAccess(me: Me, totalDivisions: number): string {
  if (me.isAdmin) {
    return `Admin (read-only) — you can see ${totalDivisions} of ${totalDivisions} divisions`
  }
  const roles = [...me.memberships]
    .sort(byRoleThenName)
    .map((m) => `${m.division} · ${m.role}`)
  const who = roles.length > 0 ? roles.join(', ') : 'No division'
  const seen = new Set(me.memberships.map((m) => m.divisionId)).size
  const money = canSeeMoney(me) ? '' : ', no money'
  return `${who} — you can see ${seen} of ${totalDivisions} divisions${money}`
}
