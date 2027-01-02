import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { formatVolume, STOCK_CHAIN_NAMES, stockKey } from '@/lib/stocks'
import { databaseURL, featuresOffURL } from './playwright.config'
import {
  collectErrors, expectNoBrokenText, expectNoHorizontalScroll, installWallet, parseNumber, readRows, readSettings, waitUntilLoaded,
  watchAddresses,
} from './support/app'
import { expectPosition, expectTotals, isShown } from './support/expected'
import { recorded, usePortfolioServer, useRecordedData } from './support/recorded'
import { layoutAddresses, solanaWallets, stockAddresses, testAddresses } from './support/wallets'

// Runs on every PR, on recorded data: a failure here is a change of the code, never of the market or an RPC.
const TIMEOUT = 15_000
const allOpportunities = Object.values(recorded.adapters).flatMap(a => a.opportunities) as Parameters<typeof expectPosition>[2]

let errors: string[]
let notRecorded: string[]

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  notRecorded = await useRecordedData(page)
})

test.afterEach(async ({}, testInfo) => {
  notRecorded.forEach(description => testInfo.annotations.push({ type: 'not recorded', description }))
  expect(errors, 'errors in the app').toEqual([])
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const header = (page: Page) => page.getByTestId('header')
// The saved portfolio has no title: only its view has the Watchlist button.
const portfolioView = (page: Page) => page.getByRole('button', { name: /^Watchlist \(\d+\)$/ })
const dialog = (page: Page) => page.getByRole('dialog')
// Exact: Next's hidden route announcer can repeat the title, badge included.
const notSaved = (page: Page) => header(page).getByText('not saved', { exact: true })

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })

/**
 * From top to bottom: the tabs, the header, the warning if any, the buttons (of a single address), the positions. The tabs
 * start the page.
 */
async function expectLayout(page: Page, firstButton?: string) {
  const buttons = firstButton ? [button(page, firstButton)] : []
  const parts = [page.getByRole('tablist'), header(page), ...await page.getByTestId('failed-sources').all(), ...buttons, page.getByTestId('table-row').first()]
  const boxes = await Promise.all(parts.map(async part => (await part.boundingBox())!))
  expect(boxes[0].y, 'the tabs are at the top of the page').toBeLessThanOrEqual(1)
  boxes.slice(1).forEach((box, i) => expect(box.y).toBeGreaterThanOrEqual(boxes[i].y + boxes[i].height))
}

async function expectPositionsOf(page: Page, account: string) {
  await expect(async () => { // currency rates arrive after the positions
    const rows = await readRows(page)
    recorded.expected
      .filter(position => position.account === account && isShown(position))
      .forEach(position => expectPosition(rows, position, allOpportunities, 0.01))
  }).toPass({ timeout: TIMEOUT })
}

/** Binance answers with one spot balance. */
async function mockBinance(page: Page, usdc: string) {
  await page.route('**/api/exchanges/binance/**', route => route.fulfill({
    json: route.request().url().includes('config/getall') ? [{ coin: 'USDC', free: usdc, locked: '0' }] : { rows: [] },
  }))
}

/** "Watch another address" leads to an address field, ready to type in. The URL doesn't keep the request. */
async function watchAnother(page: Page, label: string) {
  await button(page, 'Watch another address').click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByLabel(label)).toBeFocused({ timeout: TIMEOUT })
  await expect(page.getByLabel(label)).toBeInViewport()
}

/** "+ Add" is in the Watchlist dialog. */
async function openAdd(page: Page) {
  await portfolioView(page).click()
  await button(page, '+ Add').click()
}

/** Once something is added, the Watchlist dialog is back, with `count` sources in its list. */
async function expectAdded(page: Page, count: number) {
  await expect(page.getByRole('dialog', { name: 'Watchlist' })).toBeVisible()
  await expect(dialog(page).getByTestId('source')).toHaveCount(count)
}

async function addBinance(page: Page, key: string, secret: string) {
  await openAdd(page)
  await button(page, 'Exchange').click()
  await button(page, 'Binance').click()
  await page.getByLabel('Binance API Key').fill(key)
  await page.getByLabel('Binance API Secret').fill(secret)
  await button(page, 'Save').click()
  await expectAdded(page, 2)
  await expect(dialog(page)).toContainText('Binance')
  await button(page, 'Close').click()
}

test('Portfolio shows every position with the right amounts', async ({ page }) => {
  await watchAddresses(page, testAddresses)
  await page.goto('/dashboard')
  await waitUntilLoaded(page, TIMEOUT)
  // This page loads every adapter: say in the PR which ones this test doesn't cover yet.
  notRecorded.forEach(description => console.log(`::warning title=Smoke test::${description}`))
  await expect(async () => { // currency rates arrive after the positions
    const rows = await readRows(page)
    recorded.expected.filter(isShown).forEach(position => expectPosition(rows, position, allOpportunities, 0.01))
    expectTotals(rows, parseNumber(await page.getByTestId('total-balance').innerText()), parseNumber(await page.getByTestId('total-apy').innerText()))
  }).toPass({ timeout: TIMEOUT })
  await expectNoBrokenText(page)
  await expect(page.getByTestId('failed-sources')).toHaveCount(0)
})

// The Beefy API is read by the page itself, sDAI through our own route: each used to keep the page on "Loading...".
for (const source of [
  { name: 'Beefy', adapter: 'beefy', url: 'https://api.beefy.finance/**' },
  { name: 'sDAI', adapter: 'sdai-gnosis', url: '**/api/adapters/sdai-gnosis' },
]) {
  test(`Portfolio shows the other positions and warns when ${source.name} is down`, async ({ page }) => {
    await watchAddresses(page, layoutAddresses)
    await page.goto('/dashboard')
    await waitUntilLoaded(page, TIMEOUT)
    await expectLayout(page)
    const headerBox = await header(page).boundingBox()
    const totalColor = () => page.getByTestId('total-balance').evaluate(total => getComputedStyle(total).color)
    const completeColor = await totalColor()

    await page.route(source.url, route => route.fulfill({ status: 502, json: { error: 'down' } }))
    await page.reload()
    await waitUntilLoaded(page, TIMEOUT)
    await expect(page.getByTestId('failed-sources')).toContainText(source.name)
    await expect(page.getByTestId('failed-sources')).toContainText('Partial total')
    await expect(page.getByText('Partial total')).toHaveCount(1)
    await expectLayout(page)
    expect(await header(page).boundingBox(), 'a partial total must not move or resize the header').toEqual(headerBox)
    expect(await totalColor()).not.toBe(completeColor)
    await expect(async () => {
      const rows = await readRows(page)
      recorded.expected.filter(p => isShown(p) && p.adapter !== source.adapter && layoutAddresses.includes(p.account as typeof layoutAddresses[number]))
        .forEach(position => expectPosition(rows, position, allOpportunities, 0.01))
    }).toPass({ timeout: TIMEOUT })
    await expectNoBrokenText(page)
    await expectNoHorizontalScroll(page)
  })
}

test('Portfolio warns when an exchange refuses the request', async ({ page }) => {
  await page.route('**/api/exchanges/binance/**', route => route.fulfill({ status: 401, json: {} }))
  await watchAddresses(page, [])
  await page.addInitScript(() => {
    const settings = JSON.parse(localStorage.getItem('settings')!)
    Object.assign(settings.apiKeys, { binanceApiKey: 'test', binanceApiSecret: 'test' })
    localStorage.setItem('settings', JSON.stringify(settings))
  })
  await page.goto('/dashboard')
  await expect(page.getByTestId('failed-sources')).toContainText('Binance', { timeout: TIMEOUT })
})

test('Portfolio: fits the screen, currency switch and spot toggle', async ({ page }) => {
  await watchAddresses(page, layoutAddresses)
  await page.goto('/dashboard')
  await waitUntilLoaded(page, TIMEOUT)
  await expectNoHorizontalScroll(page)
  const total = page.getByTestId('total-balance')
  await expect(total).toHaveText(/^\$[\d,]+$/)
  const usd = parseNumber(await total.innerText())
  await total.click()
  await expect(total).toHaveText(/^€[\d,]+$/)
  expect(parseNumber(await total.innerText()) * recorded.rates.EUR / usd).toBeCloseTo(1, 2)
  await total.click()
  await expect(total).toHaveText(/^₿[\d,.]+$/)
  await total.click()
  await expect(total).toHaveText(/^\$[\d,]+$/)

  const before = await readRows(page)
  await page.getByText('Include spot positions').click()
  await expect(page.getByTestId('table-row')).toHaveCount(before.filter(row => !row.pool.startsWith('Spot ')).length)
})

test('First visit: check an address, save it, reload', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page.getByText('Welcome to Mallow')).toBeVisible()
  await expect(button(page, 'Connect wallet')).toBeVisible()
  await expect(button(page, 'Add an exchange or a manual position')).toHaveCount(0)
  await expectNoHorizontalScroll(page)
  await page.getByLabel('Check any address').fill('0x123')
  await button(page, 'Check').click()
  await expect(page.getByText('Not a wallet address.')).toBeVisible()

  await page.getByLabel('Check any address').fill(testAddresses[0])
  await button(page, 'Check').click()
  await expect(page).toHaveURL(new RegExp(`/dashboard/${testAddresses[0]}$`))
  await expect(notSaved(page)).toBeVisible()
  await waitUntilLoaded(page, TIMEOUT)
  await expectLayout(page, 'Save to my portfolio')
  await expect(portfolioView(page), 'a single address has no sources').toHaveCount(0)
  expect(await readSettings(page), 'checking must not save').toBeNull()
  await watchAnother(page, 'Check any address')

  await page.getByLabel('Check any address').fill(testAddresses[0])
  await button(page, 'Check').click()
  await button(page, 'Save to my portfolio').click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.reload()
  await expect(button(page, 'Watchlist (1)')).toBeVisible()
  await expect(page.getByText('My portfolio'), 'the saved portfolio has no title').toHaveCount(0)
  await waitUntilLoaded(page, TIMEOUT)
  await expectPositionsOf(page, testAddresses[0])
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('Checking an address does not change the saved portfolio', async ({ page }) => {
  await watchAddresses(page, [testAddresses[0]])
  await page.goto('/dashboard')
  await expect(portfolioView(page)).toBeVisible()
  const saved = await readSettings(page)

  await page.getByLabel('Check another address without saving it').fill(testAddresses[1])
  await button(page, 'Check').click()
  await expect(page).toHaveURL(new RegExp(`/dashboard/${testAddresses[1]}$`))
  await expect(notSaved(page)).toBeVisible()
  await expect(button(page, 'Save to my portfolio')).toBeVisible()
  await watchAnother(page, 'Check another address without saving it')
  await expect(portfolioView(page)).toBeVisible()
  expect(await readSettings(page)).toEqual(saved)

  // Opened by its link, the portfolio's positions aren't read yet: they must not push the field off the screen.
  await page.goto(`/dashboard/${testAddresses[1]}`)
  await watchAnother(page, 'Check another address without saving it')
  await waitUntilLoaded(page, TIMEOUT)
  await expect(page.getByLabel('Check another address without saving it')).toBeInViewport()

  // A saved wallet has a way back instead of the Save button.
  await page.goto(`/dashboard/${testAddresses[0]}`)
  await expect(page.getByRole('link', { name: 'My portfolio' })).toBeVisible()
  await expect(button(page, 'Save to my portfolio')).toHaveCount(0)
  await expect(notSaved(page)).toHaveCount(0)
})

