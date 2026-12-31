const supportedCurrencies = ['USD', 'EUR', 'JPY', 'BTC']

/** The currency `balanceUnderlying` of a position is counted in. */
export const getPositionCurrency = ({ type, symbol }: { type: string; symbol: string }): string => {
  const currencyFromSymbol = supportedCurrencies.find(currency => symbol.includes(currency))
  // A manual position's symbol is the name the user gave it, and its value is typed in USD. Until it has a currency
  // option, EUR in the name still makes it a EUR position (docs/cleanup.md).
  if (type === 'manual') {
    return currencyFromSymbol === 'EUR' ? 'EUR' : 'USD'
  }
  return currencyFromSymbol ?? 'USD'
}

/** USD value of an amount. `rates`: USD per unit of each currency, undefined while they load. */
export const toUsd = (amount: number, currency: string, rates: Record<string, number> | undefined): number =>
  amount * (rates && currency !== 'USD' ? rates[currency] : 1)
