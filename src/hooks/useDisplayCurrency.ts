import { useCallback, useMemo, useState } from 'react'
import useCurrencyRates from './useCurrencyRates'

const availableCurrencies = ['USD', 'EUR', 'BTC']

const formatNumber = (value: number, minimumFractionDigits: number, maximumFractionDigits: number) =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits, maximumFractionDigits }).format(value)

export type DisplayCurrency = {
  /** A USD amount in the chosen currency. `isPrice`: of one unit, so with its cents. */
  format: (usd: number, options?: { isPrice?: boolean }) => string;
  toggle: () => void;
}

/** The currency the Dashboard shows its amounts in, switched by clicking a total. Both tabs share it. */
export default function useDisplayCurrency(): DisplayCurrency {
  const [currency, setCurrency] = useState(availableCurrencies[0])
  const { data: currencyRates } = useCurrencyRates()

  const toggle = useCallback(() => {
    if (!currencyRates) return
    setCurrency(current => availableCurrencies[(availableCurrencies.indexOf(current) + 1) % availableCurrencies.length])
  }, [currencyRates])

  const format = useCallback((usd: number, { isPrice = false } = {}) => {
    const fiatDigits = isPrice ? 2 : 0
    if (!currencyRates || currency === 'USD') return `$${formatNumber(usd, fiatDigits, fiatDigits)}`
    if (currency === 'EUR') return `€${formatNumber(usd / currencyRates['EUR'], fiatDigits, fiatDigits)}`
    return `₿${formatNumber(usd / currencyRates['BTC'], 2, isPrice ? 8 : 5)}`
  }, [currencyRates, currency])

  return useMemo(() => ({ format, toggle }), [format, toggle])
}
