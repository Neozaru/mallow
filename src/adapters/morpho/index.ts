import { every } from 'lodash'
import type { Address } from 'viem'
import { arbitrum, base, mainnet, optimism, polygon, unichain } from 'viem/chains'
import stablecoins from '@/constants/stablecoins'
import { GET_VAULTS } from '@/lib/graphqlMorpho/GET_VAULTS'
import getMorphoVaultLink from '@/utils/getMorphoVaultLink'
import { assertShape } from '../errors'
import { fetchGraphql } from '../fetchJson'
import type { Opportunity, ProtocolAdapter } from '../types'

const API = 'https://blue-api.morpho.org/graphql'

type MorphoVault = {
  name: string;
  address: Address;
  chain: { id: number; network: string };
  asset: { symbol: string };
  state: {
    avgNetApyExcludingRewards: number;
    sharePriceNumber: number;
    allocation: { market: { collateralAsset: { symbol: string } | null } }[];
  };
}

// Subjective whitelist of collateral.
const collateralWhitelist = ['UNI', 'USDC', 'EURC', 'JPYC', 'wstETH', 'cbETH', 'cbBTC', 'WBTC', 'rETH', 'WETH']

const chainsWhitelist = [mainnet.id, optimism.id, arbitrum.id, base.id, polygon.id, unichain.id]

const isVaultCollateralInWhitelist = (vault: MorphoVault) => every(
  vault.state.allocation,
  alloc => !alloc.market.collateralAsset || collateralWhitelist.includes(alloc.market.collateralAsset.symbol)
)

export const morphoAdapter: ProtocolAdapter = {
  id: 'morpho',
  protocol: 'morpho',
  sources: [`${API} (GetVaults)`],
  async fetchOpportunities(ctx) {
    const data = await fetchGraphql<{ vaults: { items: MorphoVault[] } }>(ctx.fetchJson, API, GET_VAULTS, {
      where: {
        chainId_in: chainsWhitelist.filter(id => ctx.chainIds.includes(id)),
        assetSymbol_in: stablecoins,
        listed: true,
      },
    })
    assertShape(Array.isArray(data?.vaults?.items), 'vaults.items missing', API)

    const opportunities: Opportunity[] = data.vaults.items
      .filter(isVaultCollateralInWhitelist)
      .map(vault => {
        const sharePrice = Number(vault.state.sharePriceNumber)
        return {
          // Vault.id was removed from the Morpho API: id is now built from chain + address (approved by neozaru on #5).
          id: `${vault.chain.id}-${vault.address.toLowerCase()}`,
          symbol: vault.asset.symbol,
          platform: 'morpho',
          poolName: vault.name,
          poolTokenAddress: vault.address,
          poolAddress: vault.address,
          poolTokenDecimals: 18, // MetaMorpho shares always have 18 decimals (checked live)
          chainId: vault.chain.id,
          apy: vault.state.avgNetApyExcludingRewards,
          rateToPrincipal: sharePrice, // underlying per whole share
          // Swap helper, unchanged (assumes a 6-decimal asset, like the swap feature).
          lpSharePrice: BigInt(Math.round(sharePrice * 1_000_000)),
          type: 'onchain',
          metadata: { link: getMorphoVaultLink(vault) },
        }
      })
    return { opportunities, partialFailures: [] }
  },
}
