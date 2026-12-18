import { canApprove, canSeeMoney, describeAccess } from './access'
import type { Me } from './session'

const L = 'd0000000-0000-4000-8000-000000000001'
const C = 'd0000000-0000-4000-8000-000000000002'
const V = 'd0000000-0000-4000-8000-000000000003'

const lena: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  name: 'Lena Park',
  isAdmin: false,
  memberships: [{ divisionId: L, division: 'Landscaping', role: 'staff' }],
}
const liam: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  name: 'Liam Ross',
  isAdmin: false,
  memberships: [{ divisionId: L, division: 'Landscaping', role: 'manager' }],
}
const cara = { id: 'aaaaaaaa-0000-4000-8000-000000000003' }
const vic: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000005',
  name: 'Vic Moreno',
  isAdmin: false,
  // Carpentry listed first on purpose: the banner must not depend on row order.
  memberships: [
    { divisionId: C, division: 'Carpentry', role: 'staff' },
    { divisionId: V, division: 'Civil', role: 'manager' },
  ],
}
const ada: Me = {
  id: 'aaaaaaaa-0000-4000-8000-000000000006',
  name: 'Ada Grant',
  isAdmin: true,
  memberships: [],
}

describe('describeAccess', () => {
  test('staff in one division', () => {
    expect(describeAccess(lena, 3)).toBe(
      'Landscaping · staff — you can see 1 of 3 divisions, no money',
    )
  })

  test('manager in one division and staff in another', () => {
    expect(describeAccess(vic, 3)).toBe(
      'Civil · manager, Carpentry · staff — you can see 2 of 3 divisions',
    )
  })

  test('admin', () => {
    expect(describeAccess(ada, 3)).toBe(
      'Admin (read-only) — you can see 3 of 3 divisions',
    )
  })
})

describe('canApprove', () => {
  test('manager can approve a staff member’s submitted timesheet', () => {
    expect(
      canApprove(liam, {
        division_id: L,
        user_id: lena.id,
        status: 'submitted',
      }),
    ).toBe(true)
  })

  test('manager cannot approve their own timesheet', () => {
    expect(
      canApprove(liam, {
        division_id: L,
        user_id: liam.id,
        status: 'submitted',
      }),
    ).toBe(false)
  })

  test('staff role in a division gives no approval there', () => {
    expect(
      canApprove(vic, {
        division_id: C,
        user_id: cara.id,
        status: 'submitted',
      }),
    ).toBe(false)
  })

  test('only submitted timesheets can be approved', () => {
    expect(
      canApprove(liam, {
        division_id: L,
        user_id: lena.id,
        status: 'approved',
      }),
    ).toBe(false)
  })

  test('the read-only admin approves nothing', () => {
    expect(
      canApprove(ada, {
        division_id: L,
        user_id: lena.id,
        status: 'submitted',
      }),
    ).toBe(false)
  })
})

describe('canSeeMoney', () => {
  test('staff see no money', () => {
    expect(canSeeMoney(lena)).toBe(false)
  })

  test('admin sees money', () => {
    expect(canSeeMoney(ada)).toBe(true)
  })

  test('a manager of any division sees money', () => {
    expect(canSeeMoney(vic)).toBe(true)
  })
})
