/**
 * The browser side of the usage counters (ADR 0020). It remembers dates and the names already sent, to send each one
 * once: no ID and no address. Nothing is read, kept or sent while the counters are off. Nothing here throws.
 */
import { monthsBefore, utcDay, walletRange, type CounterName } from './counters'

const MEMORY_KEY = 'mallow-counters'
const OPT_OUT_KEY = 'mallow-no-count'
/** CNIL: a tracker lasts at most 13 months, and new visits don't renew it. */
const MEMORY_MONTHS = 13

type Memory = { since: string; day: string; month: string; daySent: string[]; monthSent: string[] }

/** The server marks <html> when the counters are on (src/app/layout.tsx). */
export const isCountingOn = () => document.documentElement.dataset.counters === 'on'

/** Blocked storage: nothing can be counted, so as good as opted out. */
export function isOptedOut(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) !== null
  } catch {
    return true
  }
}

export function setOptedOut(optedOut: boolean) {
  try {
    if (!optedOut) return localStorage.removeItem(OPT_OUT_KEY)
    localStorage.setItem(OPT_OUT_KEY, '1')
    localStorage.removeItem(MEMORY_KEY)
  } catch {
    // Blocked storage: nothing is counted anyway.
  }
}

/** The body is the name alone. No page address (`Referer` would hold `/dashboard/<address>`) and no cookie. */
function send(event: CounterName) {
  fetch('/api/stats', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event }),
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
    keepalive: true,
  }).catch(() => {}) // an event lost is no problem
}

function remembered(today: string): Memory {
  const month = today.slice(0, 7)
  const fresh: Memory = { since: today, day: today, month, daySent: [], monthSent: [] }
  let memory: Memory
  try {
    memory = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? 'null')
  } catch {
    return fresh
  }
  if (!Array.isArray(memory?.daySent) || !Array.isArray(memory.monthSent) || !(memory.since > monthsBefore(today, MEMORY_MONTHS))) {
    return fresh
  }
  if (memory.day !== today) Object.assign(memory, { day: today, daySent: [] })
  if (memory.month !== month) Object.assign(memory, { month, monthSent: [] })
  return memory
}

/** True the first time only. */
function once(sent: string[], key: string) {
  if (sent.includes(key)) return false
  sent.push(key)
  return true
}

/** Saves what `pick` notes before sending what it returns: a storage that refuses to write sends nothing. */
function count(pick: (memory: Memory, today: string) => CounterName[]) {
  try {
    if (!isCountingOn() || isOptedOut()) return
    const today = utcDay(new Date())
    const memory = remembered(today)
    const events = pick(memory, today)
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory))
    events.forEach(send)
  } catch {
    // Counting must never break the app.
  }
}

/** An app page: the first of the day and of the month. */
export function countVisit() {
  count((memory, today) => [
    ...once(memory.daySent, 'visit') ? [memory.since < today ? 'day-returning' : 'day-new'] as const : [],
    ...once(memory.monthSent, 'visit') ? ['month-visit'] as const : [],
  ])
}

/** A Dashboard with `wallets` wallets: the first of the day and of the month. */
export function countWallets(wallets: number) {
  if (wallets < 1) return
  const range = walletRange(wallets)
  count(memory => [
    ...once(memory.daySent, 'wallets') ? [`day-wallets-${range}`] as const : [],
    ...once(memory.monthSent, 'wallets') ? [`month-wallets-${range}`] as const : [],
  ])
}

/** The Stable or Stocks tab of a page: the first time of the day. */
export function countTab(page: 'explore' | 'dashboard', tab: 'stable' | 'stocks') {
  const name = `day-${page}-${tab}` as const
  count(memory => once(memory.daySent, name) ? [name] : [])
}

/** An address opened without being saved: each time. */
export function countAddressCheck() {
  count(() => ['address-check'])
}