/** Reloads, scrolls to the top while the positions are on their way, then waits for them: the page must stay there. */
async function expectTopAfterReload(page: Page) {
  const release = await holdBack(page, '**/api/**')
  await page.reload()
  await expect(loading(page)).toHaveCount(1, { timeout: TIMEOUT })
  await page.evaluate(() => window.scrollTo(0, 0))
  release()
  await waitUntilLoaded(page, TIMEOUT)
  await page.waitForTimeout(500) // nothing to wait for: whatever would move the page does it once loaded
  expect(await page.evaluate(() => window.scrollY), 'the page moved down by itself').toBe(0)
  await expect(page.getByRole('tablist')).toBeInViewport()
  await expect(page.locator('input:focus')).toHaveCount(0)
}

// Issue #146: the field of "Watch another address" took the cursor again at each refresh, and the page scrolled to it.
test('After a refresh, the Dashboard stays at its top', async ({ page }) => {
  await watchAddresses(page, layoutAddresses)
  await page.goto('/dashboard')
  await waitUntilLoaded(page, TIMEOUT)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expectTopAfterReload(page)

  await page.goto(`/dashboard/${testAddresses[1]}`)
  await waitUntilLoaded(page, TIMEOUT)
  await watchAnother(page, 'Check another address without saving it')
  await waitUntilLoaded(page, TIMEOUT)
  await expectTopAfterReload(page)
})

test('Add and remove a wallet', async ({ page }) => {
  await watchAddresses(page, [testAddresses[0]])
  await page.goto('/dashboard')
  await expect(button(page, '+ Add'), '"+ Add" is only in the Watchlist dialog').toHaveCount(0)
  // Closing Add leads back to the Watchlist.
  await openAdd(page)
  await button(page, 'Close').click()
  await expectAdded(page, 1)

  await button(page, '+ Add').click()
  await button(page, 'Wallet').click()
  await dialog(page).getByLabel('Wallet address').fill(testAddresses[1])
  await button(page, 'Add').click()
  await expectAdded(page, 2)
  await expect(button(page, `Remove wallet ${testAddresses[1]}`)).toBeVisible()
  await button(page, 'Close').click()
  await expect(dialog(page)).toHaveCount(0)
  await waitUntilLoaded(page, TIMEOUT)
  await expectPositionsOf(page, testAddresses[1])

  await button(page, 'Watchlist (2)').click()
  await expect(dialog(page)).toContainText('Saved only in this browser')
  await expectNoHorizontalScroll(page)
  await button(page, `Remove wallet ${testAddresses[1]}`).click()
  await expect(dialog(page).getByTestId('source')).toHaveCount(1)
  expect((await readSettings(page)).onChainAccounts).toEqual([{ address: testAddresses[0], chainType: 'evm' }])
  // Removing the last source leads back to the first visit, where Import still is.
  await button(page, `Remove wallet ${testAddresses[0]}`).click()
  await expect(page.getByText('Welcome to Mallow')).toBeVisible()
  await expect(dialog(page).getByText('Import')).toBeVisible()
})

const pickTestWallet = (page: Page) => page.getByTestId('rk-wallet-option-test.wallet').click()

const DESKTOP_ONLY = 'the wallet list of a phone has no injected wallets'

test('A connected wallet is shown, and saved only on demand', async ({ page, isMobile }) => {
  test.skip(isMobile, DESKTOP_ONLY)
  await installWallet(page, testAddresses[0])
  await page.goto('/dashboard')
  await button(page, 'Connect wallet').click()
  await pickTestWallet(page)
  await expect(notSaved(page)).toBeVisible()
  expect(await readSettings(page)).toBeNull()

  // With nothing saved, the connected wallet takes the place of the first visit: the field comes with it.
  await page.goto(`/dashboard/${testAddresses[1]}`)
  await watchAnother(page, 'Check another address without saving it')
  await expect(button(page, 'Disconnect')).toBeVisible()

  await button(page, 'Disconnect').click()
  await expect(page.getByText('Welcome to Mallow')).toBeVisible()

  await button(page, 'Connect wallet').click()
  await pickTestWallet(page)
  await button(page, 'Save to my portfolio').click()
  await expect(button(page, 'Watchlist (1)')).toBeVisible()
})

test('Add a wallet by connecting it', async ({ page, isMobile }) => {
  test.skip(isMobile, DESKTOP_ONLY)
  await installWallet(page, testAddresses[1])
  await watchAddresses(page, [testAddresses[0]])
  await page.goto('/dashboard')
  await openAdd(page)
  await button(page, 'Wallet').click()
  await button(page, 'Connect wallet').click()
  await pickTestWallet(page)
  await expect(button(page, 'Watchlist (2)')).toBeVisible()
  await expectAdded(page, 2)
})

test('Add, replace and remove an exchange', async ({ page }) => {
  await mockBinance(page, '1234')
  await watchAddresses(page, [testAddresses[0]])
  await page.goto('/dashboard')
  await addBinance(page, 'first-key', 'first-secret')
  // The exchange alone, so that the total is its balance.
  await button(page, 'Watchlist (2)').click()
  await button(page, `Remove wallet ${testAddresses[0]}`).click()
  await button(page, 'Close').click()
  await expect(page.getByTestId('total-balance')).toHaveText('$1,234', { timeout: TIMEOUT })

  await openAdd(page)
  await button(page, 'Exchange').click()
  await expect(button(page, 'Binance · Already added')).toBeDisabled()
  await button(page, 'Close').click() // back to the Watchlist
  await button(page, 'Close').click()

  // New keys: what was read with the old ones is read again.
  await mockBinance(page, '4321')
  await button(page, 'Watchlist (1)').click()
  await button(page, 'Replace Binance keys').click()
  await expect(page.getByLabel('Binance API Key')).toHaveValue('')
  await page.getByLabel('Binance API Key').fill('second-key')
  await page.getByLabel('Binance API Secret').fill('second-secret')
  await button(page, 'Save').click()
  await expect(page.getByTestId('total-balance')).toHaveText('$4,321', { timeout: TIMEOUT })
  expect((await readSettings(page)).apiKeys).toMatchObject({ binanceApiKey: 'second-key', binanceApiSecret: 'second-secret' })

  // A wallet keeps the portfolio on screen: the removed exchange must leave it.
  await openAdd(page)
  await button(page, 'Wallet').click()
  await dialog(page).getByLabel('Wallet address').fill(testAddresses[0])
  await button(page, 'Add').click()
  await expectAdded(page, 2)
  await waitUntilLoaded(page, TIMEOUT)
  await expect(page.getByTestId('table-row').filter({ hasText: 'Binance' })).toHaveCount(1)
  await button(page, 'Remove Binance').click()
  await button(page, 'Close').click()
  await expect(button(page, 'Watchlist (1)')).toBeVisible()
  await expect(page.getByTestId('table-row').filter({ hasText: 'Binance' })).toHaveCount(0)
  expect((await readSettings(page)).apiKeys).toMatchObject({ binanceApiKey: '', binanceApiSecret: '' })
})

test('A connected wallet can be disconnected from a portfolio', async ({ page }) => {
  await installWallet(page, testAddresses[1], { connected: true }) // connected, but not saved
  await watchAddresses(page, [testAddresses[0]])
  await page.goto('/dashboard')
  await button(page, 'Watchlist (1)').click()
  await expect(dialog(page)).toContainText('Connected wallet')
  await expectNoHorizontalScroll(page)
  const saved = await readSettings(page)
  await button(page, 'Disconnect').click()
  await expect(dialog(page)).not.toContainText('Connected wallet')
  await expect(dialog(page).getByTestId('source')).toHaveCount(1)
  expect(await readSettings(page)).toEqual(saved)
})

// The wallet providers must stay mounted from one page to the next. Mounted again, they reconnect the wallet, and a
// reconnection that starts while another one runs leaves a connector that "Disconnect" can't use.
test('A page change does not reconnect the wallet', async ({ page }) => {
  await installWallet(page, testAddresses[0], { connected: true })
  // Counts the accounts the app asks the wallet for. Added before the app, so it sees the wallet announced.
  await page.addInitScript(() => {
    const counter = window as unknown as { accountCalls: number }
    counter.accountCalls = 0
    const wrapped = new WeakSet<object>()
    window.addEventListener('eip6963:announceProvider', event => {
      const { provider } = (event as CustomEvent).detail
      if (wrapped.has(provider)) return
      wrapped.add(provider)
      const request = provider.request
      provider.request = (args: { method: string }) => {
        if (args.method === 'eth_accounts') counter.accountCalls++
        return request(args)
      }
    })
  })
  const accountCalls = () => page.evaluate(() => (window as unknown as { accountCalls: number }).accountCalls)
  const goTo = (name: string) => page.getByRole('link', { name, exact: true }).click()

  await page.goto('/dashboard')
  await expect(button(page, 'Disconnect')).toBeVisible()
  await waitUntilLoaded(page, TIMEOUT)
  const before = await accountCalls()
  expect(before, 'the wallet is not watched').toBeGreaterThan(0)

  await goTo('Explore')
  await expect(page).toHaveURL(/\/explore$/)
  await waitUntilLoaded(page, TIMEOUT)
  await goTo('Dashboard')
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(button(page, 'Disconnect')).toBeVisible()
  expect(await accountCalls()).toBe(before)
})

test('The bottom bar names each tab, also on a screen 320px wide', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a desktop has the sidebar instead')
  const width = 320
  await page.setViewportSize({ width, height: 640 })
  await watchAddresses(page, [testAddresses[0]])

  const names = ['Dashboard', 'Explore', 'Zap (beta)']
  const bar = page.getByTestId('bottom-bar')
  const box = async (locator: Locator) => (await locator.boundingBox())!
  const iconBoxes = () => Promise.all(names.map(name => box(bar.getByRole('link', { name, exact: true }).locator('svg'))))
  async function expectNames() {
    // A page wider than the screen takes the bottom of the bar, so the names, off the screen.
    expect(await page.evaluate(() => window.innerWidth), 'the page is wider than the screen').toBe(width)
    const barBox = await box(bar)
    let previousEnd = 0
    for (const name of names) {
      const link = bar.getByRole('link', { name, exact: true })
      const label = link.getByText(name, { exact: true })
      await expect(label).toBeVisible()
      const [icon, text] = [await box(link.locator('svg')), await box(label)]
      expect(text.y, `${name} is under its icon`).toBeGreaterThanOrEqual(icon.y + icon.height)
      expect(Math.abs(text.x + text.width / 2 - (icon.x + icon.width / 2)), `${name} is centered`).toBeLessThanOrEqual(1)
      expect(text.height, `${name} is on one line`).toBeLessThan(2 * 11 * 1.5)
      expect(text.x, `${name} overlaps the name before it`).toBeGreaterThanOrEqual(previousEnd)
      expect(text.x + text.width, `${name} is cut on the right`).toBeLessThanOrEqual(width)
      expect(icon.y, `${name}: the icon is cut`).toBeGreaterThanOrEqual(barBox.y)
      expect(text.y + text.height, `${name} is cut at the bottom`).toBeLessThanOrEqual(barBox.y + barBox.height)
      previousEnd = text.x + text.width
    }
  }

  await page.goto('/dashboard')
  await waitUntilLoaded(page, TIMEOUT)
  await expectNames()
  const icons = await iconBoxes()

  for (const [name, url] of [['Explore', /\/explore$/], ['Zap (beta)', /\/swap/]] as const) {
    await bar.getByRole('link', { name, exact: true }).click()
    await expect(page).toHaveURL(url)
    await expect(async () => {
      await expectNames()
      expect(await iconBoxes(), 'the tabs must not move when the current one changes').toEqual(icons)
      await expect(bar.locator('[aria-current="page"]')).toHaveAccessibleName(name, { timeout: 1000 })
    }).toPass({ timeout: TIMEOUT })
  }
})

