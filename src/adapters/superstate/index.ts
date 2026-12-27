import { erc20Abi, type Address } from 'viem'
import { mainnet } from 'viem/chains'
import { assertShape } from '../errors'
import type { AdapterContext, ProtocolAdapter } from '../types'

// Addresses and sources: docs/protocols/superstate.md

const API = 'https://api.superstate.com/v3'

/** Superstate's id of the USTB fund. */
const FUND_ID = 1
/** USTB token (share of the Invesco Short Duration US Government Securities Fund) on Ethereum. */
const USTB: Address = '0x43415eB6ff9DB7E26A15b704e7A3eDCe97d31C4e'

const INSTRUMENT_URL = `${API}/instruments/USTB`
const NAV_URL = `${API}/funds/${FUND_ID}/nav-history`

/** Window of the NAV growth the APY is computed from. */
const APY_WINDOW_DAYS = 30
/** Days of NAV history asked for (one row per calendar day): the window plus room for days without a NAV. */
const HISTORY_DAYS = APY_WINDOW_DAYS + 20
/** A NAV is released every market day: older than this, the source has stopped. */
const MAX_NAV_AGE_DAYS = 10
const DAY_MS = 86_400_000

type Instrument = {
  id: number;
  deployments: { chain_id?: number; address: string }[];
}

type NavHistory = {
  /** One row per calendar day. A day without its own NAV repeats the last one, under the same `source_nav_date`. */
  items: { source_nav_date: string; nav_price: string; base_currency: string }[];
}

/** Fails if Superstate no longer lists this token as USTB on Ethereum. */
async function checkToken(ctx: AdapterContext): Promise<void> {
  const instrument = await ctx.fetchJson<Instrument>(INSTRUMENT_URL)
  assertShape(instrument?.id === FUND_ID, `USTB is no longer fund ${FUND_ID}`, INSTRUMENT_URL)
  assertShape(Array.isArray(instrument.deployments), 'deployments missing', INSTRUMENT_URL)
  assertShape(
    instrument.deployments.some(d => d.chain_id === mainnet.id && d.address.toLowerCase() === USTB.toLowerCase()),
    `USTB on Ethereum is no longer ${USTB}`,
    INSTRUMENT_URL
  )
}

/** NAV per share (USD) of the recent valuation days, oldest first. */
async function fetchNavs(ctx: AdapterContext): Promise<{ time: number; value: number }[]> {
  const startDay = new Date(Date.now() - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10)
  const url = `${NAV_URL}?nav_date_after=${startDay}&limit=100`
  const history = await ctx.fetchJson<NavHistory>(url)
  assertShape(Array.isArray(history?.items) && history.items.length > 0, 'no net asset value', url)
  const byDay = new Map(history.items.map(({ source_nav_date: day, nav_price, base_currency }) => {
    const time = Date.parse(day)
    const value = Number(nav_price)
    assertShape(Number.isFinite(time) && value > 0 && base_currency === 'USD', `unusable net asset value of ${day}`, url)
    return [time, value]
  }))
  return [...byDay].map(([time, value]) => ({ time, value })).sort((a, b) => a.time - b.time)
}

/**
 * Invesco USTB (US T-Bills fund tokenised by Superstate) on Ethereum, from Superstate's public API.
 * The share accumulates: its NAV in USD grows, net of fees. Only allowlisted wallets of accredited
 * investors and qualified purchasers can hold it.
 */
export const superstateAdapter: ProtocolAdapter = {
  id: 'superstate',
  protocol: 'superstate',
  sources: [INSTRUMENT_URL, NAV_URL, `${mainnet.id}:${USTB}`],
  async fetchOpportunities(ctx) {
    if (!ctx.chainIds.includes(mainnet.id)) {
      return { opportunities: [], partialFailures: [] }
    }
    const [, navs, decimals] = await Promise.all([
      checkToken(ctx),
      fetchNavs(ctx),
      ctx.getClient(mainnet.id).readContract({ address: USTB, abi: erc20Abi, functionName: 'decimals' }),
    ])

    const latest = navs[navs.length - 1]
    assertShape(Date.now() - latest.time <= MAX_NAV_AGE_DAYS * DAY_MS, `latest net asset value is from ${new Date(latest.time).toISOString()}`, NAV_URL)
    const start = [...navs].reverse().find(nav => nav.time <= latest.time - APY_WINDOW_DAYS * DAY_MS)
    assertShape(start, `no net asset value ${APY_WINDOW_DAYS} days before the latest`, NAV_URL)
    // Compounded from the NAV growth over the window.
    const apy = Math.pow(latest.value / start.value, 365 * DAY_MS / (latest.time - start.time)) - 1

    return {
      opportunities: [{
        id: `superstate-ustb-${mainnet.id}`,
        symbol: 'USTB',
        platform: 'superstate',
        poolName: 'Invesco US T-Bills fund, accredited only (30d APY)',
        chainId: mainnet.id,
        type: 'onchain',
        apy,
        rateToPrincipal: latest.value, // USD per 1 USTB
        poolTokenDecimals: decimals,
        poolTokenAddress: USTB,
        poolAddress: USTB,
        metadata: { link: 'https://superstate.com/assets/ustb' },
      }],
      partialFailures: [],
    }
  },
}
