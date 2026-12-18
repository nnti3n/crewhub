export type DemoAccount = { key: string; label: string; email: string }

/** The six seeded demo users (see supabase/seed.sql). Order = button order. */
export const demoAccounts: DemoAccount[] = [
  {
    key: 'lena',
    label: 'Landscaping staff',
    email: 'landscaping.staff@crewhub.demo',
  },
  {
    key: 'liam',
    label: 'Landscaping manager',
    email: 'landscaping.manager@crewhub.demo',
  },
  {
    key: 'cara',
    label: 'Carpentry staff',
    email: 'carpentry.staff@crewhub.demo',
  },
  {
    key: 'cole',
    label: 'Carpentry manager',
    email: 'carpentry.manager@crewhub.demo',
  },
  {
    key: 'vic',
    label: 'Civil manager + Carpentry staff',
    email: 'civil.manager@crewhub.demo',
  },
  { key: 'ada', label: 'Admin (read-only)', email: 'admin@crewhub.demo' },
]

export const DEMO_PASSWORD: string =
  (import.meta.env.VITE_DEMO_PASSWORD as string | undefined) ||
  'crewhub-demo-2026'
