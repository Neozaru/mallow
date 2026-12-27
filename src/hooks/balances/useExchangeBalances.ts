import { getBinanceBalance } from '@/lib/getBinanceBalance'
import { getBitstampBalance } from '@/lib/getBitstampBalance'
import { getCoinbaseBalance } from '@/lib/getCoinbaseBalance'
import { getKrakenBalances } from '@/lib/getKrakenBalances'
import { getOkxBalances } from '@/lib/getOkxBalances'
import SettingsService from '@/lib/settingsService'
import useStable from '@/utils/useStable'
import { useQueries } from '@tanstack/react-query'
import { flatMap, identity, some } from 'lodash'
import { useMemo } from 'react'

type GetBalances = (onFailure: () => void) => Promise<YieldPositionExchange[]>

/** The getters don't throw: they keep what they could read and call `onFailure`. */
const withFailureFlag = (getBalances: GetBalances) => async () => {
  let failed = false
  const balances = await getBalances(() => { failed = true })
  return { balances, failed }
}

// Same order as the queries below.
const exchangeNames = ['Coinbase', 'Binance', 'Kraken', 'Bitstamp', 'OKX']

const useExchangeBalances = (enabled: boolean): LoadableData<YieldPositionExchange[]> => {
  const results = useQueries({
    queries: [
      {
        queryKey: ['coinbase'],
        queryFn: withFailureFlag(getCoinbaseBalance),
        staleTime: Infinity,
        enabled: enabled && !!SettingsService.getSettings().apiKeys.coinbaseKeyName && !!SettingsService.getSettings().apiKeys.coinbaseApiSecret
      },
      {
        queryKey: ['binance'],
        queryFn: withFailureFlag(getBinanceBalance),
        staleTime: Infinity,
        enabled: enabled && !!SettingsService.getSettings().apiKeys.binanceApiKey && !!SettingsService.getSettings().apiKeys.binanceApiSecret
      },
      {
        queryKey: ['kraken'],
        queryFn: withFailureFlag(getKrakenBalances),
        staleTime: Infinity,
        enabled: enabled && !!SettingsService.getSettings().apiKeys.krakenApiKey && !!SettingsService.getSettings().apiKeys.krakenApiSecret
      },
      {
        queryKey: ['bitstamp'],
        queryFn: withFailureFlag(getBitstampBalance),
        staleTime: Infinity,
        enabled: enabled && !!SettingsService.getSettings().apiKeys.bitstampApiKey && !!SettingsService.getSettings().apiKeys.bitstampApiSecret
      },
      {
        queryKey: ['okx'],
        queryFn: withFailureFlag(getOkxBalances),
        staleTime: Infinity,
        enabled: enabled && !!SettingsService.getSettings().apiKeys.okxApiKey && !!SettingsService.getSettings().apiKeys.okxApiSecret && !!SettingsService.getSettings().apiKeys.okxApiPassphrase
      }
    ]
  })
  const resultsStable = useStable(results)

  const isLoading = useMemo(() => {
    return !resultsStable || some(resultsStable, 'isLoading')
  }, [resultsStable])

  const data = useMemo(() => {
    return isLoading || !enabled ? [] : flatMap(resultsStable, 'data.balances').filter(identity) as YieldPositionExchange[]
  }, [resultsStable, isLoading, enabled])

  const failedSources = useMemo(() => {
    return !enabled ? [] : exchangeNames.filter((_, i) => resultsStable[i].isError || resultsStable[i].data?.failed)
  }, [resultsStable, enabled])

  return {
    data,
    isLoading,
    failedSources
  }
}

export default useExchangeBalances
