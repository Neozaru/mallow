import { useState } from 'react'
import { createColumnHelper, getCoreRowModel, getSortedRowModel, SortingState, useReactTable } from '@tanstack/react-table'
import type { DisplayCurrency } from '@/hooks/useDisplayCurrency'
import type { Stocks } from '@/hooks/useStocks'
import { stockTotals, type StockRow } from '@/lib/stocks'
import { ComponentHeader, LOADING_TOTAL_LENGTH, Total, TotalRow } from './AllBalances'
import EthereumAddress from './EthereumAddress'
import FailedSources from './FailedSources'
import MallowTable from './MallowTable'
import Placeholder, { LoadingStatus, TablePlaceholder } from './Placeholder'
import {
  changeColor, formatPercent, IssuerPriceMark, sign, StockChange, StockName, stockOrigin, StockPriceNotes, useBrokenLogos,
} from './StockCells'

const formatAmount = (amount: number) => new Intl.NumberFormat('en-US', amount < 1
  ? { maximumSignificantDigits: 4 }
  : { maximumFractionDigits: 2 }).format(amount)

const formatChange = (usd: number | null, currency: DisplayCurrency) =>
  usd === null ? '—' : `${sign(usd)}${currency.format(Math.abs(usd))}`

const columnHelper = createColumnHelper<StockRow>()

const columns = (currency: DisplayCurrency, brokenLogos: ReadonlySet<string>, onBrokenLogo: (url: string) => void) => [
  columnHelper.accessor('name', {
    header: () => <span>Stock</span>,
    cell: info => <StockName stock={info.row.original} origin={stockOrigin(info.row.original)}
      brokenLogos={brokenLogos} onBrokenLogo={onBrokenLogo} />,
    enableGrouping: false,
  }),
  columnHelper.accessor(row => row.price ?? -1, {
    id: 'price',
    header: () => <span>Price</span>,
    cell: info => {
      const { price, priceSource, amount } = info.row.original
      return <div className='flex flex-col'>
        <span>
          {priceSource === 'issuer' && <IssuerPriceMark />}
          {price === null ? 'no price' : currency.format(price, { isPrice: true })}
        </span>
        <span className='text-[13px] text-[#b4b0c4]'>{formatAmount(amount)}</span>
      </div>
    },
    enableGrouping: false,
  }),
  // Where the Stable tab has it. A row sums its wallets: all of them are listed.
  columnHelper.accessor(row => row.holders.join(), {
    id: 'accountAddress',
    header: () => 'Account',
    cell: info => <div className='flex flex-col items-start'>
      {info.row.original.holders.map(address => <EthereumAddress key={address} address={address} enableLink={true} />)}
    </div>,
    enableGrouping: false,
  }),
  columnHelper.accessor(row => row.value ?? -1, {
    id: 'total',
    header: () => <span>Total</span>,
    cell: info => {
      const { value, change24h, changeFromXStock } = info.row.original
      return <div className='flex flex-col text-right'>
        <span>{value === null ? '—' : currency.format(value)}</span>
        <span className={`text-[13px] ${changeColor(change24h)}`}>
          <StockChange change24h={change24h} changeFromXStock={changeFromXStock} />
        </span>
      </div>
    },
    enableGrouping: false,
  }),
]

type StockBalancesProps = {
  stocks: Stocks;
  currency: DisplayCurrency;
  title?: React.ReactNode;
  actions?: React.ReactNode;
  /** The button at the top right, on the row of the total, also while loading. */
  sourcesButton?: React.ReactNode;
  displayAccounts?: boolean;
}

/** The Stocks tab: one row per token, with its own total. Nothing here is a yield position. */
const StockBalances = ({ stocks: { status, rows, failedSources }, currency, title, actions, sourcesButton, displayAccounts = false }: StockBalancesProps) => {
  const isLoading = status === 'loading'
  const isPartial = failedSources.length > 0
  const { total, change, changeRatio } = stockTotals(rows)
  // No total when nothing could be priced: never a $0 that only means "not read".
  const totalText = total === null ? '—' : currency.format(total)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'total', desc: true }])
  const { brokenLogos, onBrokenLogo } = useBrokenLogos()

  const table = useReactTable({
    data: rows,
    columns: columns(currency, brokenLogos, onBrokenLogo),
    state: { sorting, columnVisibility: { accountAddress: displayAccounts } },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  return <>
    <ComponentHeader data-testid='stocks-header'>
      {title && <h1 className='flex flex-wrap items-center gap-2 text-sm text-grayTxt'>{title}</h1>}
      <TotalRow action={sourcesButton}>
        <Total data-testid={isLoading ? undefined : 'stocks-total'} $isPartial={isPartial} onClick={currency.toggle}
          $length={isLoading ? LOADING_TOTAL_LENGTH : totalText.length}>
          {isLoading ? <Placeholder className='h-[0.7em] w-[4em]' /> : totalText}
        </Total>
      </TotalRow>
      <div className='text-2xl font-semibold text-[#b4b0c4]' data-testid={isLoading ? undefined : 'stocks-change'}>
        {isLoading ? <Placeholder className='h-[0.7em] w-[5em]' /> : <span className={changeColor(change)}>
          {formatChange(change, currency)}{changeRatio !== null && ` (${formatPercent(changeRatio)})`}
        </span>} 24h
      </div>
    </ComponentHeader>
    {isPartial && <FailedSources role='alert' data-testid='failed-stocks'>
      ⚠️ Partial total. Could not load: {failedSources.join(', ')}. Stocks may be missing from the list or the total.
    </FailedSources>}
    <div className='pt-3'>{actions}</div>
    {isLoading ? <LoadingStatus>
      <TablePlaceholder name='Stock' nameLines={3} columns={[
        { header: 'Price', lines: 2 },
        ...(displayAccounts ? [{ header: 'Account', lines: 1 }] : []),
        { header: 'Total', lines: 2, alignRight: true },
      ]} />
    </LoadingStatus> : rows.length > 0 && <>
      <MallowTable table={table} rowTestId='stock-row' />
      <StockPriceNotes hasMark={rows.some(row => row.priceSource === 'issuer' || row.changeFromXStock)}
        hasUncounted={rows.some(row => row.value === null || row.change24h === null)} />
    </>}
  </>
}

export default StockBalances
