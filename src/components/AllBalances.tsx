"use client";

import { pick, sumBy } from 'lodash'
import React, { useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { createColumnHelper, getCoreRowModel, getExpandedRowModel, getGroupedRowModel, getSortedRowModel, GroupingState, Row, SortingState, useReactTable } from '@tanstack/react-table';
import PlatformDisplay from './PlatformDisplay';
import getChainName from '@/utils/getChainName';
import MallowTable from './MallowTable';
import ApyCell from './ApyCell';
import Placeholder, { LoadingStatus, TablePlaceholder } from './Placeholder';
import EthereumAddress from './EthereumAddress';
import Link from 'next/link';
import { base } from 'viem/chains';
import ToggleButton from './ToggleButton';
import sortApyCell from '@/lib/sortApyCell';
import type { DisplayCurrency } from '@/hooks/useDisplayCurrency';
import useAllBalances from '@/hooks/balances/useAllbalances';
import CurrencyExposureChart from './CurrencyExposureChart';
import FailedSources from './FailedSources';
import StaleSources from './StaleSources';

type AllBalancesProps = {
  currency: DisplayCurrency;
  accountAddresses: Array<WalletAddress> | [];
  manualPositions?: Array<YieldPositionManual> | [];
  displayAccounts?: boolean;
  enableExchanges?: boolean;
  enableSwapLinks?: boolean;
  /** Small label of the header, above the total: what is shown. */
  title?: React.ReactNode;
  /** Buttons shown between the header (and its warning) and the positions, also while loading. */
  actions?: React.ReactNode;
  /** The button at the top right, on the row of the total, also while loading. */
  sourcesButton?: React.ReactNode;
  /** Called once the positions are on screen. */
  onLoaded?: (isLoaded: true) => void;
};

const formatUsdBalance = (balance: number, minimumFractionDigits = 0, maximumFractionDigits = 0)  => {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits,
    maximumFractionDigits,
  }).format(balance);
};

export const ComponentHeader = styled.div`
  display: flex;
  flex-direction: column;
  padding: 10px 10px;
  border-radius: 12px;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.2);
`;

/** `$length`: characters of the amount. A long one is written smaller, to leave the button of its row beside it. */
export const Total = styled.div<{ $isPartial: boolean; $length: number }>`
  color: ${({ $isPartial }) => $isPartial ? '#d98e04' : 'inherit'};
  font-size: 3rem;
  /* The width of the row less the button's, shared between the characters: 0.56em is a digit, the widest of them. */
  font-size: min(3rem, calc((100cqw - 8.5rem) / ${({ $length }) => $length * 0.56}));
  line-height: 4.5rem; /* Whatever the size: the header keeps its height */
  font-weight: bold;
  margin-bottom: 0px;
  cursor: pointer;
  -webkit-user-select: none; /* Safari */
  -ms-user-select: none; /* IE 10 and IE 11 */
  user-select: none; /* Standard syntax */
`;

/**
 * The top row of the header, in both tabs: the total, then `action` at the top right. The same in both, so `action` doesn't
 * move from one tab to the other.
 */