test('Add and remove a manual position with a decimal amount', async ({ page }) => {
  await watchAddresses(page, [testAddresses[0]])
  await page.goto('/dashboard')
  await openAdd(page)
  await button(page, 'Manual position').click()
  await page.getByLabel('Name').fill('RealT')
  await page.getByLabel('Value (USD)').fill('15630.75')
  await page.getByLabel('APY').fill('0.0925')
  await expect(dialog(page)).toContainText('9.25 % APY')
  await button(page, 'Save').click()
  await expectAdded(page, 2)
  // The position alone, so that the total and the APY are its own.
  await button(page, `Remove wallet ${testAddresses[0]}`).click()
  await button(page, 'Close').click()

  await expect(page.getByTestId('total-balance')).toHaveText('$15,631', { timeout: TIMEOUT })
  await expect(page.getByTestId('total-apy')).toHaveText('9.25% APY')
  // 15,630.75 × 9.25 %: a tap, or the keyboard, goes from the year to the month, the day, and back. The APY stays.
  const earnings = page.getByTestId('earnings')
  const earningsButton = page.getByRole('button', { name: /% APY/ })
  await expect(earnings).toHaveText('($1,446 / year)')
  await earningsButton.click()
  await expect(earnings).toHaveText('($120 / month)')
  await earningsButton.press('Enter')
  await expect(earnings).toHaveText('($4 / day)')
  await expect(page.getByTestId('total-apy')).toHaveText('9.25% APY')
  await earningsButton.press('Space')
  await expect(earnings).toHaveText('($1,446 / year)')
  await earningsButton.click()
  await page.reload()
  await expect(page.getByTestId('total-balance')).toHaveText('$15,631', { timeout: TIMEOUT })
  await expect(earnings, 'a reload starts with the year again').toHaveText('($1,446 / year)')
  expect((await readSettings(page)).manualPositions).toEqual([{
    id: 'manual-RealT-0', symbol: 'RealT', poolName: 'RealT', balanceUnderlying: 15630.75, balanceUsd: 15630.75,
    balance: '15630', formattedBalance: '15630.75', type: 'manual', apy: 0.0925,
  }])
  await expectNoBrokenText(page)

  await button(page, 'Watchlist (1)').click()
  await button(page, 'Remove RealT').click()
  await expect(page.getByText('Welcome to Mallow')).toBeVisible()
  expect((await readSettings(page)).manualPositions).toEqual([])
})

// The name is free text: a currency in it must not convert the value, typed in USD. Except EUR, for now: the value
// is then in euros, as a manual position has no currency option.
for (const [name, rate] of [['Savings account', 1], ['USDC on Nexo', 1], ['EURC on Nexo', recorded.rates.EUR], ['BTC lending', 1]] as const) {
  const expected = `$${Math.round(1000 * rate).toLocaleString('en-US')}`
  test(`A manual position of 1,000 named "${name}" counts for ${expected}`, async ({ page }) => {
    await watchAddresses(page, [testAddresses[0]])
    await page.goto('/dashboard')
    await openAdd(page)
    await button(page, 'Manual position').click()
    await page.getByLabel('Name').fill(name)
    await page.getByLabel('Value (USD)').fill('1000')
    await page.getByLabel('APY').fill('0.05')
    await button(page, 'Save').click()
    // The position alone, so that the total is its value.
    await button(page, `Remove wallet ${testAddresses[0]}`).click()
    await button(page, 'Close').click()
    await waitUntilLoaded(page, TIMEOUT)
    await expect(page.getByTestId('table-row')).toHaveCount(1)
    await expect(page.getByTestId('table-row')).toContainText(name)
    // Not only for the moment before the exchange rates are there.
    await page.waitForTimeout(2_000)
    await expect(page.getByTestId('total-balance')).toHaveText(expected, { timeout: TIMEOUT })
  })
}

// What the Settings page wrote and exported before the portfolio moved to the Dashboard.
const oldExport = {
  apiKeys: {
    coinbaseKeyName: '', coinbaseApiSecret: '', krakenApiKey: '', krakenApiSecret: '', binanceApiKey: '',
    binanceApiSecret: '', bitstampApiKey: '', bitstampApiSecret: '', okxApiKey: '', okxApiSecret: '', okxApiPassphrase: '',
  },
  onChainAccounts: [{ address: testAddresses[0], chainType: 'evm' }],
  manualPositions: [{
    id: 'manual-RealT-0', symbol: 'RealT', poolName: 'RealT', balanceUnderlying: 15630, balanceUsd: 15630,
    balance: '15630', formattedBalance: '15630', type: 'manual', apy: 0.09,
  }],
}

test('An export of the old Settings page imports unchanged, and exports the same', async ({ page }) => {
  await page.goto('/dashboard')
  await button(page, 'Import a saved portfolio').click()
  const input = dialog(page).locator('input[type=file]')
  await input.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('[1]') })
  await expect(dialog(page).getByRole('alert')).toContainText('Could not import')
  expect(await readSettings(page)).toBeNull()

  await input.setInputFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(oldExport, null, 2)) })
  await expect(portfolioView(page)).toBeVisible()
  await expect(dialog(page).getByTestId('source')).toHaveCount(2)
  expect(await readSettings(page)).toEqual(oldExport)

  const download = page.waitForEvent('download')
  await button(page, '📤 Export JSON').click()
  expect(JSON.parse(readFileSync(await (await download).path(), 'utf8'))).toEqual(oldExport)
})

for (const path of ['/pro', '/settings']) {
  test(`${path} redirects to the Dashboard, with the data saved before`, async ({ page }) => {
    await page.addInitScript(data => localStorage.setItem('settings', data), JSON.stringify(oldExport))
    await page.goto(path)
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(portfolioView(page)).toBeVisible()
    await expect(button(page, 'Watchlist (2)')).toBeVisible()
    await waitUntilLoaded(page, TIMEOUT)
    await expect(page.getByTestId('table-row').filter({ hasText: 'RealT' })).toHaveCount(1)
    await expectPositionsOf(page, testAddresses[0])
  })
}

test('Saved exchange keys never appear on the page', async ({ page }) => {
  await page.route('**/api/exchanges/**', route => route.fulfill({ status: 401, json: {} }))
  const keys = Object.fromEntries(Object.keys(oldExport.apiKeys).map(key => [key, `SAVED-${key}-VALUE`]))
  await page.addInitScript(data => localStorage.setItem('settings', data), JSON.stringify({ ...oldExport, apiKeys: keys }))

  const expectNoKey = async () => {
    const shown = await page.evaluate(() => document.body.innerHTML
      + [...document.querySelectorAll<HTMLInputElement>('input, textarea')].map(field => field.value).join())
    expect(shown).not.toContain('SAVED-')
  }
  await page.goto('/dashboard')
  await expect(page.getByTestId('failed-sources')).toContainText('Binance', { timeout: TIMEOUT })
  await expectNoKey()
  await button(page, 'Watchlist (7)').click()
  await expect(dialog(page)).toContainText('Kraken')
  await expectNoKey()
  for (const name of ['Coinbase', 'Binance', 'Kraken', 'Bitstamp', 'OKX EEA']) {
    await button(page, `Replace ${name} keys`).click()
    await expectNoKey()
    await button(page, 'Close').click()
    await button(page, 'Watchlist (7)').click()
  }
})

