import { useState } from 'react'
import { createColumnHelper, getCoreRowModel, getSortedRowModel, SortingState, useReactTable } from '@tanstack/react-table'
import type { DisplayCurrency } from '@/hooks/useDisplayCurrency'
import type { Stocks } from '@/hooks/useStocks'
import { stockTotals, type StockRow } from '@/lib/stocks'
import { ComponentHeader, FailedSources, Total } from './AllBalances'
import LoadingSpinner from './LoadingSpinner'
import MallowTable from './MallowTable'

const formatAmount = (amount: number) => new Intl.NumberFormat('en-US', amount < 1
  ? { maximumSignificantDigits: 4 }
  : { maximumFractionDigits: 2 }).format(amount)

const sign = (value: number) => value > 0 ? '+' : value < 0 ? '−' : ''
const color = (value: number | null) => !value ? 'text-grayTxt' : value > 0 ? 'text-[#34d399]' : 'text-error'

/** `ratio`: a decimal fraction. */
const formatPercent = (ratio: number | null) => ratio === null ? '—' : `${sign(ratio)}${Math.abs(ratio * 100).toFixed(2)}%`

const formatChange = (usd: number | null, currency: DisplayCurrency) =>
  usd === null ? '—' : `${sign(usd)}${currency.format(Math.abs(usd))}`

type StockLogoProps = { src: string | null; ticker: string; onError: () => void }

/** Sized and shaped like the token logos of the Stable tab. Without a logo, or a broken one: the ticker's first letter. */
function StockLogo({ src, ticker, onError }: StockLogoProps) {
  if (!src) {
    return <span aria-hidden data-testid='stock-logo-placeholder'
      className='flex h-8 w-8 flex-none items-center justify-center rounded-full bg-[rgb(50,15,105)] text-sm text-[#b4b0c4]'>
      {ticker.charAt(0)}
    </span>
  }
  // Decorative: the name is next to it. No referrer: the issuer needn't know which site asks.
  return <img src={src} alt='' referrerPolicy='no-referrer' onError={onError} className='h-8 w-8 flex-none rounded-full object-cover' />
}

const columnHelper = createColumnHelper<StockRow>()

const columns = (currency: DisplayCurrency, brokenLogos: ReadonlySet<string>, onBrokenLogo: (url: string) => void) => [
  columnHelper.accessor('name', {
    header: () => <span>Stock</span>,
    cell: info => {
      const { symbol, ticker, logo } = info.row.original
      return <div className='flex items-center gap-3'>
        <StockLogo src={logo && !brokenLogos.has(logo) ? logo : null} ticker={ticker} onError={() => logo && onBrokenLogo(logo)} />
        {/* `w-0`: a long name is cut, instead of widening its column or taking a third line. */}
        <div className='w-0 flex-1'>
          <div className='truncate' title={info.getValue()}>{info.getValue()}</div>
          <div className='truncate text-[13px] text-grayTxt'>{symbol}</div>
        </div>
      </div>
    },
    enableGrouping: false,
  }),
  columnHelper.accessor(row => row.price ?? -1, {
    id: 'price',
    header: () => <span>Price</span>,
    cell: info => {
      const { price, priceSource, amount } = info.row.original
      return <div className='flex flex-col'>
        <span>
          {price === null ? 'no price' : currency.format(price, { isPrice: true })}
          {priceSource === 'issuer' && <abbr title='issuer price' className='text-grayTxt no-underline'>*</abbr>}
        </span>
        <span className='text-[13px] text-[#b4b0c4]'>{formatAmount(amount)}</span>
      </div>
    },
    enableGrouping: false,
  }),
  columnHelper.accessor(row => row.value ?? -1, {
    id: 'total',
    header: () => <span>Total</span>,
    cell: info => {
      const { value, change24h } = info.row.original
      return <div className='flex flex-col text-right'>
        <span>{value === null ? '—' : currency.format(value)}</span>
        <span className={`text-[13px] ${color(change24h)}`}>{formatPercent(change24h)}</span>
      </div>
    },
    enableGrouping: false,
  }),
]

type StockBalancesProps = {
  stocks: Stocks;
  currency: DisplayCurrency;
  title?: React.ReactNode;
  actions: React.ReactNode;
}

/** The Stocks tab: one row per token, with its own total. Nothing here is a yield position. */
const StockBalances = ({ stocks: { status, rows, failedSources }, currency, title, actions }: StockBalancesProps) => {
  const isLoading = status === 'loading'
  const isPartial = failedSources.length > 0
  const { total, change, changeRatio, withoutChange } = stockTotals(rows)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'total', desc: true }])
  // Kept here: the cells are mounted again on each render.
  const [brokenLogos, setBrokenLogos] = useState<ReadonlySet<string>>(new Set())
  const onBrokenLogo = (url: string) => setBrokenLogos(broken => new Set(broken).add(url))

  const table = useReactTable({
    data: rows,
    columns: columns(currency, brokenLogos, onBrokenLogo),
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  return <>
    <ComponentHeader data-testid='stocks-header'>
      {title && <h1 className='flex flex-wrap items-center gap-2 text-sm text-grayTxt'>{title}</h1>}
      {/* No total when nothing could be priced: never a $0 that only means "not read". */}
      <Total data-testid={isLoading ? undefined : 'stocks-total'} $isPartial={isPartial} onClick={currency.toggle}>
        {isLoading ? '…' : total === null ? '—' : currency.format(total)}
      </Total>
      <div className='text-2xl font-semibold text-[#b4b0c4]' data-testid={isLoading ? undefined : 'stocks-change'}>
        {isLoading ? '…' : <><span className={color(change)}>
          {formatChange(change, currency)}{changeRatio !== null && ` (${formatPercent(changeRatio)})`}
        </span> 24h</>}
      </div>
      {!isLoading && withoutChange > 0 && <div className='text-sm text-grayTxt'>
        24h: {withoutChange} {withoutChange > 1 ? 'stocks' : 'stock'} not counted
      </div>}
    </ComponentHeader>
    {isPartial && <FailedSources role='alert' data-testid='failed-stocks'>
      ⚠️ Partial total. Could not load: {failedSources.join(', ')}. Stocks may be missing from the list or the total.
    </FailedSources>}
    <div className='pt-3'>{actions}</div>
    {isLoading ? <LoadingSpinner /> : rows.length > 0 && <>
      <MallowTable table={table} rowTestId='stock-row' />
      {rows.some(row => row.priceSource === 'issuer') && <p className='px-3 pt-3 text-center text-sm text-grayTxt'>* issuer price</p>}
      <p className='p-3 text-center text-sm text-grayTxt'>
        On-chain prices. They can differ from the stock market, mostly when it is closed.
      </p>
    </>}
  </>
}

export default StockBalances