export const TotalRow = ({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) => (
  <div className='flex items-center justify-between gap-2 [container-type:inline-size]'>
    {children}
    {action}
  </div>
)

/** The length the total is sized for while loading: that of a six-digit one. */
export const LOADING_TOTAL_LENGTH = 8

/** What the earnings can be shown over, in the order a tap goes through them. */
const EARNINGS_PERIODS = [
  { name: 'year', perYear: 1 },
  { name: 'month', perYear: 12 },
  { name: 'day', perYear: 365 },
]

const NothingToShowWrapper = styled.div`
  text-align: center;
  padding: 50px;
`;

const NothingToShow = styled.div`
  font-size: 32px;
  text-align: center;
`;

const columnHelper = createColumnHelper<YieldPositionAnyWithCurrencyInfo>()

const balanceSortingFn = (rowA, rowB) => {
  return rowA.original.balanceUsd > rowB.original.balanceUsd
  ? 1
  : -1
}

const balanceAggregationFn = (columnId, leafRows: Row<YieldPositionAnyWithCurrencyInfo>[]) => {
  const res = sumBy(leafRows, leafRow => (leafRow.getUniqueValues<YieldPositionAnyWithCurrencyInfo>('balance')[0]).balanceUsd)
  return {
    balanceUsd: res
  }
}

const Balance = styled.span`
  color: #b4b0c4;
  font-size: 13px;
`

const BalancesWrapper = styled.div`
  display: flex;
  flex-direction: column;
`;

const columns = [
  columnHelper.accessor(row => row, {
    id: 'platform',
    header: () => <span>Position</span>,
    sortingFn: 'alphanumeric',
    aggregationFn: 'uniqueCount',
    enableGrouping: false,
    cell: info => {
      const value = info.getValue()
      const { metadata, poolName, symbol, type } = value
      const chainId = value.type === 'onchain' ? value.chainId : undefined
      const platform = value.type !== 'manual' ? value.platform : undefined
      return (<PlatformDisplay link={metadata?.link} iconTokens={metadata?.iconTokens} platform={platform} poolName={poolName} symbol={symbol} chainId={chainId} type={type}></PlatformDisplay>)
    }
  }),
  columnHelper.accessor(row => pick(row, ['formattedBalance', 'balanceUsd', 'symbol', 'type']), {
    id: 'balance',
    header: () => <span>Balance</span>,
    cell: info => {
      const { balanceUsd, formattedBalance, symbol, type } = info.getValue() as YieldPositionAnyWithCurrencyInfo
      return (
      <BalancesWrapper>
        {balanceUsd >= 0 && <span>${formatUsdBalance(balanceUsd)}<br/></span>}
        {type !== 'manual' && Number(formattedBalance) >= 0 && <Balance>{formatUsdBalance(Number(formattedBalance))} {symbol}</Balance>}
      </BalancesWrapper>)
    },
    footer: info => info.column.id,
    sortingFn: balanceSortingFn,
    aggregationFn: balanceAggregationFn,
    enableGrouping: false,
  }),
  columnHelper.accessor('accountAddress', {
    header: () => 'Account',
    cell: info => {
      const value = info.renderValue()
      return value ? <EthereumAddress address={value} enableLink={true}/> : ''
    },
    enableGrouping: false
  }),
  columnHelper.accessor(row => row, {
    id: 'apy',
    header: () => 'Apy',
    cell: info => {
      const value = info.getValue()
      const { id, apy } = value
      if (value.type === 'onchain' && value.platform === 'spot' && value.chainId === base.id) {
        return <div className='flex-end justify-end align-middle text-right'>
            <Link className=' text-black bg-[#d98e04] hover:bg-[#d98e04]/80 p-2 rounded' href={`/swap?from=${id}`} passHref>Zap</Link>
          </div>
      } else {
        const expiry = value.type === 'onchain' ? value?.expiry : undefined
        return (<ApyCell apy={apy} expiry={expiry}/>)
      }
    },
    sortingFn: sortApyCell,
    aggregationFn: 'mean',
    enableGrouping: false,
  }),
  columnHelper.accessor('chainId', {
    header: 'Chain',
    cell: info => info.getValue() ? getChainName(info.getValue()) : '',
    sortingFn: 'alphanumeric',
    aggregationFn: 'uniqueCount',
    enableGrouping: false,
    enableHiding: true
  }),
]

const emptyArray = []

const AllBalances: React.FC<AllBalancesProps> = ({
  currency,
  accountAddresses,
  manualPositions = emptyArray,
  displayAccounts = false,
  enableExchanges = false,
  title,
  actions,
  sourcesButton,
  onLoaded
}) => {
  const { data: allBalances, isLoading, failedSources } = useAllBalances({
    accountAddresses,
    manualPositions,
    enableExchanges
  })

  const smallBalancesHideAmount = 1
  const hideZeroApy = false
  const [countSpot, setCountSpot] = useState(true)

  useEffect(() => {
    if (!isLoading) onLoaded?.(true)
  }, [isLoading, onLoaded])

  const allBalancesFiltered = useMemo(() => {
    return allBalances.filter(({ balanceUsd, apy, isSpot }) =>
      balanceUsd >= smallBalancesHideAmount
      && (!hideZeroApy || apy > 0)
      && (countSpot || !isSpot)
    )
  }, [allBalances, hideZeroApy, countSpot])

  const balancesSum = useMemo(
    () => sumBy(allBalancesFiltered, 'balanceUsd'),
    [allBalancesFiltered]
  )

  const averageAPY = useMemo(
    () => {
      return allBalancesFiltered.reduce((acc, bal) => acc + bal.apy * bal.balanceUsd, 0) / balancesSum
    },
    [allBalancesFiltered, balancesSum]
  )
  
  const yearlyEarnings = averageAPY * balancesSum
  const [periodIndex, setPeriodIndex] = useState(0)
  const period = EARNINGS_PERIODS[periodIndex]
  const nextPeriod = () => setPeriodIndex(index => (index + 1) % EARNINGS_PERIODS.length)

  const hasEnoughBalance = useMemo(() => balancesSum > smallBalancesHideAmount, [balancesSum, smallBalancesHideAmount])
  
  const [sorting, setSorting] = useState<SortingState>([{id: 'balance', desc: true}])
  const [grouping, setGrouping] = React.useState<GroupingState>([])

  const columnVisibility = useMemo(() => ({
    chainId: false,
    accountAddress: displayAccounts
  }), [displayAccounts])

  const table = useReactTable({
    data: allBalancesFiltered,
    columns,
    initialState: {
      columnVisibility,
    },
    state: {
      sorting,
      grouping,
      columnVisibility
    },
    onSortingChange: setSorting,
    onGroupingChange: setGrouping,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    sortingFns: {
      balanceSortingFn
    },
    aggregationFns: {
      balanceAggregationFn
    },
    // debugTable: true,
    debugHeaders: true,
    enableSorting: true,
  })

  const isPartial = failedSources.length > 0

  // While loading, the header already has its place and size, with no number in it.
  const amount = (balanceUsd: number, width = 'w-[3.5em]') =>
    isLoading ? <Placeholder className={`h-[0.7em] ${width}`} /> : currency.format(balanceUsd)

  const apy = <span data-testid={isLoading ? undefined : 'total-apy'}>
    {isLoading ? <Placeholder className='h-[0.7em] w-[2.5em]' /> : (hasEnoughBalance ? averageAPY*100 : 0).toFixed(2)}% APY
  </span>

  return <>
    <ComponentHeader data-testid='header'>
      {title && <h1 className='flex flex-wrap items-center gap-2 text-sm text-grayTxt'>{title}</h1>}
      <TotalRow action={sourcesButton}>
        <Total data-testid={isLoading ? undefined : 'total-balance'} $isPartial={isPartial} onClick={currency.toggle}
          $length={isLoading ? LOADING_TOTAL_LENGTH : currency.format(balancesSum).length}>{amount(balancesSum, 'w-[4em]')}</Total>
      </TotalRow>
      <div className='text-2xl font-semibold text-[#b4b0c4]'>
        {isLoading || hasEnoughBalance
          ? <button type='button' className='group min-h-11 cursor-pointer text-left' onClick={nextPeriod}>
              {apy} <span data-testid={isLoading ? undefined : 'earnings'} className='text-base font-normal group-hover:text-white'>
                ({amount(yearlyEarnings / period.perYear)} / {period.name})
              </span>
            </button>
          : apy}
      </div>
    </ComponentHeader>
    {isPartial && <FailedSources role='alert' data-testid='failed-sources'>
      ⚠️ Partial total. Could not load: {failedSources.join(', ')}. Positions may be missing, so the total, APY and earnings are incomplete.
    </FailedSources>}
    <StaleSources />
    <div className='pt-3'>{actions}</div>
    {isLoading ? <LoadingStatus>
      {/* As high as the toggle it stands for. */}
      <div className='flex px-2 pb-2'><Placeholder className='h-7 w-56' /></div>
      <TablePlaceholder name='Position' columns={[
        { header: 'Balance', lines: 2 },
        ...(displayAccounts ? [{ header: 'Account', lines: 1 }] : []),
        { header: 'Apy', lines: 1, alignRight: true },
      ]} />
    </LoadingStatus> : <>
      <div className='flex flex-row items-center justify-between px-2 pb-2'>
        <ToggleButton label='Include spot positions' enabled={countSpot} setEnabled={setCountSpot} />
      </div>
      {hasEnoughBalance ? <div>
          <MallowTable table={table}/>
          <CurrencyExposureChart positions={allBalancesFiltered}/>
        </div>
      : <NothingToShowWrapper>
          <NothingToShow>Nothing to show 🤷</NothingToShow>
          <div>Supported platforms are Aave, Morpho, Beefy and DSR (more to come soon).</div>
        </NothingToShowWrapper>}
    </>}
  </>
}

export default AllBalances
