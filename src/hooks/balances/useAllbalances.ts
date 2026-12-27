import { useCallback, useMemo } from 'react'
import { uniq } from 'lodash'
import useExchangeBalances from './useExchangeBalances'
import { useOnChainBalances } from './useOnChainBalances'
import useCurrencyRates from '../useCurrencyRates'

const emptyArray = []

const supportedCurrencies = ['USD', 'EUR', 'JPY', 'BTC']

const getPositionCurrency = (position: YieldPositionOnChain) => {
  const { symbol } = position
  const currencyFromSymbol = supportedCurrencies.find(currency => symbol.includes(currency))
  if (currencyFromSymbol) {
    return currencyFromSymbol
  }
  return 'USD';
}

const addCurrency = (position: YieldPositionOnChain) => {
  return {
    ...position,
    currency: getPositionCurrency(position)
  }
}

const useAllBalances = ({
  accountAddresses,
  manualPositions,
  enableExchanges = false
}) => {

  const { data: exchangeBalances, isLoading: isExchangeBalancesLoading, failedSources: failedExchanges } = useExchangeBalances(enableExchanges)
  const { data: onChainBalances, isLoading: isOnChainBalancesLoading, failedSources: failedOnChain } = useOnChainBalances(accountAddresses)

  const isLoading = useMemo(() => {
    return isOnChainBalancesLoading || isExchangeBalancesLoading
  }, [isOnChainBalancesLoading, isExchangeBalancesLoading])

  const { data: currencyRates } = useCurrencyRates()

  const addBalanceUsd = useCallback((position: YieldPositionOnChain & WithCurrency) => {
    const rate = currencyRates && position.currency !== 'USD' ? currencyRates[position.currency] : 1
    const balanceUsd = position.balanceUnderlying * rate
    return {
      ...position,
      balanceUsd,
    }
  }, [currencyRates])

  const allBalances: YieldPositionAnyWithCurrencyInfo[] = useMemo<YieldPositionAnyWithCurrencyInfo[]>(() => {
    if (isLoading) {
      return []
    }
    return [
      ...(onChainBalances || emptyArray),
      ...(exchangeBalances || emptyArray),
      ...(manualPositions || emptyArray),
    ]
    .map(addCurrency)
    .map(addBalanceUsd)
  }, [
    onChainBalances,
    exchangeBalances,
    manualPositions,
    isLoading,
    addBalanceUsd
  ])

  // A position without its exchange rate has no USD value: it drops out of the table and the total.
  const missingRates = currencyRates
    ? allBalances.map(p => p.currency).filter(c => c !== 'USD' && !currencyRates[c]).map(c => `${c} exchange rate`)
    : []
  const failedSources = isLoading ? [] : uniq([...(failedOnChain ?? []), ...(failedExchanges ?? []), ...missingRates])

  return {
    data: allBalances,
    isLoading,
    failedSources
  }
}

export default useAllBalances
