import { capitalize, find } from 'lodash'
import type { Address } from 'viem'
import { arbitrum, avalanche, base, berachain, bsc, celo, fraxtal, linea, mainnet, metis, optimism, polygon, scroll, sei, sonic, zksync } from 'viem/chains'
import stablecoins from '@/constants/stablecoins'
import { baseToShares } from '@/lib/lpUtils'
import { assertShape } from '../errors'
import type { Opportunity, ProtocolAdapter } from '../types'

const API = 'https://api.beefy.finance'

// Beefy chain names → chain ids. Note: Beefy calls Avalanche "avax", so Avalanche vaults
// are currently not matched (known issue, see ADR 0001 future work).
const beefyNameToChainId: Record<string, number> = {
  ethereum: mainnet.id,
  arbitrum: arbitrum.id,
  optimism: optimism.id,
  base: base.id,
  zksync: zksync.id,
  scroll: scroll.id,
  polygon: polygon.id,
  sonic: sonic.id,
  linea: linea.id,
  avalanche: avalanche.id,
  bsc: bsc.id,
  berachain: berachain.id,
  celo: celo.id,
  fraxtal: fraxtal.id,
  metis: metis.id,
  sei: sei.id,
}

type BeefyVault = {
  id: string;
  chain: string;
  token: string;
  assets: string[];
  status: string;
  earnContractAddress: Address;
  pricePerFullShare: string;
  tokenDecimals: number;
}

type BeefyBoost = {
  id: string;
  chain: string;
  poolId: string;
  earnContractAddress: Address;
}

const vaultName = (id: string) => id.split('-').map(capitalize).join(' ')

export const beefyAdapter: ProtocolAdapter = {
  id: 'beefy',
  protocol: 'beefy',
  sources: [`${API}/vaults`, `${API}/boosts`, `${API}/apy`],
  expect: { poolTokenDecimalsMatchesOnChain: false }, // see poolTokenDecimals below
  async fetchOpportunities(ctx) {
    const [vaults, boosts, apys] = await Promise.all([
      ctx.fetchJson<BeefyVault[]>(`${API}/vaults`),
      ctx.fetchJson<BeefyBoost[]>(`${API}/boosts`),
      ctx.fetchJson<Record<string, number>>(`${API}/apy`),
    ])
    assertShape(Array.isArray(vaults), 'vaults is not an array', `${API}/vaults`)
    assertShape(Array.isArray(boosts), 'boosts is not an array', `${API}/boosts`)
    assertShape(apys && typeof apys === 'object', 'apy is not an object', `${API}/apy`)

    const chainIdOf = (beefyChain: string) => {
      const chainId = beefyNameToChainId[beefyChain]
      return chainId && ctx.chainIds.includes(chainId) ? chainId : undefined
    }
    const isIncluded = (vault: BeefyVault) => vault.status === 'active' &&
      !!chainIdOf(vault.chain) &&
      vault.assets?.length === 1 && // Single-asset only
      stablecoins.includes(vault.token)

    const includedVaults = vaults.filter(isIncluded)
    assertShape(includedVaults.every(v => v.earnContractAddress && v.pricePerFullShare && Number.isFinite(v.tokenDecimals)),
      'vault missing earnContractAddress / pricePerFullShare / tokenDecimals', `${API}/vaults`)

    const toOpportunity = (vault: BeefyVault, overrides: Partial<Opportunity> = {}): Opportunity => {
      const ppfs = BigInt(vault.pricePerFullShare)
      return {
        id: vault.id,
        symbol: vault.token,
        poolTokenAddress: vault.earnContractAddress,
        poolAddress: vault.earnContractAddress,
        // Beefy mints shares in the want token's base units (decimals() says 18 but is not used for
        // amounts): raw shares × ppfs / 1e18 = want base units. So shares are formatted with want decimals.
        poolTokenDecimals: vault.tokenDecimals,
        apy: apys[vault.id] ?? 0,
        platform: 'beefy',
        poolName: vaultName(vault.id),
        chainId: chainIdOf(vault.chain)!,
        type: 'onchain',
        rateToPrincipal: Number(vault.pricePerFullShare) / 1e18,
        convertPrincipalToLP: principal => baseToShares(principal, ppfs),
        metadata: { link: `https://app.beefy.com/vault/${vault.id}` },
        ...overrides,
      }
    }

    const vaultOpportunities = includedVaults.map(v => toOpportunity(v))
    const boostOpportunities = boosts.map(boost => {
      const vault = find(vaults, { id: boost.poolId })
      if (!vault || !isIncluded(vault)) return undefined
      // A boost holds the vault's shares: same decimals and rate as the vault.
      return toOpportunity(vault, {
        id: boost.id,
        poolTokenAddress: boost.earnContractAddress,
        poolAddress: boost.earnContractAddress,
        poolName: 'Boost ' + vaultName(vault.id),
        chainId: chainIdOf(boost.chain),
        convertPrincipalToLP: undefined,
        metadata: { link: `https://app.beefy.com/vault/${boost.poolId}` },
      })
    })

    return {
      opportunities: [...vaultOpportunities, ...boostOpportunities].filter((o): o is Opportunity => !!o),
      partialFailures: [],
    }
  },
}
