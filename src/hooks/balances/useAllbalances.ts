import { useCallback, useMemo } from 'react'
import { uniq } from 'lodash'
import useExchangeBalances from './useExchangeBalances'
import { useOnChainBalances } from './useOnChainBalances'
import useCurrencyRates from '../useCurrencyRates'
import { useSolanaBalances } from './useSolanaBalances'
import { isSolanaAddress } from '@/lib/solana'
import { isEvmAddress } from '@/lib/walletAddress'
import { getPositionCurrency, toUsd } from '@/lib/positionCurrency'

const emptyArray = []

type OnChainPosition = YieldPositionOnChain | YieldPositionSolana

const addCurrency = (position: OnChainPosition) => {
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
  // Read apart: the EVM code only takes EVM addresses.
  const evmAddresses = useMemo(() => (accountAddresses as WalletAddress[]).filter(isEvmAddress), [accountAddresses])
  const solanaAddresses = useMemo(() => (accountAddresses as WalletAddress[]).filter(isSolanaAddress), [accountAddresses])
  const { data: onChainBalances, isLoading: isOnChainBalancesLoading, failedSources: failedOnChain } = useOnChainBalances(evmAddresses)
  const { data: solanaBalances, isLoading: isSolanaBalancesLoading, failedSources: failedSolana } = useSolanaBalances(solanaAddresses)

  const isLoading = useMemo(() => {
    return isOnChainBalancesLoading || isSolanaBalancesLoading || isExchangeBalancesLoading
  }, [isOnChainBalancesLoading, isSolanaBalancesLoading, isExchangeBalancesLoading])

  const { data: currencyRates } = useCurrencyRates()

  const addBalanceUsd = useCallback((position: OnChainPosition & WithCurrency) => {
    return {
      ...position,
      balanceUsd: toUsd(position.balanceUnderlying, position.currency, currencyRates),
    }
  }, [currencyRates])

  const allBalances: YieldPositionAnyWithCurrencyInfo[] = useMemo<YieldPositionAnyWithCurrencyInfo[]>(() => {
    if (isLoading) {
      return []
    }
    return [
      ...(onChainBalances || emptyArray),
      ...(solanaBalances || emptyArray),
      ...(exchangeBalances || emptyArray),
      ...(manualPositions || emptyArray),
    ]
    .map(addCurrency)
    .map(addBalanceUsd)
  }, [
    onChainBalances,
    solanaBalances,
    exchangeBalances,
    manualPositions,
    isLoading,
    addBalanceUsd
  ])

  // A position without its exchange rate has no USD value: it drops out of the table and the total.
  const missingRates = currencyRates
    ? allBalances.map(p => p.currency).filter(c => c !== 'USD' && !currencyRates[c]).map(c => `${c} exchange rate`)
    : []
  const failedSources = isLoading ? [] : uniq([...(failedOnChain ?? []), ...(failedSolana ?? []), ...(failedExchanges ?? []), ...missingRates])

  return {
    data: allBalances,
    isLoading,
    failedSources
  }
}

export default useAllBalances
