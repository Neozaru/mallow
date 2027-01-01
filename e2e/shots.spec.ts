import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page, type PageScreenshotOptions } from '@playwright/test'
import { installWallet, watchAddresses } from './support/app'
import { compareShots } from './support/compare-shots'
import { recorded, useRecordedData } from './support/recorded'
import { layoutAddresses, solanaWallets, stockAddresses, testAddresses } from './support/wallets'

// Screenshots for the before/after comment on PRs. scripts/agent/ui-shots.sh runs this against the base build
// (SHOTS_SIDE=before), then against the PR's (after), on recorded data, then compares the two (compare). No check
// here: a page that is broken or lacks a button is photographed as it is.
const OUT = fileURLToPath(new URL('../e2e-results/shots/', import.meta.url))
const SIDE = process.env.SHOTS_SIDE ?? 'after'
const TIMEOUT = 15_000
const SHOT: PageScreenshotOptions = { animations: 'disabled', caret: 'hide', scale: 'css' }
// The menu all pages share is compared apart: a change in it must not count as a change of every page. Matched by
// class name, because the base build must have it too.
const MENU = '[class*="sidebarContainer"], [class*="bottomBarContainer"]'
// What a dialog shot compares: the dialog and its backdrop, not the page behind it.
const HIDE_BEHIND_DIALOG = 'body > :not(:has([role=dialog])) { visibility: hidden !important }'

type Shot = {
  name: string; // lowercase letters, digits and dashes: it becomes a file name. Not 'menu'
  path: string;
  addresses?: string[];
  wallet?: string; // a browser wallet, already connected
  down?: string; // URL of a source that answers with an error
  table?: boolean; // wait for its rows
  hold?: string; // URL pattern that never answers: the page is photographed while it loads
  old?: string; // id of an adapter whose result is old: its source stopped answering
  aaveApp?: boolean; // the wallet has Aave App savings (the recording has none)
  open?:(page: Page) => Promise<void>; // for what only shows after a click: a dialog, a warning
}

// The base build may still call the Watchlist button "Sources" (docs/cleanup.md).
const openWatchlist = (page: Page) => page.getByRole('button', { name: /^(Watchlist|Sources)/ }).click()

// A change that shows only in a dialog or a warning needs its own line here, with `open`.
const shots: Shot[] = [
  { name: 'dashboard', path: `/dashboard/${testAddresses[0]}`, table: true },
  { name: 'portfolio', path: '/dashboard', addresses: layoutAddresses, table: true },
  { name: 'partial-total', path: '/dashboard', addresses: layoutAddresses, down: 'https://api.beefy.finance/**', table: true },
  { name: 'first-visit', path: '/dashboard' },
  { name: 'aave-app', path: `/dashboard/${testAddresses[0]}`, table: true, aaveApp: true },
  { name: 'solana-wallet', path: `/dashboard/${solanaWallets[0].address}`, table: true },
  {
    name: 'stocks', path: '/dashboard', addresses: stockAddresses, table: true,
    open: page => page.getByRole('tab', { name: 'Stocks' }).click(),
  },
  {
    // A stock without any price: the total's `*` and the note under the table.
    name: 'stocks-partial', path: '/dashboard', addresses: stockAddresses, table: true,
    open: async page => {
      const [first, ...others] = recorded.stocks.answer.stocks
      await page.route('**/api/stocks', route => route.fulfill({
        json: {
          ...recorded.stocks.answer,
          stocks: [...others, { ...first, price: null, priceSource: null, change24h: null, value: null }],
          failures: { lists: [], wallets: [], prices: [first.symbol] },
        },
      }))
      await page.reload()
      await page.getByRole('tab', { name: 'Stocks' }).click()
    },
  },
  {
    name: 'add-dialog', path: '/dashboard', addresses: layoutAddresses, table: true,
    // "+ Add" is in the Watchlist dialog. The base build may still have it on the page.
    open: async page => {
      const add = page.getByRole('button', { name: '+ Add' })
      if (!await add.isVisible()) await openWatchlist(page)
      await add.click()
    },
  },
  {
    name: 'sources-dialog', path: '/dashboard', addresses: layoutAddresses, table: true,
    open: openWatchlist,
  },
  {
    name: 'sources-dialog-connected', path: '/dashboard', addresses: layoutAddresses, wallet: layoutAddresses[0], table: true,
    open: openWatchlist,
  },
  { name: 'explore', path: '/explore', table: true },
  { name: 'explore-old-data', path: '/explore', table: true, old: 'aave-v3' },
  { name: 'explore-stocks', path: '/explore', table: true, open: page => page.getByRole('tab', { name: 'Stocks' }).click() },
  { name: 'swap', path: '/swap' },
  { name: 'dashboard-loading', path: '/dashboard', addresses: layoutAddresses, hold: '**/api/**' },
  { name: 'explore-loading', path: '/explore', hold: '**/api/**' },
  {
    name: 'explore-stocks-loading', path: '/explore', hold: '**/api/**',
    open: page => page.getByRole('tab', { name: 'Stocks' }).click(),
  },
  { name: 'swap-loading', path: '/swap', hold: '**/api/**' },
]

