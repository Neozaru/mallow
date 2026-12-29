import { describe, expect, it } from 'vitest'
import { arbitrum, mainnet, plasma } from 'viem/chains'
import mallowConfig from '@/mallow.config'
import getOpportunityRisk from './getOpportunityRisk'

const risk = (platform: string, symbol: string, chainId: number = mainnet.id, id = 'unlisted') =>
  getOpportunityRisk({ id, platform, symbol, chainId })

describe('getOpportunityRisk', () => {
  it('takes the worst of chain, market and position', () => {
    expect(risk('aave', 'USDC')).toBe(0)
    expect(risk('aave', 'USDC', arbitrum.id)).toBe(1) // chain
    expect(risk('aave', 'USDT0', plasma.id)).toBe(3) // market
    expect(risk('fluid', 'USDC', arbitrum.id)).toBe(3) // position
  })

  it('ignores case and the .e suffix of the symbol', () => {
    expect(risk('aave', 'USDC.e')).toBe(0)
    expect(risk('aave', 'mUSD')).toBe(2)
  })

  it('lets a vault id replace the platform.TOKEN value', () => {
    expect(risk('spark', 'USDC', mainnet.id, 'spark-usdc-1')).toBe(2)
    expect(risk('spark', 'USDC', mainnet.id, 'sparklend-usdc-1')).toBe(1)
    expect(risk('beefy', 'USDC')).toBe(3)
    expect(risk('beefy', 'USDC', mainnet.id, 'morpho-steakhouse-usdc')).toBe(2)
  })

  it('rates Kamino M, Jupiter Lend H and unreviewed Solana tokens H', () => {
    const solana = (platform: string, symbol: string) => getOpportunityRisk({ id: 'unlisted', platform, symbol, chainId: 'solana' })
    expect(solana('kamino', 'USDC')).toBe(2)
    expect(solana('kamino', 'PYUSD')).toBe(3)
    expect(solana('jupiter', 'USDC')).toBe(3)
    expect(solana('aave', 'USDC')).toBe(2) // chain
  })

  it('rates anything unreviewed H, and an unlisted chain at least M', () => {
    expect(risk('aave', 'FOO')).toBe(3)
    expect(risk('newprotocol', 'USDC')).toBe(3)
    expect(risk('aave', 'USDC', 999_999)).toBe(2)
  })
})

describe('risk tables', () => {
  const { tokens, positions, vaults } = mallowConfig.risks

  it('never rates a position below its token', () => {
    for (const [key, value] of Object.entries(positions)) {
      const token = key.slice(key.indexOf('.') + 1)
      expect(value, key).toBeGreaterThanOrEqual(tokens[token] ?? 0)
    }
  })

  it('keeps S for USDC and EURC supplied to Aave', () => {
    const safest = Object.entries({ ...positions, ...vaults }).filter(([, value]) => value === 0).map(([key]) => key)
    expect(safest.sort()).toEqual(['aave.EURC', 'aave.USDC'])
  })
})
