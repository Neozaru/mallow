import { describe, expect, it } from 'vitest'
import {
  exploreListing, failedStockSources, mergeStockLists, searchStocks, stocksStatus, stockTotals, valueHolding,
  withXStockChange, type Stock, type StockPrice, type StocksResponse,
} from './stocks'

const wallet = 'B3q4P4XSmycvoHLaiEjchsGDafFPhKokvHvNRuW29N1y' as SolanaAddress
const evmWallet = '0xF5FCB9CDAFcE67d50AfEf298F88E709d2B946BA6'

const answer = (failures: Partial<StocksResponse['failures']> = {}, held = 0): StocksResponse => ({
  stocks: Array(held).fill({}),
  failures: { lists: [], wallets: [], prices: [], ...failures },
  fetchedAt: 0,
})

describe('valueHolding', () => {
  // SNDKc after its 8-for-1 split (ADR 0019, worked example).
  const holding = { tokens: 1125.90903526, shares: 9007.27228208 }
  const quote = { price: 705.2109, priceSource: 'defillama', change24h: 0.06 } as const

  it('multiplies a price per token by tokens, and shows the price per share', () => {
    const { value, price } = valueHolding(holding, { ...quote, per: 'token' })
    expect(value).toBeCloseTo(794_003, 0)
    expect(price).toBeCloseTo(88.15, 2)
  })

  it('multiplies a price per share by shares', () => {
    expect(valueHolding(holding, { ...quote, price: 88.175, per: 'share' })).toEqual({ value: 9007.27228208 * 88.175, price: 88.175 })
  })

  it('gives no value without a price, never 0', () => {
    expect(valueHolding(holding, { price: null, priceSource: null, change24h: null, per: 'token' })).toEqual({ value: null, price: null })
  })
})

it('mergeStockLists keeps one stock per ISIN, named by the first list', () => {
  const stock = (name: string, isin: string, symbol: string) =>
    ({ isin, ticker: symbol, name, versions: [{ symbol }] }) as unknown as Stock
  const merged = mergeStockLists([
    [stock('Apple', 'US0378331005', 'AAPLx')],
    [stock('Apple Inc.', 'US0378331005', 'AAPLc'), stock('Rocket Companies, Inc.', 'US77311W1018', 'RKTc')],
  ])
  expect(merged.map(s => [s.name, s.versions.map(v => v.symbol)]))
    .toEqual([['Apple', ['AAPLx', 'AAPLc']], ['Rocket Companies, Inc.', ['RKTc']]])
})

it('exploreListing: xStocks reversed, each Coinbase token after the same share, then the minted others', () => {
  const x = (symbol: string) => ({ issuer: 'xstocks', symbol })
  const c = (symbol: string, minted = true) => ({ issuer: 'coinbase', symbol, minted })
  const stock = (...versions: object[]) => ({ name: '', ticker: '', versions }) as unknown as Stock
  const listed = exploreListing([
    stock(x('NEWx')), stock(x('AAPLx'), c('AAPLc')), stock(x('WMSx'), c('WMSc', false)),
    stock(c('RKTc')), stock(c('NEVERc', false)), stock(c('LYFTc')),
  ])
  expect(listed.map(s => s.symbol)).toEqual(['WMSx', 'AAPLx', 'AAPLc', 'NEWx', 'RKTc', 'LYFTc'])
})

describe('withXStockChange', () => {
  const issuer: StockPrice = { price: 94.68, priceSource: 'issuer', change24h: null }
  const xStock: StockPrice = { price: 95, priceSource: 'jupiter', change24h: -0.02 }

  it('gives a price without a change the xStock\'s, says so, and keeps the price', () => {
    expect(withXStockChange(issuer, xStock)).toEqual({ ...issuer, change24h: -0.02, changeFromXStock: true })
    // 0 is a change the xStock has, not a missing one.
    expect(withXStockChange(issuer, { ...xStock, change24h: 0 })).toMatchObject({ change24h: 0, changeFromXStock: true })
  })

  it('changes nothing with its own change, without a price, or without an xStock change', () => {
    const own: StockPrice = { price: 88, priceSource: 'defillama', change24h: 0.06 }
    expect(withXStockChange(own, xStock)).toBe(own)
    const none: StockPrice = { price: null, priceSource: null, change24h: null }
    expect(withXStockChange(none, xStock)).toBe(none)
    expect(withXStockChange(issuer, undefined)).toBe(issuer)
    expect(withXStockChange(issuer, { ...xStock, change24h: null })).toBe(issuer)
  })
})

describe('stockTotals', () => {
  it('sums the change in USD from each price change', () => {
    const { total, change, changeRatio } = stockTotals([
      { value: 110, change24h: 0.1 }, // was 100
      { value: 270, change24h: -0.1 }, // was 300
      { value: 50, change24h: null },
      { value: null, change24h: null },
    ])
    expect(total).toBe(430)
    expect(change).toBeCloseTo(-20)
    expect(changeRatio).toBeCloseTo(-0.05)
  })

  it('gives no total and no change rather than 0', () => {
    expect(stockTotals([])).toMatchObject({ total: null, change: null, changeRatio: null })
    expect(stockTotals([{ value: null, change24h: null }])).toMatchObject({ total: null, change: null })
    expect(stockTotals([{ value: 10, change24h: null }])).toMatchObject({ total: 10, change: null, changeRatio: null })
  })
})

describe('stocksStatus', () => {
  const read = { hasWallet: true, isPending: false, isError: false }

  it('is empty without a wallet or a held stock', () => {
    expect(stocksStatus({ ...read, hasWallet: false, isPending: true })).toBe('empty')
    expect(stocksStatus({ ...read, answer: answer() })).toBe('empty')
  })

  it('tells loading and held apart', () => {
    expect(stocksStatus({ ...read, isPending: true })).toBe('loading')
    expect(stocksStatus({ ...read, answer: answer({}, 1) })).toBe('held')
    expect(stocksStatus({ ...read, answer: answer({ prices: ['WMSx'] }, 1) })).toBe('held')
  })

  it('never takes a failed read for no stock', () => {
    expect(stocksStatus({ ...read, isError: true })).toBe('failed')
    expect(stocksStatus({ ...read, answer: answer({ lists: ['coinbase'] }, 1) })).toBe('failed')
    expect(stocksStatus({ ...read, answer: answer({ wallets: [{ address: wallet, chainId: 'solana' }] }, 1) })).toBe('failed')
  })
})

it('searchStocks matches the name or the symbol, ignoring case', () => {
  const stocks = [{ name: 'Apple', symbol: 'AAPLx' }, { name: 'NVIDIA', symbol: 'NVDAx' }]
  expect(searchStocks(stocks, ' nvid ')).toEqual([stocks[1]])
  expect(searchStocks(stocks, 'aaplX')).toEqual([stocks[0]])
  expect(searchStocks(stocks, '  ')).toEqual(stocks)
  expect(searchStocks(stocks, 'tesla')).toEqual([])
})

it('failedStockSources names what could not be read', () => {
  const wallets: StocksResponse['failures']['wallets'] = [
    { address: wallet, chainId: 'solana' }, { address: evmWallet, chainId: 8453 }, { address: evmWallet, chainId: 1 },
  ]
  expect(failedStockSources(answer({ lists: ['xstocks', 'coinbase'], wallets, prices: ['WMSx', 'bCOIN', 'bCOIN'] }).failures))
    .toEqual(['xStocks list', 'Coinbase stocks list', 'wallet B3q4P...9N1y', 'wallet 0xF5FC...6BA6 (Base, Ethereum)',
      'price of WMSx', 'price of bCOIN'])
})
