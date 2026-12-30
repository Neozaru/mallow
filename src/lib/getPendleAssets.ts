import { isAxiosError } from 'axios';
import { flatten, map } from 'lodash';
import { toAdapterError, type AdapterErrorKind } from '@/adapters/errors'
import { axiosGetCached } from './axiosGetCached'
import { PENDLE_CACHE_TTL_MS } from './server/limits'

type PendleAssetInfo = {
  name: string;
  address: string;
  expiry: Date;
  pt: string;
  yt: string;
  sy: string;
  underlyingAsset: string;
}

type PendleMarketsResponse = {
  markets: PendleAssetInfo[]
}

type PendleAssetRates = {
  underlyingToken: string;
  underlyingTokenToPtRate: number;
  ptToUnderlyingTokenRate: number;
  underlyingTokenToYtRate: number;
  ytToUnderlyingTokenRate: number;
  impliedApy: number;
}

const getPendleAssetsForChain = async ({ marketNames, chainId }) => {
    const { data: activeMarkets } = await axiosGetCached<PendleMarketsResponse>(`https://api-v2.pendle.finance/core/v1/${chainId}/markets/active`, PENDLE_CACHE_TTL_MS)
    const { data: inactiveMarkets } = await axiosGetCached<PendleMarketsResponse>(`https://api-v2.pendle.finance/core/v1/${chainId}/markets/inactive`, PENDLE_CACHE_TTL_MS)

    const activeStablecoinMarkets = activeMarkets.markets.filter(market => marketNames.includes(market.name))
    const inactiveStablecoinMarkets = inactiveMarkets.markets.filter(market => marketNames.includes(market.name))
    if (activeStablecoinMarkets.length === 0 && inactiveStablecoinMarkets.length === 0) {
      return []
    }
    
    const marketRatesPromises = map(activeStablecoinMarkets, 'address').map(marketAddress => {
      return axiosGetCached<PendleAssetRates>(`https://api-v2.pendle.finance/core/v1/sdk/${chainId}/markets/${marketAddress}/swapping-prices`, PENDLE_CACHE_TTL_MS)
    })
    const marketRatesResult = await Promise.all(marketRatesPromises)
    const marketRates = map(marketRatesResult, 'data')
    
    const dataForActive = activeStablecoinMarkets.map((market, i) => ({
      isActive: true,
      info: market,
      rates: marketRates[i],
      chainId
    }))
    const dataForInactive = inactiveStablecoinMarkets.map(market => ({
      isActive: false,
      info: market,
      chainId
    }))
    return [...dataForActive, ...dataForInactive]
}

export type PendleChainFailure = { chainId: number; kind: AdapterErrorKind; message: string }

// Pendle answers 400 "Unsupported chain id. Must be one of …" where it has no markets: not a failed source.
const isUnsupportedChain = (error: unknown) => isAxiosError(error) && error.response?.status === 400
  && String((error.response.data as { message?: unknown })?.message).startsWith('Unsupported chain id')

type Props = {
  symbols: string[];
  chainIds: number[];
}
const getPendleAssets = async ({ symbols, chainIds }: Props) => {
  const marketNames = symbols.flatMap(symbol => [symbol, `a${symbol}`, `${symbol} Rewards`])
  const failures: PendleChainFailure[] = []
  const pendleAssets = await Promise.all(
    chainIds.map(async chainId => {
      try {
        return await getPendleAssetsForChain({ marketNames, chainId })
      } catch (e) {
        if (isUnsupportedChain(e)) return []
        console.warn(`Error while fetching Pendle opportunities for chain ${chainId}`, e)
        const { kind, message } = toAdapterError(e, `pendle chain ${chainId}`)
        failures.push({ chainId, kind, message })
        return []
      }
    })
  )
  return { assets: flatten(pendleAssets), failures }
}

export default getPendleAssets
