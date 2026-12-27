import { appendFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page, TestInfo } from '@playwright/test'
import { getRequestProblems } from './app'
import { redactSecrets } from '@/adapters/serialize'

export const RESULTS_DIR = fileURLToPath(new URL('../../e2e-results/', import.meta.url))

/** One line of e2e-results/findings.jsonl, read by scripts/agent/e2e-issues.sh. */
export type Finding = {
  /** Dedupe key: the same bug must give the same key every night. */
  key: string;
  title: string;
  severity: 'high' | 'medium' | 'low';
  device: 'desktop' | 'mobile';
  evidence: string;
  verify: string;
  source: 'check' | 'exploration';
  /** File name in e2e-results/. */
  screenshot?: string;
}

export const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)

export function addFinding(finding: Finding) {
  mkdirSync(RESULTS_DIR, { recursive: true })
  appendFileSync(`${RESULTS_DIR}findings.jsonl`, `${redactSecrets(JSON.stringify(finding))}\n`)
}

/** Reports a nightly check that failed on its last attempt. */
export async function reportFailure(page: Page, testInfo: TestInfo) {
  if (testInfo.status === testInfo.expectedStatus) return
  const calls = getRequestProblems(page)
  if (calls.length > 0) console.log(`Calls that failed or never answered:\n${calls.join('\n')}`)
  if (testInfo.retry < testInfo.project.retries) return
  const device = testInfo.project.name.endsWith('mobile') ? 'mobile' : 'desktop'
  const id = slug(testInfo.title)
  const screenshot = `check-${id}-${device}.png`
  const saved = await page.screenshot({ path: `${RESULTS_DIR}${screenshot}` }).then(() => true, () => false)
  // eslint-disable-next-line no-control-regex
  const message = (testInfo.error?.message ?? 'unknown error').replace(/\u001b\[[0-9;]*m/g, '')
  addFinding({
    key: `e2e:check:${id}`, // same bug on both devices: one issue
    title: `[bug] E2E: ${testInfo.title}`,
    severity: /amounts match/.test(testInfo.title) ? 'high' : 'medium',
    device,
    evidence: `${page.url().replace(/^https?:\/\/[^/]+/, '')} (${device})\n${message.slice(0, 2500)}${
      calls.length > 0 ? `\n\nCalls that failed or never answered:\n${calls.slice(0, 15).join('\n')}` : ''}`,
    verify: '`yarn build && yarn test:e2e:nightly` passes (live data, same check).',
    source: 'check',
    screenshot: saved ? screenshot : undefined,
  })
}
