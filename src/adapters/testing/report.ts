import type { AdapterErrorKind } from '../errors'

export type AdapterCategory = 'pass' | 'endpoint_gone' | 'schema_changed' | 'wrong_data' | 'inconclusive'

export type AdapterReportRow = {
  id: string;
  /** What to fix, when it isn't src/adapters/<id>/index.ts. */
  files?: string;
  category: AdapterCategory;
  opportunities: number;
  durationMs: number;
  sources: string[];
  failures: string[];
  warnings: string[];
}

export const REPORT_PATH = 'adapter-report.json'

/** Categories that fail the run. inconclusive (timeouts, rate limits) does not. */
export const FAILING_CATEGORIES: AdapterCategory[] = ['endpoint_gone', 'schema_changed', 'wrong_data']

export function categoryFromErrorKind(kind: AdapterErrorKind): AdapterCategory {
  switch (kind) {
    case 'endpoint_gone': return 'endpoint_gone'
    case 'schema_changed': return 'schema_changed'
    case 'transient': return 'inconclusive'
    default: return 'wrong_data'
  }
}