/** The page once it stops moving (late data, images, chart animations): two identical screenshots in a row. */
async function stableScreenshot(page: Page, options: PageScreenshotOptions) {
  const take = () => page.screenshot({ ...SHOT, ...options })
  let last = await take()
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(500)
    const next = await take()
    if (next.equals(last)) break
    last = next
  }
  return last
}

if (SIDE === 'compare') {
  test('compare', async ({ page }, testInfo) => {
    await compareShots(page, testInfo, OUT, testInfo.project.name.replace('shots-', ''), shots.map(shot => shot.name))
  })
}

// 1000 dollars (6 decimals) on Arbitrum, as POST /api/positions/aave-app answers.
const AAVE_APP_POSITION = {
  accountAddress: testAddresses[0],
  chainId: 42161,
  poolTokenAddress: '0x0000000000000000000000000000000000000000', // placeholder: nothing reads it here
  poolTokenDecimals: 6,
  balance: '1000000000',
  apy: 0.05,
}

for (const { name, path, addresses, wallet, down, table, old, hold, aaveApp, open } of SIDE === 'compare' ? [] : shots) {
  test(name, async ({ page }, testInfo) => {
    await useRecordedData(page)
    if (down) await page.route(down, route => route.fulfill({ status: 502, json: { error: 'down' } }))
    if (old) await page.route(`**/api/adapters/${old}`, route => route.fulfill({
      json: { ...recorded.adapters[old], stale: { since: Date.parse(recorded.recordedAt) - 3 * 3_600_000 } },
    }))
    if (aaveApp) await page.route('**/api/positions/aave-app', route => route.fulfill({
      json: { positions: [AAVE_APP_POSITION], fetchedAt: Date.parse(recorded.recordedAt) },
    }))
    if (hold) await page.route(hold, () => {}) // after the recording's routes, so it comes before them
    if (addresses) await watchAddresses(page, addresses)
    if (wallet) await installWallet(page, wallet, { connected: true })
    await page.goto(path)
    const skip = (error: Error) => console.log(`${name}: ${error.message.split('\n')[0]}`)
    if (hold) {
      await expect(page.getByTestId('loading').first()).toBeVisible({ timeout: TIMEOUT }).catch(skip)
    } else {
      await page.waitForLoadState('networkidle', { timeout: TIMEOUT }).catch(skip)
      if (table) await expect(page.getByTestId('table-row').first()).toBeVisible({ timeout: TIMEOUT }).catch(skip)
      await expect(page.getByTestId('loading')).toHaveCount(0, { timeout: TIMEOUT }).catch(skip)
    }
    page.setDefaultTimeout(5_000) // the base build may not have what `open` clicks
    await open?.(page).catch(skip)
    await page.evaluate(() => document.fonts.ready)

    const id = `${name}-${testInfo.project.name.replace('shots-', '')}`
    const save = (suffix: string, image: Buffer) => writeFileSync(`${OUT}${SIDE}/${id}${suffix}.png`, image)
    mkdirSync(`${OUT}${SIDE}`, { recursive: true })
    if (await page.getByRole('dialog').count()) {
      save('', await stableScreenshot(page, { style: HIDE_BEHIND_DIALOG }))
      save('-screen', await page.screenshot(SHOT))
      return
    }
    save('', await stableScreenshot(page, { fullPage: true, style: `:is(${MENU}) { visibility: hidden !important }` }))
    const menu = page.locator(MENU).filter({ visible: true })
    if (await menu.count()) save('-menu', await menu.first().screenshot(SHOT))
    else console.log(`${name}: no menu found`)
  })
}