test('Dashboard shows the positions of the address in the URL', async ({ page }) => {
  await page.goto(`/dashboard/${testAddresses[0]}`)
  await waitUntilLoaded(page, TIMEOUT)
  await expectPositionsOf(page, testAddresses[0])
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

const [solanaWallet] = solanaWallets

/** A row of the table for each stablecoin the Solana test wallet holds, with its amount. */
async function expectSolanaSpot(page: Page) {
  await expect(async () => {
    const rows = await readRows(page)
    recorded.solana.expected.forEach(({ symbol, amount }) => {
      const row = rows.find(r => r.pool === `Spot ${symbol}` && r.images.includes('Solana'))
      expect(row, `no Solana ${symbol} row`).toBeDefined()
      expect(Math.abs(row!.tokens - amount)).toBeLessThanOrEqual(1)
    })
  }).toPass({ timeout: TIMEOUT })
}

test('A Solana wallet: check it, save it, remove it', async ({ page }) => {
  await page.goto('/dashboard')
  await page.getByLabel('Check any address').fill(solanaWallet.address)
  await button(page, 'Check').click()
  await expect(page).toHaveURL(new RegExp(`/dashboard/${solanaWallet.address}$`))
  await expect(notSaved(page)).toBeVisible()
  await waitUntilLoaded(page, TIMEOUT)
  await expectSolanaSpot(page)
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)

  await button(page, 'Save to my portfolio').click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.reload()
  await waitUntilLoaded(page, TIMEOUT)
  await expectSolanaSpot(page)
  expect((await readSettings(page)).onChainAccounts).toEqual([{ address: solanaWallet.address, chainType: 'solana' }])
  await button(page, 'Watchlist (1)').click()
  await button(page, `Remove wallet ${solanaWallet.address}`).click()
  await expect(page.getByText('Welcome to Mallow')).toBeVisible()
})

test('Kamino and Jupiter positions join the EVM ones in the table and the total', async ({ page }) => {
  const find = (adapter: string, symbol: string) => recorded.adapters[adapter].opportunities.find(o => o.symbol === symbol)!
  const jupiter = find('jupiter-lend', 'USDC')
  const kamino = find('kamino-lend', 'USDT')
  // The test wallet has no position: 1,000 jlUSDC and a deposit of 2,000 USDT are made up on top of the recording.
  await page.route('**/api/solana/balances', route => {
    const { accounts, tokens } = route.request().postDataJSON() as { accounts: string[]; tokens: string[] }
    return route.fulfill({
      json: {
        fetchedAt: Date.parse(recorded.recordedAt),
        balances: accounts.flatMap(accountAddress => tokens.map(tokenAddress => ({
          accountAddress, tokenAddress, status: 'success', decimals: 6,
          balance: tokenAddress === jupiter.poolTokenAddress ? '1000000000' : '0',
        }))),
      },
    })
  })
  await page.route('**/api/positions/kamino-lend', route => route.fulfill({
    json: {
      fetchedAt: Date.parse(recorded.recordedAt),
      positions: [{ accountAddress: solanaWallet.address, poolAddress: kamino.poolAddress, balance: '2000000000' }],
    },
  }))
  await watchAddresses(page, [testAddresses[0], solanaWallet.address])
  await page.goto('/dashboard')
  await waitUntilLoaded(page, TIMEOUT)
  await expectPositionsOf(page, testAddresses[0])
  await expect(async () => {
    const rows = await readRows(page)
    const jupiterRow = rows.find(row => row.pool === jupiter.poolName)!
    const kaminoRow = rows.find(row => row.pool === kamino.poolName)!
    expect(Math.abs(jupiterRow.usd - 1000 * (jupiter.rateToPrincipal as number))).toBeLessThanOrEqual(1)
    expect(Math.abs(kaminoRow.usd - 2000)).toBeLessThanOrEqual(1)
    expectTotals(rows, parseNumber(await page.getByTestId('total-balance').innerText()), parseNumber(await page.getByTestId('total-apy').innerText()))
  }).toPass({ timeout: TIMEOUT })
  await expect(page.getByTestId('failed-sources')).toHaveCount(0)
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('A Solana read that fails leaves a partial total', async ({ page }) => {
  // As the route answers when the RPC is down.
  await page.route('**/api/solana/balances', route => {
    const { accounts, tokens } = route.request().postDataJSON() as { accounts: string[]; tokens: string[] }
    return route.fulfill({
      json: {
        fetchedAt: Date.parse(recorded.recordedAt),
        balances: accounts.flatMap(accountAddress => tokens.map(tokenAddress =>
          ({ accountAddress, tokenAddress, status: 'failure', balance: '0', decimals: 0, uiAmount: 0 }))),
      },
    })
  })
  await page.route('**/api/positions/kamino-lend', route => route.fulfill({ status: 502, json: { error: 'down' } }))
  await watchAddresses(page, [testAddresses[0], solanaWallet.address])
  await page.goto('/dashboard')
  await expect(page.getByTestId('failed-sources')).toContainText('Solana balances', { timeout: TIMEOUT })
  await expect(page.getByTestId('failed-sources')).toContainText('Kamino')
  await expectPositionsOf(page, testAddresses[0])
})

test('ether.fi Cash: vault tokens supplied in its market join the positions, or ether.fi is reported', async ({ page }) => {
  const vault = recorded.adapters['etherfi-liquid'].opportunities.find(o => o.id === 'etherfi-liquid-usd-10')!
  // The test wallet has no ether.fi Cash account: 1,000 liquidUSD supplied are made up on top of the recording.
  await page.route('**/api/positions/etherfi-liquid', route => route.fulfill({
    json: {
      fetchedAt: Date.parse(recorded.recordedAt),
      positions: [{
        accountAddress: testAddresses[0], chainId: vault.chainId, poolTokenAddress: vault.poolTokenAddress,
        balance: '1000000000', poolTokenDecimals: vault.poolTokenDecimals, apy: vault.apy,
      }],
    },
  }))
  await watchAddresses(page, [testAddresses[0]])
  await page.goto('/dashboard')
  await waitUntilLoaded(page, TIMEOUT)
  await expect(async () => {
    const rows = (await readRows(page)).filter(row => row.pool === vault.poolName)
    expect(rows).toHaveLength(1)
    expect(Math.abs(rows[0].usd - 1000 * (vault.rateToPrincipal as number))).toBeLessThanOrEqual(1)
  }).toPass({ timeout: TIMEOUT })
  await expect(page.getByTestId('failed-sources')).toHaveCount(0)

  await page.route('**/api/positions/etherfi-liquid', route => route.fulfill({ status: 502, json: { error: 'down' } }))
  await page.reload()
  await expect(page.getByTestId('failed-sources')).toContainText('ether.fi Liquid', { timeout: TIMEOUT })
  await expectPositionsOf(page, testAddresses[0])
  expect((await readRows(page)).filter(row => row.pool === vault.poolName)).toEqual([])
})

/**
 * The recorded stocks, with their amounts in USD computed here: the multiplier is in `amount`, once, and `price` is per
 * share. `change` is null without a 24h change (a closed market, or a bToken).
 */
const recordedStocks = recorded.stocks.answer.stocks.map(stock => {
  const value = stock.amount * stock.price!
  return { ...stock, value, change: stock.change24h === null ? null : value - value / (1 + stock.change24h) }
}).sort((a, b) => b.value - a.value)
const issuerNames = { xstocks: 'xStocks', coinbase: 'Coinbase', backed: 'Backed' }
type Origin = { issuer: keyof typeof issuerNames; chainId: number | string }
/** The issuer's badge and the chain's logo, found by their alt text, which is also their title. */
async function expectOrigin(row: Locator, { issuer, chainId }: Origin) {
  for (const name of [issuerNames[issuer], STOCK_CHAIN_NAMES[chainId]]) {
    await expect(row.getByAltText(name, { exact: true })).toHaveAttribute('title', name)
  }
}
/** A stock's own logo: the badge and the chain's logo have an alt text. */
const stockLogo = (row: Locator) => row.locator('img[alt=""]')
const sumOf = (values: number[]) => values.reduce((acc, value) => acc + value, 0)
const usd = (value: number) => `$${Math.round(Math.abs(value)).toLocaleString('en-US')}`
const signOf = (value: number) => value < 0 ? '−' : '+'
/** The note under a table of stocks: what `*` means (ADR 0025, 0026). */
const MARK_NOTE = '* not a market price of this token'
/** A price with a `*`: the issuer's quote, or the backup. */
const isMarkedPrice = (priceSource: string | null) => priceSource === 'issuer' || priceSource === 'coingecko'

/** The lines of each cell of a stock's row. The Account one is only there on wider screens, in the portfolio view. */
async function readStockRow(row: Locator) {
  const cells = await row.evaluate(element => [...element.children].map(cell => (cell as HTMLElement).innerText.split('\n')))
  const account = cells.length === 4 ? cells.splice(2, 1)[0] : undefined
  const [name, price, total] = cells
  return { name, price, account, total }
}
/** As `EthereumAddress` writes a wallet, with its link. */
const accountLine = (address: string) => `${address.slice(0, 5)}...${address.slice(-4)} ↗`
const accountLink = (address: string) => address.startsWith('0x')
  ? `https://debank.com/profile/${address}`
  : `https://explorer.solana.com/address/${address}`
const linksOf = (row: Locator) => row.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href')))
// The Stable tab stays mounted, hidden, and has the same column.
const accountHeader = (page: Page) => page.getByText('Account', { exact: true }).filter({ visible: true })

test('Stocks tab: each stock, its own total, and the currency of both tabs', async ({ page, isMobile }) => {
  await watchAddresses(page, stockAddresses)
  await page.goto('/dashboard')
  await waitUntilLoaded(page, TIMEOUT)
  const stableTotal = await page.getByTestId('total-balance').innerText()
  await tab(page, 'Stocks').click()

  const rows = page.getByTestId('stock-row')
  await expect(rows).toHaveCount(recordedStocks.length)
  // A held bToken is a row like any other, with nothing about its replacement (issue #136).
  expect(recordedStocks.some(s => s.issuer === 'backed')).toBe(true)
  await expect(page.getByText('Being replaced by')).toHaveCount(0)
  await expect(accountHeader(page)).toHaveCount(isMobile ? 0 : 1)
  for (const [i, stock] of recordedStocks.entries()) {
    const { name, price, account, total } = await readStockRow(rows.nth(i))
    // Its wallet, EVM or Solana, linked to where it can be looked up.
    expect(account).toEqual(isMobile ? undefined : stock.holders.map(accountLine))
    expect(await linksOf(rows.nth(i))).toEqual(isMobile ? [] : stock.holders.map(accountLink))
    expect(name).toEqual([stock.name, stock.symbol])
    await expectOrigin(rows.nth(i), stock)
    expect(parseNumber(price[0])).toBeCloseTo(stock.price!, 1)
    // The 24h change under the price, the shares held under the total (issue #173).
    expect(price).toHaveLength(2)
    expect(price[1]).toBe(stock.change === null ? '—'
      : `${stock.changeFromBackup ? '*' : ''}${signOf(stock.change)}${Math.abs(stock.change24h! * 100).toFixed(2)}%`)
    expect(total).toHaveLength(2)
    expect(total[0]).toBe(usd(stock.value))
    expect(parseNumber(total[1])).toBeCloseTo(stock.amount, 1)
    expect(price[0].startsWith('*')).toBe(isMarkedPrice(stock.priceSource))
    // The issuer's logo, really drawn.
    const logo = stockLogo(rows.nth(i))
    await expect(logo).toHaveAttribute('src', stock.logo!)
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(1)
  }
  await expect(page.getByTestId('stock-logo-placeholder')).toHaveCount(0)
  // bTokens only have the issuer's price.
  await expect(page.getByText(MARK_NOTE)).toBeVisible()
  await expect(page.getByText('not counted')).toHaveCount(0)
  // The attribution CoinGecko asks for, where its prices are used (ADR 0026).
  const backedUp = recordedStocks.some(s => s.priceSource === 'coingecko' || s.changeFromBackup)
  await expect(page.getByRole('link', { name: 'Powered by CoinGecko' })).toHaveCount(backedUp ? 1 : 0)
  const sum = sumOf(recordedStocks.map(s => s.value))
  const withChange = recordedStocks.filter(s => s.change !== null)
  const change = sumOf(withChange.map(s => s.change!))
  const before = sumOf(withChange.map(s => s.value)) - change
  await expect(page.getByTestId('stocks-total')).toHaveText(usd(sum))
  await expect(page.getByTestId('stocks-change'))
    .toHaveText(`${signOf(change)}${usd(change)} (${signOf(change)}${Math.abs(change / before * 100).toFixed(2)}%) 24h`)
  // Same wallets, same Watchlist button.
  await expect(button(page, '+ Add')).toHaveCount(0)
  await expect(button(page, `Watchlist (${stockAddresses.length})`)).toBeVisible()
  await expect(page.getByTestId('failed-stocks')).toHaveCount(0)
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)

  await page.getByTestId('stocks-total').click()
  await expect(page.getByTestId('stocks-total')).toHaveText(/^€[\d,]+$/)
  await tab(page, 'Stable').click()
  await expect(page.getByTestId('total-balance')).toHaveText(/^€[\d,]+$/)
  await page.getByTestId('total-balance').click()
  await page.getByTestId('total-balance').click()
  // Stocks are in neither the Stable total nor its positions.
  await expect(page.getByTestId('total-balance')).toHaveText(stableTotal)
  await expect(page.getByTestId('table-row').filter({ hasText: 'AAPL' })).toHaveCount(0)

  await tab(page, 'Stocks').click()
  await page.reload()
  await expect(tab(page, 'Stable')).toHaveAttribute('aria-selected', 'true')
})

// Issue #164: the Watchlist button is at the top right, on the row of the total.
test('The Watchlist button keeps its place in both tabs, also on a screen 320px wide', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 })
  await watchAddresses(page, stockAddresses)
  // Ten manual positions on top of the wallets: a total of six digits or more, and a source count of two.
  await page.addInitScript(() => {
    const settings = JSON.parse(localStorage.getItem('settings')!)
    settings.manualPositions = Array.from({ length: 10 }, (_, i) => ({
      id: `manual-Savings-${i}`, symbol: 'Savings', poolName: 'Savings', balanceUnderlying: 12345, balanceUsd: 12345,
      balance: '12345', formattedBalance: '12345', type: 'manual', apy: 0.09,
    }))
    localStorage.setItem('settings', JSON.stringify(settings))
  })
  await page.goto('/dashboard')
  await waitUntilLoaded(page, TIMEOUT)
  expect(parseNumber(await page.getByTestId('total-balance').innerText())).toBeGreaterThan(100_000)

  const sources = button(page, `Watchlist (${stockAddresses.length + 10})`)
  const place = (await sources.boundingBox())!
  expect(place.height, 'high enough to tap').toBeGreaterThanOrEqual(44)
  const onItsRow = async (totalTestId: string) => {
    const total = (await page.getByTestId(totalTestId).boundingBox())!
    expect(Math.abs(total.y + total.height / 2 - (place.y + place.height / 2)), 'on the row of the total').toBeLessThanOrEqual(2)
    expect(total.x + total.width, 'left of the button').toBeLessThanOrEqual(place.x)
  }
  await onItsRow('total-balance')
  // The APY and the earnings are one line under it.
  const apy = (await page.getByTestId('total-apy').boundingBox())!
  const earnings = (await page.getByTestId('earnings').boundingBox())!
  expect(Math.abs(apy.y + apy.height / 2 - (earnings.y + earnings.height / 2)), 'one line').toBeLessThanOrEqual(8)
  const headerBox = (await header(page).boundingBox())!
  expect(headerBox.x + headerBox.width - (place.x + place.width), 'at the right end').toBeLessThanOrEqual(11)
  await expectNoHorizontalScroll(page)

  await tab(page, 'Stocks').click()
  await expect(page.getByTestId('stocks-change')).toBeVisible()
  expect(await sources.boundingBox(), 'the button must not move from one tab to the other').toEqual(place)
  await onItsRow('stocks-total')
  await expectNoHorizontalScroll(page)
})

