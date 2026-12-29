import type { Page } from '@playwright/test'
import type { SyncedSettings } from '@/lib/accountSettings'

export const ACCOUNT_EMAIL = 'you@example.com'

/**
 * The account routes of a server with accounts, in memory (ADR 0021): any 6-digit code signs in. Call it after
 * useRecordedData. Returns what the account holds and what the page sent. `down`: its database does not answer.
 * `refuses`: it refuses every list sent to it (too many wallets).
 */
export async function useFakeAccount(page: Page, { signedIn = false, settings, down = false }: { signedIn?: boolean; settings?: SyncedSettings; down?: boolean } = {}) {
  const state = { signedIn, down, refuses: false, deleted: false, version: settings ? 1 : 0, settings: settings ?? null, sent: [] as unknown[] }
  const user = { id: 'user-1', email: ACCOUNT_EMAIL }
  await page.route(url => url.pathname === '/api/account' || url.pathname.startsWith('/api/account/'), async route => {
    const request = route.request()
    const path = `${request.method()} ${new URL(request.url()).pathname.slice('/api/account'.length)}`
    if (path === 'GET ') return route.fulfill({ json: state.down ? { enabled: true, unavailable: true } : { enabled: true, user: state.signedIn ? user : null } })
    if (state.down) return route.fulfill({ status: 503, json: { error: 'unavailable' } })
    if (path === 'POST /code') return route.fulfill({ json: {} })
    if (path === 'POST /sign-in') {
      state.signedIn = true
      return route.fulfill({ json: { user } })
    }
    if (path === 'POST /sign-out') {
      state.signedIn = false
      return route.fulfill({ json: {} })
    }
    if (!state.signedIn) return route.fulfill({ status: 401, json: { error: 'signed-out' } })
    if (path === 'GET /settings') return route.fulfill({ json: { userId: user.id, version: state.version, settings: state.settings } })
    if (path === 'DELETE ') {
      Object.assign(state, { signedIn: false, deleted: true })
      return route.fulfill({ json: {} })
    }
    if (path === 'PUT /settings') {
      if (state.refuses) return route.fulfill({ status: 400, json: { error: 'invalid-settings' } })
      const body = request.postDataJSON()
      state.sent.push(body)
      state.settings = body.settings
      return route.fulfill({ json: { version: ++state.version } })
    }
    return route.fulfill({ status: 404, json: {} })
  })
  return state
}
