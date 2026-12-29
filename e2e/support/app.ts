import { expect, type Page, type Request } from '@playwright/test'
import type { BalanceEntry } from '@/pages/api/balances'

/** What the user reads in a row of the positions or opportunities table. */
export type Row = {
  text: string;
  pool: string;
  images: string[]; // alt texts: token, platform, chain
  usd: number; // NaN when the row shows no $ amount
  tokens: number; // the "1,234 USDC" line
  apy: number; // percent
  account?: string; // desktop only
}

export const parseNumber = (text: string | undefined) => Number((text ?? '').replace(/[^0-9.-]/g, '') || NaN)

/** What the app saved in the browser (null: nothing). */
export const readSettings = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('settings') ?? 'null'))

/**
 * A browser wallet (EIP-6963) that only tells its address: it can't sign or send anything.
 * `connected`: already connected when the app starts.
 */
export async function installWallet(page: Page, address: string, { connected = false } = {}) {
  await page.addInitScript(({ account, startsConnected }) => {
    // Kept on reload, as a real wallet does.
    let isConnected = (sessionStorage.getItem('test-wallet') ?? (startsConnected ? 'connected' : '')) === 'connected'
    const connect = (value: boolean) => {
      isConnected = value
      sessionStorage.setItem('test-wallet', value ? 'connected' : '')
    }
    const provider = {
      request: async ({ method }: { method: string }) => {
        if (method === 'eth_requestAccounts') connect(true)
        if (method === 'wallet_revokePermissions') connect(false)
        if (method === 'eth_chainId') return '0x1'
        return method.endsWith('ccounts') ? (isConnected ? [account] : []) : null
      },
      on() {},
      removeListener() {},
    }
    const info = { uuid: 'test-wallet', name: 'Test Wallet', rdns: 'test.wallet', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' }
    window.addEventListener('eip6963:requestProvider', () =>
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) })))
  }, { account: address, startsConnected: connected })
}

/** Saves wallets in the portfolio the way the app does, before it starts. */
export async function watchAddresses(page: Page, addresses: string[]) {
  await page.addInitScript(list => {
    if (localStorage.getItem('settings')) return // keep what the test saved itself
    const keys = ['coinbaseKeyName', 'coinbaseApiSecret', 'krakenApiKey', 'krakenApiSecret', 'binanceApiKey', 'binanceApiSecret',
      'bitstampApiKey', 'bitstampApiSecret', 'okxApiKey', 'okxApiSecret', 'okxApiPassphrase']
    localStorage.setItem('settings', JSON.stringify({
      apiKeys: Object.fromEntries(keys.map(k => [k, ''])),
      onChainAccounts: list.map(address => ({ address, chainType: address.startsWith('0x') ? 'evm' : 'solana' })),
      manualPositions: [],
    }))
  }, addresses)
}

/**
 * The server of the E2E tests never counts usage (no STATS_FILE, ADR 0020): this only makes the pages believe it does,
 * so that what they send can be checked.
 */
export async function switchCountersOn(page: Page) {
  await page.route(url => url.hostname === 'localhost' && !url.pathname.startsWith('/api/'), async route => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    const body = (await response.text()).replace('<html lang="en"', '<html lang="en" data-counters="on"')
    await route.fulfill({ response, body })
  })
}

/**
 * The API limits requests per visitor and minute, and the tests share one IP: makes this page a visitor of its own.
 * Needs TRUST_PROXY on the server, else it changes nothing.
 */
export async function useOwnVisitorIp(page: Page) {
  const byte = () => Math.floor(Math.random() * 256)
  const ip = `10.${byte()}.${byte()}.${byte()}`
  await page.route(url => url.hostname === 'localhost' && url.pathname.startsWith('/api/'), route =>
    route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }))
}

const isSourceRoute = (url: URL) => /^\/api\/(adapters|positions|stocks)\//.test(url.pathname)

const sourceName = (url: URL) => url.hostname === 'localhost' ? url.pathname.split('/').pop()! : url.hostname

/** A protocol's source didn't answer: our routes say 502, or the page reads the source itself. Not a bug of the app. */
const isDownSource = (url: URL, status: number) =>
  (status === 502 && isSourceRoute(url)) || (url.hostname === 'api.beefy.finance' && status >= 400)

/** Names of the sources that answered this page with an error. Filled while the page runs. */
export function collectDownSources(page: Page): string[] {
  const down: string[] = []
  const add = (url: URL) => {
    const name = sourceName(url)
    if (!down.includes(name)) down.push(name)
  }
  page.on('response', response => {
    const url = new URL(response.url())
    if (isDownSource(url, response.status())) add(url)
  })
  page.on('requestfailed', request => {
    const url = new URL(request.url())
    if (url.hostname === 'api.beefy.finance') add(url)
  })
  return down
}

