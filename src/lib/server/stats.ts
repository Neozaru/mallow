import { readFile, rename, writeFile } from 'node:fs/promises'
import { monthsBefore, utcDay, type CounterName } from '@/lib/counters'
import { STATS_KEEP_MONTHS } from './limits'

/**
 * The usage counters (ADR 0020): one JSON file, `{ "<UTC day>": { "<name>": <count> } }`. The only state the server
 * keeps on disk.
 */
type Stats = Record<string, Record<string, number>>

/** Where they are kept. Undefined: they are off. Both settings are needed, so staging and previews never count. */
export function statsFile(): string | undefined {
  const { STATS_FILE, PRIVACY_CONTACT } = process.env
  return STATS_FILE && PRIVACY_CONTACT?.trim() ? STATS_FILE : undefined
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null && !Array.isArray(value)

const isStats = (value: unknown): value is Stats => isObject(value) && Object.entries(value).every(([day, counts]) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) && isObject(counts) && Object.values(counts).every(n => Number.isSafeInteger(n) && n >= 0))

/** No file yet: no count. Any other problem throws, so that a file that can't be read is never restarted from 0. */
async function readStats(file: string): Promise<Stats> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
  const stats: unknown = JSON.parse(text)
  if (!isStats(stats)) throw new Error('not a counters file')
  return stats
}

/** One write at a time, else two events read the same file and one is lost. */
let queue: Promise<unknown> = Promise.resolve()

export function countEvent(file: string, name: CounterName): Promise<void> {
  const today = utcDay(new Date())
  const write = queue.then(async () => {
    const stats = await readStats(file)
    const oldest = monthsBefore(today, STATS_KEEP_MONTHS)
    Object.keys(stats).filter(day => day < oldest).forEach(day => delete stats[day])
    stats[today] = { ...stats[today], [name]: (stats[today]?.[name] ?? 0) + 1 }
    // Replaced in one step: a crash leaves the old file or the new one, never half of one.
    await writeFile(`${file}.tmp`, JSON.stringify(stats))
    await rename(`${file}.tmp`, file)
  })
  queue = write.catch(() => {})
  return write
}
