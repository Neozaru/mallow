import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { installWallet, watchAddresses } from './support/app'
import { useRecordedData } from './support/recorded'
import { layoutAddresses, testAddresses } from './support/wallets'

// Screenshots for the before/after comment on PRs. scripts/agent/ui-shots.sh runs this against the base build
// (SHOTS_SIDE=before), then against the PR's, on recorded data. No check here: a page that is broken or lacks a
// button is photographed as it is.
const OUT = fileURLToPath(new URL('../e2e-results/shots/', import.meta.url))
const SIDE = process.env.SHOTS_SIDE === 'before' ? 'before' : 'after'
const TIMEOUT = 15_000

type Shot = {
  name: string; // lowercase letters, digits and dashes: it becomes a file name
  path: string;
  addresses?: string[];
  wallet?: string; // a browser wallet, already connected
  down?: string; // URL of a source that answers with an error
  table?: boolean; // wait for its rows
  open?: (page: Page) => Promise<void>; // for what only shows after a click: a dialog, a warning
}

// A change that shows only in a dialog or a warning needs its own line here, with `open`.
const shots: Shot[] = [
  { name: 'dashboard', path: `/dashboard/${testAddresses[0]}`, table: true },
  { name: 'portfolio', path: '/dashboard', addresses: layoutAddresses, table: true },
  { name: 'partial-total', path: '/dashboard', addresses: layoutAddresses, down: 'https://api.beefy.finance/**', table: true },
  { name: 'first-visit', path: '/dashboard' },
  {
    name: 'add-dialog', path: '/dashboard', addresses: layoutAddresses, table: true,
    open: page => page.getByRole('button', { name: '+ Add' }).click(),
  },
  {
    name: 'sources-dialog', path: '/dashboard', addresses: layoutAddresses, table: true,
    open: page => page.getByRole('button', { name: /^Sources/ }).click(),
  },
  {
    name: 'sources-dialog-connected', path: '/dashboard', addresses: layoutAddresses, wallet: layoutAddresses[0], table: true,
    open: page => page.getByRole('button', { name: /^Sources/ }).click(),
  },
  { name: 'explore', path: '/explore', table: true },
  { name: 'swap', path: '/swap' },
]

/** The page once it stops moving (late data, images, chart animations): two identical screenshots in a row. */
async function stableScreenshot(page: Page) {
  const take = () => page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide', scale: 'css' })
  let last = await take()
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(500)
    const next = await take()
    if (next.equals(last)) break
    last = next
  }
  return last
}

/**
 * The same page isn't always rendered to the same bytes (anti-aliasing, a few pixels of rounded corners): colors
 * this close count as equal. Playwright's default, 0.2, would also hide a change of shade.
 */
function looksTheSame(image: Buffer, file: string) {
  try {
    expect(image).toMatchSnapshot(file, { threshold: 0.02 }) // against before/<file>: see snapshotPathTemplate
    return true
  } catch {
    return false
  }
}

for (const { name, path, addresses, wallet, down, table, open } of shots) {
  test(name, async ({ page }, testInfo) => {
    await useRecordedData(page)
    if (down) await page.route(down, route => route.fulfill({ status: 502, json: { error: 'down' } }))
    if (addresses) await watchAddresses(page, addresses)
    if (wallet) await installWallet(page, wallet, { connected: true })
    await page.goto(path)
    const skip = (error: Error) => console.log(`${name}: ${error.message.split('\n')[0]}`)
    await page.waitForLoadState('networkidle', { timeout: TIMEOUT }).catch(skip)
    if (table) await expect(page.getByTestId('table-row').first()).toBeVisible({ timeout: TIMEOUT }).catch(skip)
    await expect(page.getByTestId('loading')).toHaveCount(0, { timeout: TIMEOUT }).catch(skip)
    page.setDefaultTimeout(5_000) // the base build may not have what `open` clicks
    await open?.(page).catch(skip)
    await page.evaluate(() => document.fonts.ready)

    const file = `${name}-${testInfo.project.name.replace('shots-', '')}.png`
    const image = await stableScreenshot(page)
    mkdirSync(`${OUT}${SIDE}`, { recursive: true })
    writeFileSync(`${OUT}${SIDE}/${file}`, image)
    if (SIDE === 'before' || !existsSync(`${OUT}before/${file}`) || looksTheSame(image, file)) return
    console.log(`Differs: ${file}`)
    mkdirSync(`${OUT}changed`, { recursive: true })
    copyFileSync(`${OUT}before/${file}`, `${OUT}changed/${file.replace('.png', '-before.png')}`)
    copyFileSync(`${OUT}${SIDE}/${file}`, `${OUT}changed/${file.replace('.png', '-after.png')}`)
  })
}