/**
 * Balances the server could not read (RPC down): it answers 200 with a 0 balance, and the page hides the position.
 * Filled while the page runs.
 */
export function collectFailedBalances(page: Page): BalanceEntry[] {
  const failed: BalanceEntry[] = []
  page.on('response', async response => {
    if (new URL(response.url()).pathname !== '/api/balances' || !response.ok()) return
    // No body left to read when the page is already closed.
    const body: { balances: BalanceEntry[] } = await response.json().catch(() => ({ balances: [] }))
    failed.push(...body.balances.filter(entry => entry.status === 'failure'))
  })
  return failed
}

/** Exceptions of the app and server errors of its own API, except a source that is down. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(`exception: ${error.message}`))
  page.on('response', response => {
    const url = new URL(response.url())
    if (response.status() >= 500 && url.hostname === 'localhost' && !isDownSource(url, response.status())) {
      errors.push(`${response.request().method()} ${url.pathname}: HTTP ${response.status()}`)
    }
  })
  return errors
}

const requestProblems = new WeakMap<Page, () => string[]>()
const pendingRequests = new WeakMap<Page, Set<Request>>()

/** Remembers the calls that fail or never answer, to explain a page stuck on "Loading...". Call it before the first goto. */
export function trackRequests(page: Page) {
  const pending = new Set<Request>()
  const failed: string[] = []
  const name = (request: Request) => `${request.method()} ${request.url().split('?')[0].slice(0, 120)}`
  page.on('request', request => {
    if (['fetch', 'xhr'].includes(request.resourceType())) pending.add(request)
  })
  page.on('requestfinished', request => pending.delete(request))
  page.on('requestfailed', request => {
    if (pending.delete(request)) failed.push(`${name(request)}: ${request.failure()?.errorText}`)
  })
  page.on('response', response => {
    if (response.status() >= 400) failed.push(`${name(response.request())}: HTTP ${response.status()}`)
  })
  requestProblems.set(page, () => [...new Set([...failed, ...[...pending].map(request => `${name(request)}: no answer`)])])
  pendingRequests.set(page, pending)
}

export const getRequestProblems = (page: Page) => requestProblems.get(page)?.() ?? []

/** Names of the sources this page still waits for: after a load timeout, a source that hangs. Needs trackRequests. */
export function getHangingSources(page: Page): string[] {
  const urls = [...(pendingRequests.get(page) ?? [])].map(request => new URL(request.url()))
  return [...new Set(urls.filter(url => isSourceRoute(url) || url.hostname === 'api.beefy.finance').map(sourceName))]
}

export async function waitUntilLoaded(page: Page, timeout: number) {
  // Client-only components: the spinner may not be there yet when the page has just loaded.
  await expect(page.getByTestId('table-row').first(), 'no table row appeared').toBeVisible({ timeout })
  await expect(page.getByTestId('loading'), 'the loading spinner never went away').toHaveCount(0, { timeout })
}

export async function readRows(page: Page): Promise<Row[]> {
  const raw = await page.getByTestId('table-row').evaluateAll(rows => rows.map(row => {
    const cells = [...row.children] as HTMLElement[]
    return {
      text: (row as HTMLElement).innerText.replace(/\s+/g, ' '),
      position: cells[0].innerText.split('\n').map(line => line.trim()).filter(Boolean),
      images: [...cells[0].querySelectorAll('img')].map(img => img.alt),
      balance: (cells[1]?.innerText ?? '').split('\n').filter(Boolean),
      apy: cells[cells.length - 1].innerText.split('\n')[0],
      account: row.querySelector<HTMLAnchorElement>('a[href*="/profile/0x"], a[href*="explorer.solana.com/address/"]')?.href.split('/').pop(),
    }
  }))
  return raw.map(({ position, balance, apy, ...rest }) => ({
    ...rest,
    pool: (position[1] ?? '').replace(/\s*↗$/, ''),
    usd: parseNumber(balance.find(line => line.startsWith('$'))),
    tokens: parseNumber(balance.find(line => !line.startsWith('$'))?.split(' ')[0]),
    apy: apy.includes('%') ? parseNumber(apy) : NaN, // "Zap" button on Base spot rows
  }))
}

/** No broken value in what the user reads. */
export async function expectNoBrokenText(page: Page) {
  const text = await page.locator('body').innerText()
  expect(text, 'broken value on the page').not.toMatch(/\b(NaN|undefined|Infinity|null)\b|\[object Object\]/)
}

export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow, 'the page is wider than the screen (px)').toBeLessThanOrEqual(1)
}
