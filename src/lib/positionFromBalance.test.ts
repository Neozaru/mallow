import { describe, expect, it } from 'vitest'
import { bsc, mainnet } from 'viem/chains'
import { positionFromBalance } from './positionFromBalance'

const HOLDER = '0x1111111111111111111111111111111111111111'
const TOKEN = '0x2222222222222222222222222222222222222222'

const aave = (symbol: string, chainId: number, poolTokenDecimals: number): YieldOpportunityOnChain => ({
  id: `${symbol}-${chainId}`,
  symbol,
  poolName: `Aave ${symbol}`,
  platform: 'aave',
  type: 'onchain',
  chainId,
  poolTokenAddress: TOKEN,
  poolAddress: TOKEN,
  poolTokenDecimals,
  rateToPrincipal: 1,
  apy: 0.05,
})

describe('positionFromBalance', () => {
  it.each(['USDC', 'USDT'])('reads an 18-decimal %s position on BNB Chain', symbol => {
    const balance = BigInt('1500250000000000000000') // 1500.25
    const position = positionFromBalance(aave(symbol, bsc.id, 18), HOLDER, balance)
    expect(position).toMatchObject({ accountAddress: HOLDER, balance, formattedBalance: '1500.25', balanceUnderlying: 1500.25 })
  })

  it('reads a 6-decimal USDC position on Ethereum', () => {
    const position = positionFromBalance(aave('USDC', mainnet.id, 6), HOLDER, BigInt(1_500_250_000))
    expect(position.balanceUnderlying).toBe(1500.25)
  })

  it('applies rateToPrincipal to shares', () => {
    const vault = { ...aave('USDC', mainnet.id, 6), rateToPrincipal: 1.1 }
    const position = positionFromBalance(vault, HOLDER, BigInt(100_000_000))
    expect(position.formattedBalance).toBe('100')
    expect(position.balanceUnderlying).toBeCloseTo(110, 9)
  })
})
