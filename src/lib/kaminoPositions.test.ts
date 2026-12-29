import { describe, expect, it, vi } from 'vitest'
import { kaminoLendAdapter } from '@/adapters/kamino-lend'
import type { BaseAdapterContext } from '@/adapters/types'
import { solanaAddress } from './solana'

// Samples of the two Kamino answers, trimmed, with placeholder wallets (ADR 0016).
const WALLET = solanaAddress('11111111111111111111111111111112')
const OTHER = solanaAddress('11111111111111111111111111111113')
const USDC = { reserve: 'D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }
const USDT = { reserve: 'H3t6qZ1JkguCNTi9uzVKqQ7dvt2cum4XiXWom6Gn5e5S', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' }
const UNLISTED = 'd4A2prbA2whesmvHaL88BH6Ewn5N4bTSU2Ze8P6Bc4Q'

const obligation = (...deposits: [string, string][]) =>
  ({ state: { deposits: deposits.map(([depositReserve, depositedAmount]) => ({ depositReserve, depositedAmount })) } })

function context(obligations: Record<string, unknown>, stats: Record<string, unknown>) {
  const fetchJson = vi.fn(async (url: string) => {
    const wallet = url.match(/users\/(\w+)\/obligations/)?.[1]
    if (wallet) return obligations[wallet] ?? []
    return stats[url.match(/reserves\/(\w+)\/stats/)![1]]
  })
  return { fetchJson } as unknown as BaseAdapterContext & { fetchJson: typeof fetchJson }
}

const stats = {
  [USDC.reserve]: { token: USDC.mint, tokensPerCToken: '1.2171326201618316243' },
  [USDT.reserve]: { token: USDT.mint, tokensPerCToken: '1.1955794768355149053' },
}

describe('Kamino positions', () => {
  it('turns receipt units into tokens, summed over the obligations of a wallet', async () => {
    const ctx = context({
      [WALLET]: [
        obligation([USDC.reserve, '1000000'], [UNLISTED, '5000'], ['11111111111111111111111111111111', '0']),
        obligation([USDC.reserve, '391945'], [USDT.reserve, '52151511838']),
      ],
    }, stats)
    expect(await kaminoLendAdapter.fetchSolanaPositions!(ctx, [WALLET, OTHER])).toEqual([
      { accountAddress: WALLET, poolAddress: USDC.reserve, balance: BigInt(1694181) },
      { accountAddress: WALLET, poolAddress: USDT.reserve, balance: BigInt(62351277239) },
    ])
    // One rate per reserve held, none for the others.
    expect(ctx.fetchJson).toHaveBeenCalledTimes(4)
  })

  it('reads no rate for a wallet without a deposit', async () => {
    const ctx = context({}, stats)
    expect(await kaminoLendAdapter.fetchSolanaPositions!(ctx, [WALLET])).toEqual([])
    expect(ctx.fetchJson).toHaveBeenCalledTimes(1)
  })

  it('throws when an answer changed shape', async () => {
    const changed = context({ [WALLET]: [{ state: {} }] }, stats)
    await expect(kaminoLendAdapter.fetchSolanaPositions!(changed, [WALLET])).rejects.toMatchObject({ kind: 'schema_changed' })
    const wrongRate = context({ [WALLET]: [obligation([USDC.reserve, '1'])] }, { [USDC.reserve]: { token: USDC.mint } })
    await expect(kaminoLendAdapter.fetchSolanaPositions!(wrongRate, [WALLET])).rejects.toMatchObject({ kind: 'schema_changed' })
  })
})
