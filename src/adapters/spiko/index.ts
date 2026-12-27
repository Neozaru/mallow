import type { Address } from 'viem'
import { arbitrum, mainnet } from 'viem/chains'
import { assertShape } from '../errors'
import { perChain } from '../run'
import type { AdapterContext, Opportunity, ProtocolAdapter } from '../types'

// Addresses and sources: docs/protocols/spiko.md

const API = 'https://public-api.spiko.io/v0'

/** USTBL token (share of the Spiko US T-Bills money market fund). `network` is Spiko's name of the chain. */
const TOKENS: { chainId: number; network: string; address: Address }[] = [
  { chainId: mainnet.id, network: 'Ethereum', address: '0xe4880249745eAc5F1eD9d8F7DF844792D560e750' },
  { chainId: arbitrum.id, network: 'Arbitrum', address: '0x021289588cd81dC1AC87ea91e91607eEF68303F5' },
]

/** Window of the NAV growth the APY is computed from. */
const APY_WINDOW_DAYS = 30
/** Days of NAV history asked for: the window plus room for weekends, holidays and a late publication. */
const HISTORY_DAYS = APY_WINDOW_DAYS + 20
/** A NAV is published every business day: older than this, the source has stopped. */
const MAX_NAV_AGE_DAYS = 10
const DAY_MS = 86_400_000

type ShareClass = {
  currency: string;
  shareDecimals: number;
  tokens: { network: string; address: string }[];
}

type Nav = { day: string; amount: { value: string; currency: string } }

async function fetchShareClass(ctx: AdapterContext): Promise<ShareClass> {
  const url = `${API}/share-classes/USTBL`
  const shareClass = await ctx.fetchJson<ShareClass>(url)
  assertShape(shareClass?.currency === 'USD', `currency is ${shareClass?.currency}, not USD`, url)
  assertShape(Number.isInteger(shareClass.shareDecimals), 'shareDecimals missing', url)
  assertShape(Array.isArray(shareClass.tokens), 'tokens missing', url)
  return shareClass
}

/** NAV per share (USD) of the recent valuation days, oldest first. */
async function fetchNavs(ctx: AdapterContext): Promise<{ time: number; value: number }[]> {
  const startDay = new Date(Date.now() - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10)
  const url = `${API}/net-asset-values/USTBL?startDay=${startDay}`
  const navs = await ctx.fetchJson<Nav[]>(url)
  assertShape(Array.isArray(navs) && navs.length > 0, 'no net asset value', url)
  return navs.map(({ day, amount }) => {
    const time = Date.parse(day)
    const value = Number(amount?.value)
    assertShape(Number.isFinite(time) && value > 0 && amount?.currency === 'USD', `unusable net asset value of ${day}`, url)
    return { time, value }
  }).sort((a, b) => a.time - b.time)
}

/**
 * Spiko US T-Bills money market fund (USTBL) on Ethereum and Arbitrum, from Spiko's public API.
 * The share accumulates: its NAV in USD grows, net of fees. Only allowlisted (KYC) wallets can hold it.
 */
export const spikoAdapter: ProtocolAdapter = {
  id: 'spiko',
  protocol: 'spiko',
  sources: [`${API}/share-classes/USTBL`, `${API}/net-asset-values/USTBL`],
  async fetchOpportunities(ctx) {
    const tokens = TOKENS.filter(t => ctx.chainIds.includes(t.chainId))
    if (tokens.length === 0) {
      return { opportunities: [], partialFailures: [] }
    }
    const [shareClass, navs] = await Promise.all([fetchShareClass(ctx), fetchNavs(ctx)])

    const latest = navs[navs.length - 1]
    assertShape(Date.now() - latest.time <= MAX_NAV_AGE_DAYS * DAY_MS, `latest net asset value is from ${new Date(latest.time).toISOString()}`, API)
    const start = [...navs].reverse().find(nav => nav.time <= latest.time - APY_WINDOW_DAYS * DAY_MS)
    assertShape(start, `no net asset value ${APY_WINDOW_DAYS} days before the latest`, API)
    // Compounded from the NAV growth over the window.
    const apy = Math.pow(latest.value / start.value, 365 * DAY_MS / (latest.time - start.time)) - 1

    // A token that moved on one chain only drops that chain.
    const { items: opportunities, partialFailures } = await perChain<Opportunity>(tokens.map(t => t.chainId), async chainId => {
      const { network, address } = tokens.find(t => t.chainId === chainId)!
      assertShape(
        shareClass.tokens.some(t => t.network === network && t.address.toLowerCase() === address.toLowerCase()),
        `USTBL on ${network} is no longer ${address}`,
        API
      )
      return [{
        id: `spiko-ustbl-${chainId}`,
        symbol: 'USTBL',
        platform: 'spiko',
        poolName: 'US T-Bills fund, KYC (30d APY)',
        chainId,
        type: 'onchain',
        apy,
        rateToPrincipal: latest.value, // USD per 1 USTBL
        poolTokenDecimals: shareClass.shareDecimals,
        poolTokenAddress: address,
        poolAddress: address,
        metadata: { link: 'https://www.spiko.io/spiko-treasury-bills' },
      }]
    })
    return { opportunities, partialFailures }
  },
}
