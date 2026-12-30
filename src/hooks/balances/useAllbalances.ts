import { useCallback, useMemo } from 'react'
import { uniq } from 'lodash'
import useExchangeBalances from './useExchangeBalances'
import { useOnChainBalances } from './useOnChainBalances'
import useCurrencyRates from '../useCurrencyRates'
import { useSolanaBalances } from './useSolanaBalances'
import { isSolanaAddress } from '@/lib/solana'
import { isEvmAddress } from '@/lib/walletAddress'

const emptyArray = []

const supportedCurrencies = ['USD', 'EUR', 'JPY', 'BTC']

type OnChainPosition = YieldPositionOnChain | YieldPositionSolana

const getPositionCurrency = ({ type, symbol }: Pick<YieldPositionAnyWithCurrencyInfo, 'type' | 'symbol'>) => {
  const currencyFromSymbol = supportedCurrencies.find(currency => symbol.includes(currency))
  // A manual position's symbol is the name the user gave it, and its value is typed in USD. Until it has a currency
  // option, EUR in the name still makes it a EUR position (docs/cleanup.md).
  if (type === 'manual') {
    return currencyFromSymbol === 'EUR' ? 'EUR' : 'USD'
  }
  if (currencyFromSymbol) {
    return currencyFromSymbol
  }
  return 'USD';
}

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
