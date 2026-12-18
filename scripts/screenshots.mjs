// Captures the README screenshots. Needs local Supabase, `pnpm db:reset`, and
// `pnpm exec vite preview --port 5198` (after `pnpm exec vite build`).
import { chromium } from '@playwright/test'

const base = process.env.BASE_URL ?? 'http://localhost:5198'
const out = 'docs/screenshots'
const browser = await chromium.launch()

async function shot(name, width, height, button, route, act) {
  const ctx = await browser.newContext({ viewport: { width, height } })
  const page = await ctx.newPage()
  await page.goto(base)
  if (button) {
    await page.getByRole('button', { name: button, exact: true }).click()
    await page.waitForURL(/\/jobs$/)
    if (route) await page.goto(base + route)
  }
  await page.locator('main h1').first().waitFor()
  await page.waitForFunction(() => !/Loading/.test(document.body.innerText))
  if (act) await act(page)
  await page.screenshot({ path: `${out}/${name}.png` })
  await ctx.close()
}

await shot('sign-in', 1280, 800)
await shot('jobs-liam-manager', 1280, 800, 'Landscaping manager')
await shot('jobs-lena-staff', 1280, 800, 'Landscaping staff')
await shot(
  'prove-it-lena',
  1280,
  900,
  'Landscaping staff',
  null,
  async (page) => {
    await page
      .getByRole('link', { name: /prove it/i })
      .first()
      .click()
    await page.getByRole('button', { name: 'Run all' }).click()
    await page.getByRole('button', { name: 'Run all' }).waitFor()
    await page.waitForFunction(() => !/Running/.test(document.body.innerText))
  },
)
await shot('jobs-phone', 375, 800, 'Landscaping manager')
await browser.close()