test('A stock held by two wallets is one row that lists both', async ({ page, isMobile }) => {
  // As the route answers when a second wallet holds some of an EVM stock and of a Solana one: the row sums them.
  const shared = (['coinbase', 'xstocks'] as const).map(issuer => {
    const stock = recordedStocks.find(s => s.issuer === issuer)!
    const other = stockAddresses.find(address =>
      address.startsWith('0x') === (issuer === 'coinbase') && !(stock.holders as string[]).includes(address))!
    return { ...stock, holders: [...stock.holders, other as WalletAddress] }
  })
  await page.route('**/api/stocks', route => route.fulfill({
    json: {
      ...recorded.stocks.answer,
      stocks: recorded.stocks.answer.stocks.map(stock => ({
        ...stock, holders: shared.find(s => s.address === stock.address && s.chainId === stock.chainId)?.holders ?? stock.holders,
      })),
    },
  }))
  await watchAddresses(page, stockAddresses)
  await page.goto('/dashboard')
  await tab(page, 'Stocks').click({ timeout: TIMEOUT })

  await expect(page.getByTestId('stock-row')).toHaveCount(recordedStocks.length)
  for (const stock of shared) {
    const row = page.getByTestId('stock-row').filter({ hasText: stock.symbol }).filter({ has: page.getByAltText(issuerNames[stock.issuer], { exact: true }) })
    await expect(row).toHaveCount(1)
    expect((await readStockRow(row)).account).toEqual(isMobile ? undefined : stock.holders.map(accountLine))
    expect(await linksOf(row)).toEqual(isMobile ? [] : stock.holders.map(accountLink))
  }
  await expect(page.getByTestId('stocks-total')).toHaveText(usd(sumOf(recordedStocks.map(s => s.value))))
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('The Stocks tab of a single wallet has no Account column', async ({ page }) => {
  const stock = recordedStocks.find(s => s.issuer === 'coinbase')!
  await page.route('**/api/stocks', route => route.fulfill({
    json: { ...recorded.stocks.answer, stocks: recorded.stocks.answer.stocks.filter(s => s.address === stock.address) },
  }))
  await page.goto(`/dashboard/${stock.holders[0]}`)
  await tab(page, 'Stocks').click({ timeout: TIMEOUT })

  const row = page.getByTestId('stock-row')
  await expect(row).toHaveCount(1)
  await expect(accountHeader(page)).toHaveCount(0)
  expect((await readStockRow(row)).account).toBeUndefined()
  await expect(row.getByRole('link')).toHaveCount(0)
})

test('The Stocks tab is grayed out when no stock is held', async ({ page }) => {
  for (const address of [testAddresses[0], solanaWallet.address]) {
    await page.goto(`/dashboard/${address}`)
    await waitUntilLoaded(page, TIMEOUT)
    await expect(tab(page, 'Stocks')).not.toHaveAttribute('aria-busy') // it is grayed out while loading too
    await expect(tab(page, 'Stocks')).toBeDisabled()
    await expect(tab(page, 'Stable')).toHaveAttribute('aria-selected', 'true')
  }
})

test('An EVM wallet opens the Stocks tab, and a failed issuer list is named', async ({ page }) => {
  const [pool] = stockAddresses.filter(address => address.startsWith('0x'))
  const evm = recordedStocks.filter(stock => stock.issuer !== 'xstocks')
  // As the route answers when the xStocks list is down.
  await page.route('**/api/stocks', route => route.fulfill({
    json: {
      ...recorded.stocks.answer,
      stocks: recorded.stocks.answer.stocks.filter(stock => stock.issuer !== 'xstocks'),
      failures: { lists: ['xstocks'], wallets: [{ address: pool, chainId: 8453 }], prices: [] },
    },
  }))
  await page.goto(`/dashboard/${pool}`)
  await tab(page, 'Stocks ⚠️').click({ timeout: TIMEOUT })
  await expect(page.getByTestId('stock-row')).toHaveCount(evm.length)
  await expect(page.getByTestId('failed-stocks')).toContainText(
    `xStocks list, wallet ${pool.slice(0, 6)}...${pool.slice(-4)} (Base)`)
  await expect(page.getByTestId('stocks-total')).toHaveText(`*${usd(sumOf(evm.map(s => s.value)))}`)
  await expectNoHorizontalScroll(page)
})

test('A stock without a logo, or with a broken one, shows its first letter', async ({ page }) => {
  const [missing, broken] = recordedStocks
  await page.route('**/api/stocks', route => route.fulfill({
    json: {
      ...recorded.stocks.answer,
      stocks: recorded.stocks.answer.stocks.map(stock => stock.symbol === missing.symbol ? { ...stock, logo: null } : stock),
    },
  }))
  await page.route(broken.logo!, route => route.fulfill({ status: 404 }))
  await watchAddresses(page, stockAddresses)
  await page.goto('/dashboard')
  await tab(page, 'Stocks').click({ timeout: TIMEOUT })

  for (const stock of [missing, broken]) {
    const row = page.getByTestId('stock-row').filter({ hasText: stock.symbol })
    await expect(row.getByTestId('stock-logo-placeholder')).toHaveText(stock.ticker[0])
    await expect(stockLogo(row)).toHaveCount(0)
    await expectOrigin(row, stock) // the letter has its badge too
  }
  await expect(page.getByTestId('stocks-total')).toHaveText(usd(sumOf(recordedStocks.map(s => s.value))))
  await expect(page.getByTestId('failed-stocks')).toHaveCount(0)
  await expectNoHorizontalScroll(page)
})

test('A long stock name is cut before its chain logo, and a badge that fails to load is a grey disc', async ({ page }) => {
  const [long] = recordedStocks
  await page.route('**/api/stocks', route => route.fulfill({
    json: {
      ...recorded.stocks.answer,
      stocks: recorded.stocks.answer.stocks.map(stock =>
        stock.address === long.address && stock.chainId === long.chainId ? { ...stock, name: 'A very long company name '.repeat(5) } : stock),
    },
  }))
  await page.route('**/logos/platforms/*.svg', route => route.fulfill({ status: 404 }))
  await watchAddresses(page, stockAddresses)
  await page.goto('/dashboard')
  await tab(page, 'Stocks').click({ timeout: TIMEOUT })

  const row = page.getByTestId('stock-row').filter({ hasText: 'A very long' })
  const name = row.getByTitle('A very long company name')
  expect(await name.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
  const chain = row.getByAltText(STOCK_CHAIN_NAMES[long.chainId], { exact: true })
  await expect(chain).toBeInViewport({ ratio: 1 })
  expect((await chain.boundingBox())!.width).toBe(16)
  await expectNoHorizontalScroll(page)

  await expect(page.getByAltText(issuerNames.xstocks, { exact: true }).first()).toHaveAttribute('src', /^data:image\/svg/)
})

test('The mUSD icon is drawn, and a grey disc takes its place if it fails to load', async ({ page }) => {
  const row = () => page.getByTestId('table-row').filter({ hasText: 'mUSD Vault' })
  const icon = () => row().getByRole('img', { name: 'mUSD', exact: true })
  const drawn = () => icon().evaluate((img: HTMLImageElement) => img.naturalWidth)

  await page.goto('/explore')
  await expect(icon()).toHaveAttribute('src', '/logos/tokens/musd.png', { timeout: TIMEOUT })
  await expect.poll(drawn).toBeGreaterThan(1)

  await page.route('**/logos/tokens/musd.png', route => route.fulfill({ status: 404 }))
  await page.reload()
  await expect(icon()).toHaveAttribute('src', /^data:image\/svg\+xml/, { timeout: TIMEOUT })
  await expect.poll(drawn).toBeGreaterThan(1)
})

test('A failed stock read or price is shown, never taken for no stock or $0', async ({ page }) => {
  await page.route('**/api/stocks', route => route.fulfill({ status: 429, json: { error: 'Too many requests' } }))
  await watchAddresses(page, stockAddresses)
  await page.goto('/dashboard')
  await tab(page, 'Stocks ⚠️').click({ timeout: TIMEOUT }) // after the retries
  await expect(page.getByTestId('failed-stocks')).toContainText('tokenized stocks')
  await expect(page.getByTestId('stocks-total')).toHaveText('—')

  // As the route answers when one stock has no price, and another only the issuer's (which has no 24h change).
  const [priced, unpriced] = recordedStocks
  await page.route('**/api/stocks', route => route.fulfill({
    json: {
      ...recorded.stocks.answer,
      stocks: recorded.stocks.answer.stocks.map(stock => stock.symbol === unpriced.symbol
        ? { ...stock, price: null, priceSource: null, change24h: null, changeFromBackup: false, value: null }
        : { ...stock, priceSource: 'issuer', change24h: null, changeFromBackup: false }),
      failures: { lists: [], wallets: [], prices: [unpriced.symbol] },
    },
  }))
  await page.reload()
  await tab(page, 'Stocks').click()
  await expect(page.getByTestId('failed-stocks')).toContainText(`price of ${unpriced.symbol}`)
  await expect(page.getByTestId('stock-row').filter({ hasText: unpriced.symbol })).toContainText('no price')
  // The issuer's price is marked on its own line, and a missing change shows as such.
  const { price, total } = await readStockRow(page.getByTestId('stock-row').filter({ hasText: priced.symbol }))
  expect(price).toEqual([expect.stringMatching(/^\*\$[\d,.]+$/), '—'])
  expect(total).toEqual([usd(priced.value), expect.stringMatching(/^[\d,.]+$/)])
  await expect(page.getByText(MARK_NOTE)).toBeVisible()
  await expect(page.getByText('—: not in the 24h total.')).toBeVisible()
  // Every row but the unpriced one: the others have the issuer's price here. Something is left out: `*`, and no box
  // (issue #167).
  await expect(page.getByTestId('stocks-total')).toHaveText(`*${usd(sumOf(recordedStocks.map(s => s.value)) - unpriced.value)}`)
  await expect(page.getByText('Partial total')).toHaveCount(0)
  await expect(page.getByTestId('stocks-header')).not.toContainText('not counted')
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

/** Holds back the answers of these routes until the returned function is called. Call it after useRecordedData. */
async function holdBack(page: Page, url: string) {
  let release = () => {}
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route(url, async route => {
    await released
    await route.fallback()
  })
  return release
}

const loading = (page: Page) => page.getByTestId('loading')
const placeholders = (page: Page) => page.getByTestId('placeholder')

/** The loading state: placeholders, one "Loading" for a screen reader, no "…". */
async function expectPlaceholders(page: Page) {
  await expect(loading(page)).toHaveCount(1, { timeout: TIMEOUT })
  await expect(loading(page)).toHaveRole('status')
  await expect(loading(page).getByText('Loading', { exact: true })).toHaveCount(1)
  await expect(placeholders(page).first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText('…')
  await expectNoHorizontalScroll(page)
}

async function expectLoaded(page: Page) {
  await expect(page.getByTestId('table-row').first()).toBeVisible({ timeout: TIMEOUT })
  await expect(loading(page)).toHaveCount(0, { timeout: TIMEOUT })
  await expect(placeholders(page)).toHaveCount(0, { timeout: TIMEOUT })
}

test('While the Dashboard loads, placeholders show where the content will appear', async ({ page }) => {
  await watchAddresses(page, layoutAddresses)
  const release = await holdBack(page, '**/api/**')
  await page.goto('/dashboard')

  await expectPlaceholders(page)
  // The Watchlist button is already there: its count is the only number.
  await expect(button(page, `Watchlist (${layoutAddresses.length})`)).toBeVisible()
  expect((await header(page).innerText()).replace(/Watchlist \(\d+\)/, ''), 'no number before the data').not.toMatch(/\d/)
  await expect(page.getByTestId('table-row')).toHaveCount(0)
  await expect(tab(page, 'Stocks')).toBeDisabled()
  await expect(tab(page, 'Stocks')).toHaveAttribute('aria-busy', 'true')
  await expect(placeholders(page).first()).not.toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(placeholders(page).first()).toHaveCSS('animation-name', 'none')
  const loadingHeight = (await header(page).boundingBox())!.height

  release()
  await expectLoaded(page)
  await expect(tab(page, 'Stocks')).not.toHaveAttribute('aria-busy', { timeout: TIMEOUT })
  expect((await header(page).boundingBox())!.height, 'the header keeps its height').toBeCloseTo(loadingHeight, 0)
})

test('While Explore loads, placeholders show on both tabs', async ({ page }) => {
  const releaseAdapters = await holdBack(page, '**/api/adapters/**')
  const releaseList = await holdBack(page, '**/api/stocks/list')
  const releasePrices = await holdBack(page, '**/api/stocks/prices')
  await page.goto('/explore')

  await expectPlaceholders(page)
  releaseAdapters()
  await expectLoaded(page)

  await tab(page, 'Stocks').click()
  await expectPlaceholders(page)

  // The list is there, its prices still to come: a blank shape for each.
  releaseList()
  const firstStock = page.getByTestId('stock-row').first()
  await expect(firstStock).toBeVisible({ timeout: TIMEOUT })
  await expect(loading(page)).toHaveCount(0)
  await expect(firstStock.getByTestId('placeholder')).toHaveCount(2) // price, change: the volume comes with the list
  await expect(page.locator('body')).not.toContainText('…')

  releasePrices()
  await expect(placeholders(page)).toHaveCount(0, { timeout: TIMEOUT })
})

test.describe('Without JavaScript, as before the page is interactive', () => {
  test.use({ javaScriptEnabled: false })

  test('the placeholder table of Explore already has its shape', async ({ page }) => {
    await page.goto('/explore')
    // Visible: the page's own placeholders are also sent, hidden until a script puts them in place of loading.tsx's.
    const shown = page.getByTestId('loading').filter({ visible: true })
    await expect(shown.getByText('Apy', { exact: true }).locator('..')).toHaveCSS('display', 'flex')
  })
})

test('While the Zap page loads, placeholders have the shape of the form', async ({ page }) => {
  const release = await holdBack(page, '**/api/adapters/**')
  await page.goto('/swap')

  await expectPlaceholders(page)
  release()
  await expect(page.getByPlaceholder('0').first()).toBeVisible({ timeout: TIMEOUT })
  await expect(loading(page)).toHaveCount(0)
  await expect(placeholders(page)).toHaveCount(0)
})

/**
 * Holds back what the server sends of the page at `path` until `release()`. `ahead`: also what it sends before any tap
 * (the prefetch of the placeholders).
 */
async function holdBackPage(page: Page, path: string, { ahead }: { ahead: boolean }) {
  let release = () => {}
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route(url => url.pathname === path, async route => {
    if (ahead || !route.request().headers()['next-router-prefetch']) await released
    await route.fallback()
  })
  return release
}

const TAB_PATHS = { 'Dashboard': '/dashboard', 'Explore': '/explore', 'Zap (beta)': '/swap' }
type TabName = keyof typeof TAB_PATHS

/** The app's own requests for the page at `path` get no answer (not ahead: its prefetch still does); a full load of it does. */
const hangPage = (page: Page, path: string, { ahead }: { ahead: boolean }) => page.route(url => url.pathname === path, route => {
  const headers = route.request().headers()
  if (headers['rsc'] && (ahead || !headers['next-router-prefetch'])) return
  return route.fallback()
})

/** Marks the document on screen: a full load makes another one. */
const markDocument = (page: Page) => page.evaluate(() => { Object.assign(window, { isSameDocument: true }) })
const isSameDocument = (page: Page) => page.evaluate(() => 'isSameDocument' in window)

/** What only this page shows, once it is there. */
const TAB_CONTENT = {
  'Dashboard': portfolioView,
  'Explore': (page: Page) => page.getByPlaceholder('Search...'),
  'Zap (beta)': (page: Page) => page.getByPlaceholder('0').first(),
}

const expectContent = (page: Page, name: TabName) => expect(TAB_CONTENT[name](page), `the content of ${name}`).toBeVisible({ timeout: TIMEOUT })

const bottomBar = (page: Page) => page.getByTestId('bottom-bar')
const bottomTab = (page: Page, name: TabName) => bottomBar(page).getByRole('link', { name, exact: true })

async function expectHighlighted(page: Page, highlighted: TabName) {
  for (const name of Object.keys(TAB_PATHS) as TabName[]) {
    await expect(bottomTab(page, name).getByText(name, { exact: true }), name).toHaveCSS('font-weight', name === highlighted ? '700' : '400')
  }
}

async function expectOnTab(page: Page, name: TabName) {
  await expect(page).toHaveURL(url => url.pathname === TAB_PATHS[name])
  await expect(bottomBar(page).locator('[aria-current=page]')).toHaveAccessibleName(name)
  await expectHighlighted(page, name)
}

test.describe('The bottom bar of a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'a desktop has the sidebar instead')
  test.beforeEach(({ page }) => watchAddresses(page, [testAddresses[0]]))

  test('highlights the tapped tab at once, before anything of its page', async ({ page }) => {
    const release = await holdBackPage(page, '/explore', { ahead: true })
    await page.goto('/dashboard')
    await waitUntilLoaded(page, TIMEOUT)

    await bottomTab(page, 'Explore').tap()
    await expectHighlighted(page, 'Explore')
    // Still on the Dashboard, and said so.
    await expect(page).toHaveURL(/\/dashboard$/)
    await expect(bottomBar(page).locator('[aria-current=page]')).toHaveAccessibleName('Dashboard')
    await expect(portfolioView(page)).toBeVisible()

    release()
    await expectOnTab(page, 'Explore')
    await expectContent(page, 'Explore')
  })

  for (const [from, to] of [['Dashboard', 'Explore'], ['Explore', 'Dashboard'], ['Dashboard', 'Zap (beta)']] as const) {
    test(`shows the placeholders of ${to} while the server has not answered`, async ({ page }) => {
      const release = await holdBackPage(page, TAB_PATHS[to], { ahead: false })
      // The placeholders are fetched ahead, with the menu on screen.
      const prefetched = page.waitForResponse(response => new URL(response.url()).pathname === TAB_PATHS[to])
      await page.goto(TAB_PATHS[from])
      await (await prefetched).finished()
      await waitUntilLoaded(page, TIMEOUT)

      await bottomTab(page, to).tap()
      await expectPlaceholders(page)
      await expectOnTab(page, to)

      release()
      await expect(loading(page)).toHaveCount(0, { timeout: TIMEOUT })
      await expect(placeholders(page)).toHaveCount(0, { timeout: TIMEOUT })
      await expectContent(page, to)
    })
  }

  test('takes a tap at its top and bottom edges', async ({ page }) => {
    await page.goto('/dashboard')
    await waitUntilLoaded(page, TIMEOUT)
    const bar = (await bottomBar(page).boundingBox())!
    const tapAt = async (name: TabName, y: number) => {
      const link = (await bottomTab(page, name).boundingBox())!
      await page.touchscreen.tap(link.x + link.width / 2, y)
      await expectOnTab(page, name)
      await expectContent(page, name)
    }
    await tapAt('Explore', bar.y + 1)
    await tapAt('Dashboard', bar.y + bar.height - 1)
  })

  test('ends on the last of two quick taps', async ({ page }) => {
    const releaseExplore = await holdBackPage(page, '/explore', { ahead: true })
    const releaseSwap = await holdBackPage(page, '/swap', { ahead: true })
    await page.goto('/dashboard')
    await waitUntilLoaded(page, TIMEOUT)

    await bottomTab(page, 'Explore').tap()
    await expectHighlighted(page, 'Explore')
    await bottomTab(page, 'Zap (beta)').tap()
    await expectHighlighted(page, 'Zap (beta)')

    // The first page answers last: it must not take over.
    releaseSwap()
    await expectOnTab(page, 'Zap (beta)')
    releaseExplore()
    await page.waitForLoadState('networkidle')
    await expectOnTab(page, 'Zap (beta)')
    await expectContent(page, 'Zap (beta)')
  })

  test('loads the page in full when its request hangs', async ({ page }) => {
    await hangPage(page, '/explore', { ahead: true })
    await page.goto('/dashboard')
    await waitUntilLoaded(page, TIMEOUT)
    await markDocument(page)

    await bottomTab(page, 'Explore').tap()
    await expectHighlighted(page, 'Explore')
    await expect(page).toHaveURL(/\/dashboard$/)

    await expectContent(page, 'Explore')
    await expectOnTab(page, 'Explore')
    expect(await isSameDocument(page), 'loaded in full').toBe(false)
  })

  test('loads the page in full when it stays on its placeholders', async ({ page }) => {
    await hangPage(page, '/explore', { ahead: false })
    const prefetched = page.waitForResponse(response => new URL(response.url()).pathname === '/explore')
    await page.goto('/dashboard')
    await (await prefetched).finished()
    await waitUntilLoaded(page, TIMEOUT)
    await markDocument(page)

    await bottomTab(page, 'Explore').tap()
    await expectPlaceholders(page)
    await expectOnTab(page, 'Explore')

    await expectContent(page, 'Explore')
    await expectOnTab(page, 'Explore')
    expect(await isSameDocument(page), 'loaded in full').toBe(false)
  })

  test('does not keep the highlight on a page that does not come at all', async ({ page }) => {
    // Its own requests hang, and the full load gets nothing to show (204): the browser stays on the page.
    await page.route(url => url.pathname === '/explore', route => route.request().headers()['rsc'] ? undefined : route.fulfill({ status: 204 }))
    await page.goto('/dashboard')
    await waitUntilLoaded(page, TIMEOUT)

    await bottomTab(page, 'Explore').tap()
    await expectHighlighted(page, 'Explore')
    await page.clock.fastForward('00:10')
    await expectOnTab(page, 'Dashboard')
  })

  test('never reloads a page that is there', async ({ page }) => {
    await page.goto('/dashboard')
    await waitUntilLoaded(page, TIMEOUT)
    await markDocument(page)

    await bottomTab(page, 'Dashboard').tap() // the page on screen
    await page.clock.fastForward('00:10')
    for (const name of ['Explore', 'Zap (beta)', 'Dashboard'] as const) {
      await bottomTab(page, name).tap()
      await expectOnTab(page, name)
      await expectContent(page, name)
      await page.clock.fastForward('00:10')
    }
    expect(await isSameDocument(page)).toBe(true)
  })
})

test('A URL that is no address goes back to the Dashboard', async ({ page }) => {
  await page.goto('/dashboard/nope')
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByText('Welcome to Mallow')).toBeVisible()
})

const DAY = 24 * 60 * 60 * 1000

/** Days between the expiry of a recorded opportunity and the recording, which is the page's "now". */
const daysSinceExpiry = (opportunity: Record<string, unknown>) =>
  (Date.parse(recorded.recordedAt) - Date.parse((opportunity.expiry as { $date: string }).$date)) / DAY

test('Explore leaves out what expired more than 30 days ago, also in a search', async ({ page }) => {
  const pendle = recorded.adapters['pendle-pt']
  // Made-up markets: a recording has whatever dates Pendle had that day.
  const market = (poolName: string, days?: number) => ({
    ...pendle.opportunities[0],
    id: `test-${poolName}`,
    poolName,
    expiry: days === undefined ? undefined : { $date: new Date(Date.parse(recorded.recordedAt) + days * DAY).toISOString() },
  })
  const shown = [market('Made-up active', 90), market('Made-up expired 29 days ago', -29), market('Made-up without expiry')]
  await page.route('**/api/adapters/pendle-pt', route => route.fulfill({
    json: { ...pendle, opportunities: [...shown, market('Made-up expired 31 days ago', -31)] },
  }))
  await page.goto('/explore')
  await waitUntilLoaded(page, TIMEOUT)

  await page.getByRole('textbox').fill('made-up')
  await expect(page.getByTestId('table-row')).toHaveCount(shown.length)
  expect((await readRows(page)).map(row => row.pool).sort()).toEqual(shown.map(o => o.poolName).sort())
  await page.getByRole('textbox').fill('31 days')
  await expect(page.getByTestId('table-row')).toHaveCount(0)
})

test('The Dashboard still shows a held PT that expired long ago, with its value', async ({ page }) => {
  const held = recorded.expected.find(position => position.adapter === 'pendle-pt')!
  const market = recorded.adapters['pendle-pt'].opportunities
    .find(o => (o.poolTokenAddress as string).toLowerCase() === held.token.toLowerCase())!
  expect(daysSinceExpiry(market), 'the recorded PT expired long ago').toBeGreaterThan(30)

  await page.goto(`/dashboard/${held.account}`)
  await waitUntilLoaded(page, TIMEOUT)
  await expectPositionsOf(page, held.account)
  await expectNoBrokenText(page)
})

test('Explore lists every protocol, sorts and filters', async ({ page }) => {
  await page.goto('/explore')
  await waitUntilLoaded(page, TIMEOUT)
  // sky-ssr only feeds other adapters: it isn't listed. Nor is what expired more than 30 days ago.
  const listed = Object.entries(recorded.adapters).filter(([id]) => id !== 'sky-ssr').flatMap(([, a]) => a.opportunities)
    .filter(o => !o.expiry || daysSinceExpiry(o) <= 30)
  await expect(page.getByTestId('table-row')).toHaveCount(listed.length)
  const rows = await readRows(page)
  expect(rows.map(row => row.apy)).toEqual([...rows.map(row => row.apy)].sort((a, b) => b - a))
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)

  await page.getByRole('textbox').fill('morpho')
  const morpho = listed.filter(o => `${o.platform} ${o.poolName}`.toLowerCase().includes('morpho')).length
  await expect(page.getByTestId('table-row')).toHaveCount(morpho)

  // By chain name: the Solana rows.
  await page.getByRole('textbox').fill('solana')
  const solana = listed.filter(o => o.chainId === 'solana')
  expect(solana.length).toBeGreaterThan(0)
  await expect(page.getByTestId('table-row')).toHaveCount(solana.length)
  expect((await readRows(page)).every(row => row.images.includes('Solana'))).toBe(true)
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

// ADR 0022: a saved result whose source stopped answering is still shown, and said to be old.
test('Explore and the Dashboard say which data is old', async ({ page }) => {
  const since = Date.parse(recorded.recordedAt) - 3 * 3_600_000
  await page.route('**/api/adapters/aave-v3', route => route.fulfill({
    json: { ...recorded.adapters['aave-v3'], stale: { since, chainIds: [42161] } },
  }))
  const notice = page.getByTestId('stale-sources')
  for (const path of ['/explore', `/dashboard/${testAddresses[0]}`]) {
    await page.goto(path)
    await waitUntilLoaded(page, TIMEOUT)
    await expect(notice).toContainText('Aave (Arbitrum One) 3 h ago')
  }
  await expect(page.getByTestId('failed-sources')).toHaveCount(0) // old is not missing
  await expectNoHorizontalScroll(page)
})

const { stocks: catalog, prices: catalogPrices } = recorded.stockCatalog

/** What a row of Explore's Stocks tab reads: name and symbol, then price and 24h change, then 24h volume. */
function expectedStockCells(stock: typeof catalog[number]) {
  const { price, priceSource, change24h, changeFromBackup } = catalogPrices[stockKey(stock)]
  const usdPrice = price!.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
  const change = change24h === null ? '—'
    : `${changeFromBackup ? '*' : ''}${change24h ? signOf(change24h) : ''}${Math.abs(change24h * 100).toFixed(2)}%`
  return [
    [stock.name, stock.symbol],
    [`${isMarkedPrice(priceSource) ? '*' : ''}${usdPrice}`, change],
    [formatVolume(stock.volume24h)],
  ]
}

const readStockCells = (page: Page) => page.getByTestId('stock-row')
  .evaluateAll(rows => rows.map(row => [...row.children].map(cell => (cell as HTMLElement).innerText.split('\n'))))

/** The tokens of each price request of the page, as `chainId:address`, filled while it runs. */
function collectPriceRequests(page: Page) {
  const asked: string[][] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/stocks/prices') asked.push(request.postDataJSON().tokens.map(stockKey))
  })
  return asked
}

test('Explore Stocks tab: search and "Show more", pricing only the rows shown', async ({ page }) => {
  const asked = collectPriceRequests(page)
  const keys = catalog.map(stockKey)
  const rows = page.getByTestId('stock-row')
  const search = page.getByRole('textbox')
  const expectRows = (stocks: typeof catalog) => expect(async () => {
    expect(await readStockCells(page)).toEqual(stocks.map(expectedStockCells))
  }).toPass({ timeout: TIMEOUT })

  await page.goto('/explore')
  await waitUntilLoaded(page, TIMEOUT)
  expect(asked, 'the Stable tab asks no stock price').toEqual([])
  await tab(page, 'Stocks').click()
  await expectRows(catalog.slice(0, 10))
  for (const [i, stock] of catalog.slice(0, 10).entries()) await expectOrigin(rows.nth(i), stock)
  await expect(page.getByTestId('table-row').first()).toBeHidden()
  // The whole price traffic of a visit: one request for the first page (one Jupiter call, see the unit test).
  expect(asked).toEqual([keys.slice(0, 10)])
  // The most traded first, both issuers together (ADR 0027).
  const volumes = catalog.map(stock => stock.volume24h ?? 0)
  expect(volumes).toEqual([...volumes].sort((a, b) => b - a))
  expect(new Set(catalog.map(stock => stock.issuer))).toEqual(new Set(['xstocks', 'coinbase']))
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)

  // The search covers the whole list, not only the rows shown.
  const last = catalog[catalog.length - 1]
  await search.fill(last.symbol.toLowerCase())
  await expectRows([last])
  expect(asked.slice(1)).toEqual([[stockKey(last)]])
  await expect(button(page, 'Show more')).toHaveCount(0)
  await search.fill('no such stock')
  await expect(page.getByText('No stock matches.')).toBeVisible()
  await search.fill('')
  await expect(rows).toHaveCount(10)
  expect(asked, 'the first page is not asked again').toHaveLength(2)

  await button(page, 'Show more').click()
  await expectRows(catalog.slice(0, 20))
  await button(page, 'Show more').click()
  await expectRows(catalog)
  await expect(button(page, 'Show more')).toHaveCount(0)
  expect(asked.slice(2), 'one request for each page added').toEqual([keys.slice(10, 20), keys.slice(20, 30)])
  if (catalog.some(stock => {
    const { priceSource, changeFromBackup } = catalogPrices[stockKey(stock)]
    return isMarkedPrice(priceSource) || changeFromBackup
  })) await expect(page.getByText(MARK_NOTE)).toBeVisible()
  await expect(page.getByText('Prices can differ from the stock market')).toBeVisible()
  await expect(page.getByTestId('failed-stocks')).toHaveCount(0)
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)

  await page.reload()
  await expect(tab(page, 'Stable')).toHaveAttribute('aria-selected', 'true')
})

test('Explore warns when the stock list cannot be read, instead of showing no stock', async ({ page }) => {
  await page.route('**/api/stocks/list', route => route.fulfill({ status: 502, json: { error: 'down' } }))
  await page.goto('/explore')
  await tab(page, 'Stocks').click()
  await expect(page.getByTestId('failed-stocks'))
    .toHaveText('⚠️ Could not load: xStocks list, Coinbase stocks list.', { timeout: TIMEOUT }) // after the retries
  await expect(page.getByTestId('stock-row')).toHaveCount(0)
  await expect(page.getByText('No stock matches.')).toHaveCount(0)
  await expectNoHorizontalScroll(page)
})

test('Explore shows one issuer\'s stocks when the other\'s list cannot be read, and names it', async ({ page }) => {
  const xstocks = catalog.filter(stock => stock.issuer === 'xstocks')
  await page.route('**/api/stocks/list', route => route.fulfill({ json: { stocks: xstocks, failed: ['coinbase'], volumesPending: false } }))
  await page.goto('/explore')
  await tab(page, 'Stocks').click()
  await expect(async () => {
    expect(await readStockCells(page)).toEqual(xstocks.slice(0, 10).map(expectedStockCells))
  }).toPass({ timeout: TIMEOUT })
  await expect(page.getByTestId('failed-stocks')).toHaveText('⚠️ Could not load: Coinbase stocks list.')
  await expectNoHorizontalScroll(page)
})

test('Explore shows a missing price as such, and warns when its read failed', async ({ page }) => {
  const [none, failed, noChange] = catalog
  const noPrice = { price: null, priceSource: null, change24h: null }
  // A stock without a price keeps its volume, and one without a volume its price.
  await page.route('**/api/stocks/list', route => route.fulfill({
    json: {
      stocks: catalog.map(stock => stock === none || stock === noChange ? { ...stock, volume24h: null } : stock),
      failed: [], volumesPending: false,
    },
  }))
  await page.route('**/api/stocks/prices', route => route.fulfill({
    json: {
      prices: {
        ...catalogPrices,
        [stockKey(none)]: noPrice,
        [stockKey(failed)]: noPrice,
        [stockKey(noChange)]: { ...catalogPrices[stockKey(noChange)], change24h: null },
      },
      failed: [stockKey(failed)],
    },
  }))
  await page.goto('/explore')
  await tab(page, 'Stocks').click()
  await expect(page.getByTestId('failed-stocks')).toHaveText(`⚠️ Could not load: price of ${failed.symbol}.`, { timeout: TIMEOUT })
  const cells = await readStockCells(page)
  expect(cells[0].slice(1)).toEqual([['—', '—'], ['—']])
  expect(cells[1].slice(1)).toEqual([['—', '—'], [formatVolume(failed.volume24h)]])
  expect(cells[2][1]).toEqual([expectedStockCells(noChange)[1][0], '—'])
  expect(cells[2][2]).toEqual(['—'])

  // The route refuses: the list stays, without any price.
  await page.route('**/api/stocks/prices', route => route.fulfill({ status: 429, json: { error: 'Too many requests' } }))
  await page.reload()
  await tab(page, 'Stocks').click()
  await expect(page.getByTestId('failed-stocks')).toContainText(`price of ${none.symbol}`, { timeout: TIMEOUT })
  expect((await readStockCells(page)).map(row => row[1])).toEqual(Array(10).fill(['—', '—']))
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('Swap page opens', async ({ page }) => {
  await page.goto('/swap')
  await expect(page.locator('body')).toContainText(/Zap|Connect/i)
  await expectNoBrokenText(page)
})

// On by default: the server renders the switch, so it doesn't appear after the page. The tests above use it.
test('The server renders the Stocks tab of Explore', async ({ request }) => {
  expect(await (await request.get('/explore')).text()).toContain('role="tablist"')
})

test.describe('With FEATURE_STOCKS=off', () => {
  test.skip(!featuresOffURL, 'needs the second server of playwright.config.ts')
  test.use({ baseURL: featuresOffURL })

  /** The paths of the stock routes this page asked for, filled while it runs. */
  function collectStockRequests(page: Page) {
    const asked: string[] = []
    page.on('request', request => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/stocks')) asked.push(pathname)
    })
    return asked
  }

  test('the Dashboard has no switch and asks for no stock', async ({ page }) => {
    const asked = collectStockRequests(page)
    await watchAddresses(page, stockAddresses)
    for (const path of ['/dashboard', `/dashboard/${stockAddresses[0]}`]) {
      await page.goto(path)
      await waitUntilLoaded(page, TIMEOUT)
      await expect(page.getByRole('tablist')).toHaveCount(0)
      expect((await header(page).boundingBox())!.y, 'the header is at the top of the page').toBeLessThanOrEqual(1)
      await expectNoBrokenText(page)
      await expectNoHorizontalScroll(page)
    }
    expect(asked).toEqual([])
  })

  test('Explore has no switch and asks for no stock', async ({ page, request }) => {
    expect(await (await request.get('/explore')).text()).not.toContain('role="tablist"')
    const asked = collectStockRequests(page)
    await page.goto('/explore')
    await waitUntilLoaded(page, TIMEOUT)
    await expect(page.getByRole('tablist')).toHaveCount(0)
    await expectNoBrokenText(page)
    await expectNoHorizontalScroll(page)
    expect(asked).toEqual([])
  })

  test('the stock routes answer 404', async ({ request }) => {
    expect((await request.post('/api/stocks', { data: { accounts: stockAddresses } })).status()).toBe(404)
    expect((await request.get('/api/stocks/list')).status()).toBe(404)
    expect((await request.post('/api/stocks/prices', { data: { tokens: [] } })).status()).toBe(404)
  })
})

const SERVER_SENTENCE = 'Wallets and manual positions are saved on mallow\'s server, API keys stay in this browser.'

test.describe('With a database, the portfolio is saved on the server', () => {
  test.skip(!databaseURL, 'needs the third server of playwright.config.ts')
  test.use({ baseURL: databaseURL })

  const addresses = (portfolio: { onChainAccounts: { address: string }[] } | null) =>
    portfolio?.onChainAccounts.map(account => account.address)
  const syncState = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('portfolioSync') ?? 'null'))

  test('an existing one on the first visit, then read back, and deleted with its last source', async ({ page }) => {
    const server = await usePortfolioServer(page)
    await watchAddresses(page, [testAddresses[0]])
    await page.goto('/explore') // any page
    await expect.poll(() => addresses(server.portfolio)).toEqual([testAddresses[0]])
    // The server has it before the page has the answer: leaving now, the page would send it again, over version 2.
    await expect.poll(() => syncState(page)).toMatchObject({ version: 1 })

    // A newer copy on the server is taken on the next load.
    server.portfolio = {
      version: 2, manualPositions: [],
      onChainAccounts: [{ address: testAddresses[0], chainType: 'evm' }, { address: testAddresses[1], chainType: 'evm' }],
    }
    await page.goto('/dashboard')
    await button(page, 'Watchlist (2)').click()
    await expect(dialog(page)).toContainText(SERVER_SENTENCE)
    await expectNoHorizontalScroll(page)

    await button(page, `Remove wallet ${testAddresses[1]}`).click()
    await expect.poll(() => addresses(server.portfolio)).toEqual([testAddresses[0]])
    await button(page, `Remove wallet ${testAddresses[0]}`).click()
    await expect(page.getByText('Welcome to Mallow')).toBeVisible()
    await expect.poll(() => server.portfolio).toBeNull()
    await expect.poll(() => syncState(page)).toBeNull()
    await page.reload()
    await expect(page.getByText('Welcome to Mallow')).toBeVisible()
  })

  test('nothing is created for an address that is only checked', async ({ page }) => {
    const server = await usePortfolioServer(page)
    await page.goto(`/dashboard/${testAddresses[0]}`)
    await waitUntilLoaded(page, TIMEOUT)
    expect(await syncState(page)).toBeNull()
    await button(page, 'Save to my portfolio').click()
    await expect.poll(() => addresses(server.portfolio)).toEqual([testAddresses[0]])
  })

  test('with the database down, the Dashboard works from the browser and loses nothing', async ({ page }) => {
    await page.route('**/api/portfolio', route => route.continue()) // the real route, which finds no database
    await watchAddresses(page, [testAddresses[0]])
    const refused = page.waitForResponse('**/api/portfolio')
    await page.goto('/dashboard')
    expect((await refused).status()).toBe(503)
    await waitUntilLoaded(page, TIMEOUT)
    await expectPositionsOf(page, testAddresses[0])
    await openAdd(page)
    await button(page, 'Wallet').click()
    await dialog(page).getByLabel('Wallet address').fill(testAddresses[1])
    await button(page, 'Add').click()
    await page.reload()
    await expect(button(page, 'Watchlist (2)')).toBeVisible()

    expect(errors.filter(error => !error.endsWith('/api/portfolio: HTTP 503'))).toEqual([])
    errors.length = 0
  })
})

