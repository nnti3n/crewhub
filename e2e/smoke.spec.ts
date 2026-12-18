import { expect, test, type Page } from '@playwright/test'

/**
 * Read-only smoke test of the whole app at each project width. It changes no data:
 * the only write it sends is the Prove-it self-approval, which the database refuses.
 * Run `pnpm db:reset` first so the seed counts below hold.
 */

type Identity = {
  key: string
  button: string
  banner: string
  jobs: number
  money: boolean
}

const IDENTITIES: Identity[] = [
  {
    key: 'lena',
    button: 'Landscaping staff',
    banner: 'Landscaping · staff — you can see 1 of 3 divisions, no money',
    jobs: 6,
    money: false,
  },
  {
    key: 'liam',
    button: 'Landscaping manager',
    banner: 'Landscaping · manager — you can see 1 of 3 divisions',
    jobs: 6,
    money: true,
  },
  {
    key: 'vic',
    button: 'Civil manager + Carpentry staff',
    banner: 'Civil · manager, Carpentry · staff — you can see 2 of 3 divisions',
    jobs: 9,
    money: true,
  },
  {
    key: 'ada',
    button: 'Admin (read-only)',
    banner: 'Admin (read-only) — you can see 3 of 3 divisions',
    jobs: 15,
    money: true,
  },
]

const ROUTES = ['/jobs', '/timesheets', '/audit', '/prove-it'] as const

/** Job rows of whichever layout is on screen: the table (lg+) or the cards (below lg). */
function jobRows(page: Page) {
  return page
    .locator('main tbody tr, main ul[aria-label="Jobs"] > li')
    .filter({ visible: true })
}

async function signIn(page: Page, who: Identity) {
  await page.goto('/')
  const button = page.getByRole('button', { name: who.button, exact: true })
  await expect(button).toBeVisible()
  await expectNoSideScroll(page, '/')
  await button.click()
  await expect(page).toHaveURL(/\/jobs$/)
  // The banner prefixes "Signed in as:"; the rest must match describeAccess exactly.
  await expect(page.getByTestId('access-banner')).toHaveText(
    `Signed in as: ${who.banner}`,
  )
}

/** Wait until the page heading is shown and no query is still loading or failed. */
async function settled(page: Page) {
  const main = page.locator('main')
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main.getByText(/^Loading .*…$/)).toHaveCount(0)
  await expect(main.getByText(/^Could not load/)).toHaveCount(0)
}

async function expectNoSideScroll(page: Page, route: string) {
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  )
  expect(fits, `${route} scrolls sideways`).toBe(true)
}

for (const who of IDENTITIES) {
  test(`${who.key}: banner, job count, money and layout on every route`, async ({
    page,
  }) => {
    await signIn(page, who)

    await test.step(`jobs list shows ${who.jobs} jobs`, async () => {
      await expect(jobRows(page)).toHaveCount(who.jobs)
      await settled(page)
    })

    await test.step(who.money ? 'money is shown' : 'no money', async () => {
      const main = page.locator('main')
      if (who.money) {
        await expect(main).toContainText('$')
      } else {
        await expect(main).not.toContainText('$')
      }
    })

    await test.step('no route scrolls sideways', async () => {
      await expectNoSideScroll(page, '/jobs')

      await jobRows(page).first().getByRole('link').click()
      await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}$/)
      await settled(page)
      await expectNoSideScroll(page, '/jobs/:id')

      for (const route of ROUTES) {
        await page.goto(route)
        await settled(page)
        await expectNoSideScroll(page, route)
      }
    })
  })
}

test('lena: every prove-it attempt is blocked', async ({ page }) => {
  await signIn(page, IDENTITIES[0])
  await page.goto('/prove-it')
  await page.getByRole('button', { name: 'Run all' }).click()

  const rows = page
    .getByRole('list', { name: 'Attempts' })
    .getByRole('listitem')
  await expect(rows).toHaveCount(4)
  for (const row of await rows.all()) {
    await expect(row).toContainText('Blocked')
  }
  await expect(page.getByRole('button', { name: 'Run all' })).toBeEnabled()
  await expect(page.getByText(/not blocked/)).toHaveCount(0)
  // Result details and policy names are long; they must wrap, not widen the page.
  await expectNoSideScroll(page, '/prove-it (results)')
})
