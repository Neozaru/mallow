import { existsSync, readFileSync } from 'node:fs'
import { FAILING_CATEGORIES, REPORT_PATH, type AdapterReportRow } from './report'

const ICONS: Record<string, string> = {
  pass: '✔',
  inconclusive: '?',
  endpoint_gone: '✖',
  schema_changed: '✖',
  wrong_data: '✖',
}

/** Vitest reporter: prints one line per adapter from adapter-report.json once the run is over. */
export default class AdapterReporter {
  onFinished() {
    if (!existsSync(REPORT_PATH)) return
    const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as { rows: AdapterReportRow[] }
    const lines = ['', 'Adapter contract report', '']
    for (const row of report.rows) {
      lines.push(`${ICONS[row.category] ?? '-'} ${row.id.padEnd(15)} ${row.category.padEnd(15)} ${String(row.opportunities).padStart(4)} opps  ${(row.durationMs / 1000).toFixed(1)}s`)
      for (const f of row.failures.slice(0, 5)) lines.push(`    ✖ ${f}`)
      if (row.failures.length > 5) lines.push(`    … ${row.failures.length - 5} more failures`)
      for (const w of row.warnings.slice(0, 3)) lines.push(`    ! ${w}`)
      if (row.warnings.length > 3) lines.push(`    … ${row.warnings.length - 3} more warnings`)
    }
    const failing = report.rows.filter(r => FAILING_CATEGORIES.includes(r.category))
    const counts = report.rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.category]: (acc[r.category] ?? 0) + 1 }), {})
    lines.push('', `Summary: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}${failing.length ? `  →  broken: ${failing.map(r => r.id).join(', ')}` : ''}`)
    const untested = report.rows.filter(r => r.category === 'inconclusive')
    if (untested.length) lines.push(`NOT TESTED (source or RPC unreachable): ${untested.map(r => r.id).join(', ')}`)
    lines.push(`Full report: ${REPORT_PATH}`, '')
    console.log(lines.join('\n'))
  }
}
