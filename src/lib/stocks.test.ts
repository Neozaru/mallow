import { describe, expect, it } from 'vitest'
import { failedStockSources, searchStocks, stocksStatus, stockTotals, type StocksResponse } from './stocks'

const wallet = 'B3q4P4XSmycvoHLaiEjchsGDafFPhKokvHvNRuW29N1y' as SolanaAddress

const answer = (failures: Partial<StocksResponse['failures']> = {}, held = 0): StocksResponse => ({
  stocks: Array(held).fill({}),
  failures: { list: false, wallets: [], prices: [], ...failures },
  fetchedAt: 0,
})

describe('stockTotals', () => {
  it('sums the change in USD from each price change', () => {
    const { total, change, changeRatio, withoutChange } = stockTotals([
      { value: 110, change24h: 0.1 }, // was 100
      { value: 270, change24h: -0.1 }, // was 300
      { value: 50, change24h: null },
      { value: null, change24h: null },
    ])
    expect(total).toBe(430)
    expect(change).toBeCloseTo(-20)
    expect(changeRatio).toBeCloseTo(-0.05)
    expect(withoutChange).toBe(2)
  })

  it('gives no total and no change rather than 0', () => {
    expect(stockTotals([])).toMatchObject({ total: null, change: null, changeRatio: null })
    expect(stockTotals([{ value: null, change24h: null }])).toMatchObject({ total: null, change: null })
    expect(stockTotals([{ value: 10, change24h: null }])).toMatchObject({ total: 10, change: null, changeRatio: null })
  })
})

describe('stocksStatus', () => {
  const read = { hasSolanaWallet: true, isPending: false, isError: false }

  it('is empty without a Solana wallet or a held stock', () => {
    expect(stocksStatus({ ...read, hasSolanaWallet: false, isPending: true })).toBe('empty')
    expect(stocksStatus({ ...read, answer: answer() })).toBe('empty')
  })

  it('tells loading and held apart', () => {
    expect(stocksStatus({ ...read, isPending: true })).toBe('loading')
    expect(stocksStatus({ ...read, answer: answer({}, 1) })).toBe('held')
    expect(stocksStatus({ ...read, answer: answer({ prices: ['WMSx'] }, 1) })).toBe('held')
  })

  it('never takes a failed read for no stock', () => {
    expect(stocksStatus({ ...read, isError: true })).toBe('failed')
    expect(stocksStatus({ ...read, answer: answer({ list: true }) })).toBe('failed')
    expect(stocksStatus({ ...read, answer: answer({ wallets: [wallet] }, 1) })).toBe('failed')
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
  expect(failedStockSources(answer({ list: true, wallets: [wallet], prices: ['WMSx'] }).failures))
    .toEqual(['xStocks list', 'wallet B3q4P...9N1y', 'price of WMSx'])
})
