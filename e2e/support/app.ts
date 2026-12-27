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

/** Sets the watched addresses the way the Settings page does, before the app starts. */
export async function watchAddresses(page: Page, addresses: string[]) {
  await page.addInitScript(list => {
    if (localStorage.getItem('settings')) return // keep what the test saved itself
    const keys = ['coinbaseKeyName', 'coinbaseApiSecret', 'krakenApiKey', 'krakenApiSecret', 'binanceApiKey', 'binanceApiSecret',
      'bitstampApiKey', 'bitstampApiSecret', 'okxApiKey', 'okxApiSecret', 'okxApiPassphrase']
    localStorage.setItem('settings', JSON.stringify({
      apiKeys: Object.fromEntries(keys.map(k => [k, ''])),
      onChainAccounts: list.map(address => ({ address, chainType: 'evm' })),
      manualPositions: [],
    }))
  }, addresses)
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

const isSourceRoute = (url: URL) => /^\/api\/(adapters|positions)\//.test(url.pathname)

const sourceName = (url: URL) => url.hostname === 'localhost' ? url.pathname.split('/').pop()! : url.hostname

/** A protocol's source didn't answer: our routes say 502, or the page reads the source itself. Not a bug of the app. */
const isDownSource = (url: URL, status: number) =>
  (status === 502 && isSourceRoute(url)) || (url.hostname === 'api.beefy.finance' && status >= 400)

/** Names of the sources that didn't answer this page. Filled while the page runs. */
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

/** The entries /api/balances couldn't read (it answers 200, with a balance of 0). Call it before the first goto. */
export function collectFailedBalances(page: Page): () => Promise<BalanceEntry[]> {
  const reads: Promise<BalanceEntry[]>[] = []
  page.on('response', response => {
    if (new URL(response.url()).pathname !== '/api/balances' || !response.ok()) return
    reads.push(response.json().then(
      (body: { balances: BalanceEntry[] }) => body.balances.filter(entry => entry.status === 'failure'),
      () => [])) // the page was closed before the body arrived
  })
  return async () => (await Promise.all(reads)).flat()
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
const hangingSources = new WeakMap<Page, () => string[]>()
/** A source that hasn't answered for this long hangs. Below the time a page gets to load. */
const HANGING_MS = 60_000

/** Remembers the calls that fail or never answer, to explain a page stuck on "Loading...". Call it before the first goto. */
export function trackRequests(page: Page) {
  const pending = new Map<Request, number>() // → when it started
  const failed: string[] = []
  const name = (request: Request) => `${request.method()} ${request.url().split('?')[0].slice(0, 120)}`
  page.on('request', request => {
    if (['fetch', 'xhr'].includes(request.resourceType())) pending.set(request, Date.now())
  })
  page.on('requestfinished', request => pending.delete(request))
  page.on('requestfailed', request => {
    if (pending.delete(request)) failed.push(`${name(request)}: ${request.failure()?.errorText}`)
  })
  page.on('response', response => {
    if (response.status() >= 400) failed.push(`${name(response.request())}: HTTP ${response.status()}`)
  })
  requestProblems.set(page, () => [...new Set([...failed, ...[...pending.keys()].map(request => `${name(request)}: no answer`)])])
  hangingSources.set(page, () => [...new Set([...pending]
    .filter(([, since]) => Date.now() - since >= HANGING_MS)
    .map(([request]) => new URL(request.url()))
    .filter(url => isSourceRoute(url) || url.hostname === 'api.beefy.finance')
    .map(sourceName))])
}

export const getRequestProblems = (page: Page) => requestProblems.get(page)?.() ?? []
/** Sources that are down without saying so: the page still waits for them. Needs trackRequests. */
export const getHangingSources = (page: Page) => hangingSources.get(page)?.() ?? []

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
      account: row.querySelector<HTMLAnchorElement>('a[href*="/profile/0x"]')?.href.split('/').pop(),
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
