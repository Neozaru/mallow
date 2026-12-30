import { isEmptyPortfolio, type Portfolio, type PortfolioResponse } from '@/lib/portfolio'
import { queryDatabase } from './db'

/**
 * Saved portfolios (ADR 0024), one row per secret id, found by the id's hash. A write says which version it replaces:
 * one made from an older version is refused. Every function throws `DatabaseUnavailable` without a database.
 */

export async function readPortfolio(idHash: string): Promise<PortfolioResponse['portfolio']> {
  const [row] = await queryDatabase<{ version: number; data: Portfolio }>(
    'SELECT version, data FROM portfolios WHERE id_hash = $1', [idHash])
  return row ? { ...row.data, version: row.version } : null
}

/**
 * Replaces version `version` (0: nothing saved yet); an empty portfolio deletes it. Returns the new version (0 once
 * deleted), or undefined, having written nothing, when `version` isn't the saved one.
 */
export async function writePortfolio(idHash: string, version: number, portfolio: Portfolio): Promise<number | undefined> {
  if (isEmptyPortfolio(portfolio)) {
    const deleted = await queryDatabase('DELETE FROM portfolios WHERE id_hash = $1 AND version = $2 RETURNING id_hash', [idHash, version])
    // Nothing to delete is fine; another version is not.
    return deleted.length > 0 || !await readPortfolio(idHash) ? 0 : undefined
  }
  const data = JSON.stringify(portfolio)
  const [row] = version === 0
    ? await queryDatabase<{ version: number }>(
      'INSERT INTO portfolios (id_hash, version, data) VALUES ($1, 1, $2) ON CONFLICT (id_hash) DO NOTHING RETURNING version',
      [idHash, data])
    : await queryDatabase<{ version: number }>(
      'UPDATE portfolios SET version = version + 1, data = $2, updated_at = now() WHERE id_hash = $1 AND version = $3 RETURNING version',
      [idHash, data, version])
  return row?.version
}
