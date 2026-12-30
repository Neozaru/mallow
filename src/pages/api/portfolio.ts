import { createHash } from 'node:crypto'
import { isEqual } from 'lodash'
import type { NextApiRequest, NextApiResponse } from 'next'
import { isEmptyPortfolio, PORTFOLIO_ID_HEADER, portfolioOf, type Portfolio } from '@/lib/portfolio'
import { DatabaseUnavailable } from '@/lib/server/db'
import { featureOff } from '@/lib/server/features'
import { PORTFOLIO_MAX_MANUAL_POSITIONS, PORTFOLIO_MAX_STRING_LENGTH, PORTFOLIO_MAX_WALLETS } from '@/lib/server/limits'
import { readPortfolio, writePortfolio } from '@/lib/server/portfolioStore'
import { rateLimited } from '@/lib/server/rateLimit'
import { BadRequestError, parseArray } from '@/lib/server/validate'

export const config = { api: { bodyParser: { sizeLimit: '128kb' } } }

/** Only the hash is kept: what is in the database does not open a portfolio. */
function parseIdHash(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{32,128}$/.test(value)) {
    throw new BadRequestError('Invalid portfolio id')
  }
  return createHash('sha256').update(value).digest('hex')
}

const hasLongText = (value: unknown): boolean => typeof value === 'string'
  ? value.length > PORTFOLIO_MAX_STRING_LENGTH
  : typeof value === 'object' && value !== null && Object.values(value).some(hasLongText)

/** The body of a PUT: `{ version, onChainAccounts, manualPositions }`, and nothing else. */
function parseWrite(body: unknown): { version: number; portfolio: Portfolio } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestError('Invalid portfolio')
  }
  if ('apiKeys' in body) throw new BadRequestError('API keys are never saved on the server')
  const { version, ...rest } = body as Record<string, unknown>
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version >= 2 ** 31 - 1) {
    throw new BadRequestError('Invalid version')
  }
  parseArray(rest.onChainAccounts, 'onChainAccounts', PORTFOLIO_MAX_WALLETS)
  parseArray(rest.manualPositions, 'manualPositions', PORTFOLIO_MAX_MANUAL_POSITIONS)
  const portfolio = portfolioOf(rest)
  // Anything the format doesn't have (another field, a wrong type, `apiKeys` anywhere) makes them differ.
  if (!isEqual(rest, portfolio) || hasLongText(portfolio)) throw new BadRequestError('Invalid portfolio')
  return { version, portfolio }
}

/**
 * The saved portfolio of the secret id in the `x-mallow-portfolio-id` header (ADR 0024): wallets and manual positions,
 * in PostgreSQL.
 * - GET → `{ portfolio }`, null when there is none.
 * - PUT `{ version, onChainAccounts, manualPositions }` → `{ version }`, or 409 with `{ portfolio }` when `version` is
 *   not the saved one. An empty portfolio deletes it.
 * 503 without a database. Nothing of a request is logged.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (featureOff(res, 'remoteSettings')) return
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PUT')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    const idHash = parseIdHash(req.headers[PORTFOLIO_ID_HEADER])
    if (req.method === 'GET') {
      if (await rateLimited(req, res, 'portfolio')) return
      return res.status(200).json({ portfolio: await readPortfolio(idHash) })
    }
    const { version, portfolio } = parseWrite(req.body)
    if (await rateLimited(req, res, 'portfolio')) return
    // A stricter budget for what may add a row.
    if (version === 0 && !isEmptyPortfolio(portfolio) && await rateLimited(req, res, 'portfolio-new')) return
    const saved = await writePortfolio(idHash, version, portfolio)
    if (saved === undefined) return res.status(409).json({ portfolio: await readPortfolio(idHash) })
    return res.status(200).json({ version: saved })
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    if (error instanceof DatabaseUnavailable) {
      return res.status(503).json({ error: 'Not available' })
    }
    console.error('portfolio error', (error as { code?: string }).code ?? (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