test('Without a database, the browser asks for no saved portfolio', async ({ page }) => {
  const asked: string[] = []
  page.on('request', request => { if (request.url().includes('/api/portfolio')) asked.push(request.method()) })
  await watchAddresses(page, [testAddresses[0]])
  await page.goto('/dashboard')
  await button(page, 'Watchlist (1)').click()
  await expect(dialog(page)).toContainText('Saved only in this browser.')
  expect(asked).toEqual([])
})

test.describe('With FEATURE_REMOTE_SETTINGS=off', () => {
  test.skip(!featuresOffURL, 'needs the second server of playwright.config.ts')
  test.use({ baseURL: featuresOffURL })

  test('the portfolio stays in the browser, and the route answers 404', async ({ page, request }) => {
    const asked: string[] = []
    page.on('request', sent => { if (sent.url().includes('/api/portfolio')) asked.push(sent.method()) })
    await watchAddresses(page, [testAddresses[0]])
    await page.goto('/dashboard')
    await button(page, 'Watchlist (1)').click()
    await expect(dialog(page)).toContainText('Saved only in this browser.')
    expect(asked).toEqual([])
    expect((await request.get('/api/portfolio')).status()).toBe(404)
    expect((await request.put('/api/portfolio', { data: {} })).status()).toBe(404)
  })
})

// The pages above never reach the server's own API routes: check that they start and refuse bad input.
test('API routes answer', async ({ request }) => {
  const id = { 'x-mallow-portfolio-id': '0'.repeat(64) }
  expect((await request.get('/api/portfolio', { headers: id })).status()).toBe(503) // no database on this server
  expect((await request.put('/api/portfolio', { headers: id, data: { version: 0, apiKeys: {} } })).status()).toBe(400)
  expect((await request.get('/api/adapters/unknown')).status()).toBe(404)
  expect((await request.post('/api/balances', { data: { accounts: ['nope'], tokens: [] } })).status()).toBe(400)
  // Each kind of wallet is refused where the other one is read.
  expect((await request.post('/api/solana/balances', { data: { accounts: [testAddresses[0]], tokens: [] } })).status()).toBe(400)
  expect((await request.post('/api/positions/kamino-lend', { data: { accounts: [testAddresses[0]] } })).status()).toBe(400)
  expect((await request.post('/api/positions/aave-app', { data: { accounts: [solanaWallet.address] } })).status()).toBe(400)
  expect((await request.post('/api/stocks/prices', { data: { tokens: ['nope'] } })).status()).toBe(400)
  expect((await request.post('/api/stocks/list')).status()).toBe(405)
})
