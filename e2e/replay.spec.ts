import { existsSync, readFileSync } from 'node:fs'
import { devices, expect, test, type Browser, type Page } from '@playwright/test'
import { collectErrors, useOwnVisitorIp, watchAddresses } from './support/app'
import { describeStep, describeSymptom, type ExploredBug, type Step, type Symptom } from './support/exploration'
import { addFinding, RESULTS_DIR, slug } from './support/findings'
import { testAddresses } from './support/wallets'

// The exploring agent only describes bugs. This replays each one twice, in fresh browsers, and keeps those that
// happen both times, with a screenshot of the replay. The agent can't get an issue opened any other way.
const ANSWER = `${RESULTS_DIR}exploration.json`
const LOADING_TIMEOUT = 60_000

const device = { desktop: { viewport: { width: 1280, height: 900 } }, mobile: devices['Pixel 7'] }

async function run(page: Page, step: Step) {
  if (step.do === 'goto') {
    if (!/^\/(?!\/)/.test(step.target)) throw new Error(`not a path of the app: ${step.target}`)
    await page.goto(step.target)
  } else if (step.do === 'click') {
    const named = page.getByRole('button', { name: step.target }).or(page.getByRole('link', { name: step.target }))
    await named.or(page.getByText(step.target)).first().click({ timeout: 15_000 })
  } else {
    await page.getByLabel(step.target).or(page.getByPlaceholder(step.target)).first().fill(step.value, { timeout: 15_000 })
  }
  if (step.do !== 'fill') await page.waitForTimeout(1_000)
}

async function isThere(page: Page, { kind, text }: Symptom, errors: string[]): Promise<boolean> {
  const loaded = await expect(page.getByTestId('loading')).toHaveCount(0, { timeout: LOADING_TIMEOUT }).then(() => true, () => false)
  if (kind === 'stuck_loading') return !loaded
  if (!loaded) throw new Error('the page never loaded')
  await page.waitForTimeout(3_000) // late data
  if (kind === 'app_error') return errors.length > 0
  if (kind === 'page_too_wide') {
    return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
  }
  if (!text?.trim()) throw new Error(`${kind} needs a text`)
  const shown = await page.getByText(text).filter({ visible: true }).count() > 0
  return shown === (kind === 'text_present')
}

async function reproduces(browser: Browser, baseURL: string | undefined, bug: ExploredBug, screenshot: string): Promise<boolean> {
  const context = await browser.newContext({ ...device[bug.device], baseURL, locale: 'en-US', timezoneId: 'UTC' })
  try {
    const page = await context.newPage()
    const errors = collectErrors(page)
    await useOwnVisitorIp(page)
    await watchAddresses(page, testAddresses)
    for (const step of bug.steps) await run(page, step)
    const found = await isThere(page, bug.symptom, errors)
    if (found) await page.screenshot({ path: `${RESULTS_DIR}${screenshot}` })
    return found
  } finally {
    await context.close()
  }
}

test('replay what the agent found', async ({ browser, baseURL }) => {
  test.skip(!existsSync(ANSWER), 'no exploration.json')
  const { findings } = JSON.parse(readFileSync(ANSWER, 'utf8')) as { findings: ExploredBug[] }
  for (const [i, bug] of findings.entries()) {
    const screenshot = `exploration-${i + 1}.png`
    let result = 'reproduced twice'
    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (!await reproduces(browser, baseURL, bug, screenshot)) throw new Error(`not seen on attempt ${attempt}`)
      }
      const page = bug.steps.filter(s => s.do === 'goto').at(-1)?.target.replace(/0x[0-9a-fA-F]+/g, 'address') ?? ''
      addFinding({
        // From the symptom, not from the title: the agent words the same bug differently every night.
        key: `e2e:explore:${slug(page)}:${bug.symptom.kind}:${slug(bug.symptom.text ?? '')}`,
        title: `[bug] ${bug.title}`,
        severity: bug.severity,
        device: bug.device,
        evidence: [
          ...bug.steps.map((step, n) => `${n + 1}. ${describeStep(step)}`),
          '',
          `Expected: ${bug.expected}`,
          `Observed: ${bug.observed}`,
          `Replayed twice (${bug.device}): ${describeSymptom(bug.symptom)}.`,
        ].join('\n'),
        verify: 'Follow the steps again: the symptom is gone. Add the case to e2e/smoke.spec.ts if recorded data can show it.',
        source: 'exploration',
        screenshot,
      })
    } catch (error) {
      result = `dropped: ${(error as Error).message.split('\n')[0]}`
    }
    console.log(`- ${bug.title}: ${result}`)
  }
})
