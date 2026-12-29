import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextApiRequest, NextApiResponse } from 'next'
import handler from '@/pages/api/solana/balances'
import { solanaAddress } from '@/lib/solana'
import { RATE_LIMITS } from './limits'
import { resetRateLimits } from './rateLimit'
import { clearSolanaBalancesCache } from './solanaBalancesCache'

const WALLET = solanaAddress('11111111111111111111111111111112')
const USDC = solanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
const PYUSD = solanaAddress('2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo')
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

const tokenAccount = (mint: string, amount: string) => ({
  account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals: 6, uiAmountString: String(Number(amount) / 1e6) } } } } },
})

/** Answers getTokenAccountsByOwner: two USDC accounts in the first program, PYUSD in Token-2022. */
const rpc = vi.fn(async (_url: string, init: { body: string }) => {
  const { params: [, { programId }] } = JSON.parse(init.body)
  const value = programId === TOKEN_2022
    ? [tokenAccount(PYUSD, '5000000')]
    : [tokenAccount(USDC, '1000000'), tokenAccount(USDC, '2500000'), tokenAccount('So11111111111111111111111111111111111111112', '9')]
  return new Response(JSON.stringify({ result: { value } }))
})

async function call(body: unknown, query: Record<string, string> = {}) {
  const res = { statusCode: 0, body: undefined as unknown, setHeader: vi.fn() } as Record<string, unknown>
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (json: unknown) => { res.body = json; return res }
  const req = { method: 'POST', body, query, headers: {}, socket: { remoteAddress: '1.2.3.4' } }
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return res as { statusCode: number; body: { balances: unknown[]; error?: string } }
}

describe('POST /api/solana/balances', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', rpc)
    rpc.mockClear()
    clearSolanaBalancesCache()
    resetRateLimits()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('sums the token accounts of a mint, over both token programs, and caches them', async () => {
    const answer = await call({ accounts: [WALLET], tokens: [USDC, PYUSD] })
    expect(answer.statusCode).toBe(200)
    expect(answer.body.balances).toEqual([
      { accountAddress: WALLET, tokenAddress: USDC, status: 'success', balance: '3500000', decimals: 6, uiAmount: 3.5 },
      { accountAddress: WALLET, tokenAddress: PYUSD, status: 'success', balance: '5000000', decimals: 6, uiAmount: 5 },
    ])
    await call({ accounts: [WALLET], tokens: [PYUSD, USDC] })
    expect(rpc).toHaveBeenCalledTimes(2)
    await call({ accounts: [WALLET], tokens: [USDC, PYUSD] }, { force: '1' })
    expect(rpc).toHaveBeenCalledTimes(4)
  })

  it('marks the entries of a wallet it could not read as failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.mockImplementation(async () => new Response('{"error":{"code":429}}', { status: 429 }))
    const answer = await call({ accounts: [WALLET], tokens: [USDC] })
    expect(answer.body.balances).toEqual([
      { accountAddress: WALLET, tokenAddress: USDC, status: 'failure', balance: '0', decimals: 0, uiAmount: 0 },
    ])
  })

  it('refuses EVM addresses and too many accounts, and limits each visitor', async () => {
    expect((await call({ accounts: ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'], tokens: [USDC] })).statusCode).toBe(400)
    expect((await call({ accounts: [WALLET], tokens: ['nope'] })).statusCode).toBe(400)
    expect((await call({ accounts: Array(21).fill(WALLET), tokens: [USDC] })).statusCode).toBe(400)
    const accounts = Array(20).fill(WALLET)
    for (let used = 0; used < RATE_LIMITS['solana-balances']; used += 20) {
      expect((await call({ accounts, tokens: [] })).statusCode).toBe(200)
    }
    expect((await call({ accounts, tokens: [] })).statusCode).toBe(429)
  })
})
