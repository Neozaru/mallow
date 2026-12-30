"use client";

import { isEmptyPortfolio, PORTFOLIO_ID_HEADER, portfolioOf, type Portfolio } from './portfolio'
import SettingsService from './settingsService'

/**
 * Keeps the server's copy of the portfolio and the browser's in step (ADR 0024). The app only reads and writes local
 * storage (settingsService); this runs behind it and never shows anything.
 *
 * - A local copy that differs from what was last synced is written to the server.
 * - Otherwise the server's copy is read, and taken only if it is newer, or if the browser has no copy left.
 * - A failure changes nothing: the next load or change tries again.
 */

const STATE_KEY = 'portfolioSync'
const TIMEOUT_MS = 10_000
/** A write refused as old, then written again, takes 2 steps. The rest is margin against a loop. */
const MAX_STEPS = 5

type State = {
  id: string; // the secret: whoever has it has the portfolio. Not part of the settings, so never exported
  version: number; // of the server's copy, as last seen. 0: none
  synced: string | null; // what the server holds, as far as known
}

/** 256 random bits. `getRandomValues` and not `randomUUID`, which plain http pages don't have. */
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')

function readState(): State | undefined {
  try {
    const state = JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null')
    return typeof state?.id === 'string' ? state : undefined
  } catch {
    return undefined
  }
}

const writeState = (state: State) => localStorage.setItem(STATE_KEY, JSON.stringify(state))
const textOf = (portfolio: Portfolio) => JSON.stringify(portfolioOf(portfolio))
const readLocal = () => SettingsService.hasLocalCopy() ? portfolioOf(SettingsService.getSettings()) : undefined
const readLocalText = () => JSON.stringify(readLocal())

/** undefined: no usable answer (network, database down, flag turned off, ...). */
async function request(id: string, write?: Portfolio & { version: number }) {
  try {
    const response = await fetch('/api/portfolio', {
      method: write ? 'PUT' : 'GET',
      headers: { [PORTFOLIO_ID_HEADER]: id, ...(write && { 'Content-Type': 'application/json' }) },
      body: write && JSON.stringify(write),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.status !== 200 && response.status !== 409) return undefined
    return { status: response.status, body: await response.json() }
  } catch {
    return undefined
  }
}

/** The server's copy of an answer, undefined if the answer doesn't say (which is not the same as "nothing saved"). */
const serverCopy = (body: { portfolio?: (Portfolio & { version: number }) | null }) => {
  const { portfolio } = body ?? {}
  return portfolio === null || Number.isInteger(portfolio?.version) ? portfolio : undefined
}

/** One exchange with the server. True: run again, there is a next step or something changed meanwhile. */
async function step(read: boolean): Promise<boolean> {
  const state = readState()
  const local = readLocal()
  const localText = local && JSON.stringify(local)

  if (!state) {
    // Nothing saved yet: nothing is created, on the server or here.
    if (!local || isEmptyPortfolio(local)) return false
    writeState({ id: newId(), version: 0, synced: null })
    return true
  }

  if (local && localText !== state.synced) {
    // Until the server answers, what it holds is unknown: undoing the change meanwhile must still be written.
    writeState({ ...state, synced: null })
    const answer = await request(state.id, { version: state.version, ...local })
    if (!answer) return false
    // Another tab deleted the portfolio and started a new one meanwhile: this answer is about the old id.
    const currentId = readState()?.id
    if (currentId && currentId !== state.id) return true

    if (answer.status === 409) {
      // Written over an old version: refused. Another tab wrote meanwhile (or an answer got lost). The local copy,
      // shared by all tabs, is read again and written over the version the server has now.
      const server = serverCopy(answer.body)
      if (server === undefined) return false
      writeState({ id: state.id, version: server?.version ?? 0, synced: server ? textOf(server) : null })
      return true
    }
    if (!Number.isInteger(answer.body?.version)) return false
    const current = readLocalText()
    if (isEmptyPortfolio(local) && current === localText) {
      localStorage.removeItem(STATE_KEY) // deleted on the server: the id is of no more use
      return false
    }
    writeState({ id: state.id, version: answer.body.version, synced: localText! })
    return current !== localText
  }

  if (local && !read) return false
  const before = localStorage.getItem(STATE_KEY)
  const answer = await request(state.id)
  if (answer?.status !== 200) return false
  // Another tab may have written meanwhile: then this answer is old.
  if (localStorage.getItem(STATE_KEY) !== before || readLocalText() !== localText) return true

  const server = serverCopy(answer.body)
  if (server === undefined) return false
  if (!server || server.version < state.version) {
    // The server lost it (new or restored database): send it again. Never take "nothing" for the portfolio.
    if (!local || isEmptyPortfolio(local)) return false
    writeState({ id: state.id, version: server?.version ?? 0, synced: null })
    return true
  }
  if (local && server.version === state.version) return false
  const restored = portfolioOf(server)
  if (isEmptyPortfolio(restored)) return false
  SettingsService.replacePortfolio(restored)
  writeState({ id: state.id, version: server.version, synced: JSON.stringify(restored) })
  return false
}

let queue: Promise<void> = Promise.resolve()

/**
 * One at a time, in the order asked. `read`: also read the server's copy when there is nothing to write (on page load).
 * Never rejects.
 */
export function syncPortfolio({ read }: { read: boolean }): Promise<void> {
  queue = queue.then(async () => {
    for (let i = 0; i < MAX_STEPS && await step(read); i++);
  }).catch(() => {}) // storage full or blocked: the local copy stays as it is. No log: it would hold the portfolio
  return queue
}

/** On page load, then after each change of the settings. Returns what stops it. */
export function startPortfolioSync(): () => void {
  syncPortfolio({ read: true })
  return SettingsService.subscribe(fromServer => {
    if (!fromServer) syncPortfolio({ read: false })
  })
}
