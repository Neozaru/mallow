import { useMemo, useState } from 'react'
import { createColumnHelper, getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { chunk } from 'lodash'
import { useDebounce } from 'use-debounce'
import { useStockList, useStockPrices } from '@/hooks/useStockCatalog'
import { failedStockSources, searchStocks, STOCK_ISSUERS, STOCK_PAGE_SIZE, stockKey, type ListedStock } from '@/lib/stocks'
import ActionButton from './ActionButton'
import FailedSources from './FailedSources'
import MallowTable from './MallowTable'
import Placeholder, { LoadingStatus, TablePlaceholder } from './Placeholder'
import SearchBar, { SearchBarPlaceholder } from './SearchBar'
import { changeColor, IssuerPriceMark, StockChange, StockName, stockOrigin, StockPriceNotes, useBrokenLogos } from './StockCells'

/** USD: Explore has no currency switch. */
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

const columnHelper = createColumnHelper<ListedStock>()

/**
 * The Stocks tab of Explore (ADR 0018): every listed stock, priced only for the rows on screen. No sorting: a sort by
 * price or change would only sort that part of the list.
 */
const ExploreStocks = () => {
  const { data, isPending } = useStockList()
  const [textFilter, setTextFilter] = useState('')
  const [search] = useDebounce(textFilter, 500)
  const [shown, setShown] = useState({ search, pages: 1 })
  // A new search starts again at its first page.
  if (shown.search !== search) setShown({ search, pages: 1 })

  const matches = useMemo(() => searchStocks(data?.stocks ?? [], search), [data, search])
  // The same array until the list changes: a table given new data on every render renders without end.
  const visible = useMemo(() => matches.slice(0, shown.pages * STOCK_PAGE_SIZE), [matches, shown.pages])
  const quotes = useStockPrices(chunk(visible, STOCK_PAGE_SIZE))
  const quoteOf = (stock: ListedStock) => quotes.get(stockKey(stock))!
  const failed = failedStockSources({
    lists: data?.failed ?? [],
    wallets: [],
    prices: visible.filter(stock => quoteOf(stock).failed).map(stock => stock.symbol),
  })

  const { brokenLogos, onBrokenLogo } = useBrokenLogos()
  const table = useReactTable({
    data: visible,
    // Display columns: none can be sorted or grouped.
    columns: [
      columnHelper.display({
        id: 'name',
        header: () => <span>Stock</span>,
        cell: info => <StockName stock={info.row.original} origin={stockOrigin(info.row.original)}
          brokenLogos={brokenLogos} onBrokenLogo={onBrokenLogo} />,
      }),
      columnHelper.display({
        id: 'price',
        header: () => <span>Price</span>,
        cell: info => {
          const { isLoading, price, priceSource } = quoteOf(info.row.original)
          if (isLoading) return <Placeholder className='h-4 w-14' />
          return <>
            {priceSource === 'issuer' && <IssuerPriceMark />}
            {price === null ? '—' : usd.format(price)}
          </>
        },
      }),
      columnHelper.display({
        id: 'change',
        header: () => <span>24h</span>,
        cell: info => {
          const { isLoading, change24h, changeFromXStock } = quoteOf(info.row.original)
          return <div className={`text-right ${changeColor(change24h)}`}>
            {isLoading ? <Placeholder className='h-4 w-12' />
              : <StockChange change24h={change24h} changeFromXStock={changeFromXStock} />}
          </div>
        },
      }),
    ],
    getCoreRowModel: getCoreRowModel(),
  })

  if (isPending) {
    return <LoadingStatus>
      <div className='pt-[10px]'>
        <SearchBarPlaceholder />
        <TablePlaceholder name='Stock' nameLines={3} columns={[{ header: 'Price', lines: 1 }, { header: '24h', lines: 1, alignRight: true }]} />
      </div>
    </LoadingStatus>
  }
  // A list read before is kept when reading it again fails.
  if (!data) {
    return <FailedSources role='alert' data-testid='failed-stocks'>
      ⚠️ Could not load: {failedStockSources({ lists: STOCK_ISSUERS, wallets: [], prices: [] }).join(', ')}.
    </FailedSources>
  }
  return <div className='pt-[10px]'>
    <SearchBar autoFocus={true} value={textFilter} onChange={e => setTextFilter(e.target.value)} onClear={() => setTextFilter('')} />
    {failed.length > 0 && <FailedSources role='alert' data-testid='failed-stocks'>
      ⚠️ Could not load: {failed.join(', ')}.
    </FailedSources>}
    {/* The prices still to come are blank shapes: said once. */}
    {visible.some(stock => quoteOf(stock).isLoading) && <span role='status' className='sr-only'>Loading</span>}
    {!visible.length ? <p className='p-6 text-center text-grayTxt'>No stock matches.</p> : <>
      <MallowTable table={table} rowTestId='stock-row' />
      {visible.length < matches.length && <div className='p-2'>
        <ActionButton variant='secondary' text='Show more' callback={() => setShown({ search, pages: shown.pages + 1 })} />
      </div>}
      <StockPriceNotes hasMark={visible.some(stock => {
        const { priceSource, changeFromXStock } = quoteOf(stock)
        return priceSource === 'issuer' || changeFromXStock
      })} />
    </>}
  </div>
}

export default ExploreStocks
