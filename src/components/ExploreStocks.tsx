import { useMemo, useState } from 'react'
import { createColumnHelper, getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { chunk } from 'lodash'
import { useDebounce } from 'use-debounce'
import { useStockList, useStockPrices, type StockQuote } from '@/hooks/useStockCatalog'
import { searchStocks, STOCK_PAGE_SIZE, type ListedStock } from '@/lib/stocks'
import ActionButton from './ActionButton'
import { FailedSources } from './AllBalances'
import LoadingSpinner from './LoadingSpinner'
import MallowTable from './MallowTable'
import SearchBar from './SearchBar'
import { changeColor, formatPercent, IssuerPriceMark, StockName, StockPriceNotes, useBrokenLogos } from './StockCells'

type Row = ListedStock & { quote: StockQuote }

/** USD: Explore has no currency switch. */
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

const columnHelper = createColumnHelper<Row>()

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
  const visible = matches.slice(0, shown.pages * STOCK_PAGE_SIZE)
  const quotes = useStockPrices(chunk(visible, STOCK_PAGE_SIZE))
  const rows = visible.map((stock): Row => ({ ...stock, quote: quotes.get(stock.address)! }))
  const failed = rows.filter(row => row.quote.failed).map(row => `price of ${row.symbol}`)

  const { brokenLogos, onBrokenLogo } = useBrokenLogos()
  const table = useReactTable({
    data: rows,
    columns: [
      columnHelper.accessor('name', {
        header: () => <span>Stock</span>,
        cell: info => <StockName stock={info.row.original} brokenLogos={brokenLogos} onBrokenLogo={onBrokenLogo} />,
      }),
      columnHelper.accessor(row => row.quote.price, {
        id: 'price',
        header: () => <span>Price</span>,
        cell: info => {
          const { isLoading, price, priceSource } = info.row.original.quote
          if (isLoading) return '…'
          return <>
            {price === null ? '—' : usd.format(price)}
            {priceSource === 'issuer' && <IssuerPriceMark />}
          </>
        },
      }),
      columnHelper.accessor(row => row.quote.change24h, {
        id: 'change',
        header: () => <span>24h</span>,
        cell: info => {
          const { isLoading, change24h } = info.row.original.quote
          return <div className={`text-right ${changeColor(change24h)}`}>{isLoading ? '…' : formatPercent(change24h)}</div>
        },
      }),
    ],
    getCoreRowModel: getCoreRowModel(),
    enableSorting: false,
    enableGrouping: false,
  })

  if (isPending) return <LoadingSpinner />
  // A list read before is kept when reading it again fails.
  if (!data) {
    return <FailedSources role='alert' data-testid='failed-stocks'>⚠️ Could not load: xStocks list.</FailedSources>
  }
  return <div className='pt-[10px]'>
    <SearchBar autoFocus={true} value={textFilter} onChange={e => setTextFilter(e.target.value)} onClear={() => setTextFilter('')} />
    {failed.length > 0 && <FailedSources role='alert' data-testid='failed-stocks'>
      ⚠️ Could not load: {failed.join(', ')}.
    </FailedSources>}
    {!rows.length ? <p className='p-6 text-center text-grayTxt'>No stock matches.</p> : <>
      <MallowTable table={table} rowTestId='stock-row' />
      {visible.length < matches.length && <div className='p-2'>
        <ActionButton variant='secondary' text='Show more' callback={() => setShown({ search, pages: shown.pages + 1 })} />
      </div>}
      <StockPriceNotes hasIssuerPrice={rows.some(row => row.quote.priceSource === 'issuer')} />
    </>}
  </div>
}

export default ExploreStocks
