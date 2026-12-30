'use client';

import { createColumnHelper, getCoreRowModel, getExpandedRowModel, getGroupedRowModel, getSortedRowModel, GroupingState, SortingState, useReactTable } from '@tanstack/react-table'
import MallowTable from './MallowTable'
import PlatformDisplay from './PlatformDisplay'
import { pick } from 'lodash'
import ApyCell from './ApyCell'
import { useMemo, useState } from 'react'
import { LoadingStatus, TablePlaceholder } from './Placeholder'
import { useOpportunities } from '@/hooks/useOpportunities'
import { useFeatures } from '@/hooks/useFeatures'
import RiskGauge from './RiskGauge';
import SearchBar, { SearchBarPlaceholder } from './SearchBar';
import styled from 'styled-components';
import { useDebounce } from 'use-debounce';
import sortApyCell from '@/lib/sortApyCell';
import getChainName from '@/utils/getChainName';
import AssetTabs, { type AssetTab } from './AssetTabs';
import ExploreStocks from './ExploreStocks';
import StaleSources from './StaleSources';
import { isListedInExplore } from '@/lib/isListedInExplore';

const Container = styled.div`
  padding-top: 10px;
`

const columnHelper = createColumnHelper<YieldOpportunityOnChain | YieldOpportunitySolana>()

const columns = [
  columnHelper.accessor(row => pick(row, ['metadata', 'platform', 'poolName', 'symbol', 'chainId', 'type']), {
    id: 'platform',
    header: () => <span>Opportunity</span>,
    sortingFn: 'alphanumeric',
    aggregationFn: 'uniqueCount',
    enableGrouping: false,
    cell: info => {
      const { metadata, platform, poolName, symbol, chainId, type } = info.getValue()
      return (<PlatformDisplay link={metadata?.link} platform={platform} poolName={poolName} symbol={symbol} chainId={chainId} type={type}></PlatformDisplay>)
    }
  }),
  columnHelper.accessor('risk', {
    header: () => 'Risk',
    cell: info => <RiskGauge risk={info.renderValue() as RiskValue}/>,
    sortingFn: 'basic',
    aggregationFn: 'mean',
    enableGrouping: false,
  }),
  columnHelper.accessor(row => row, {
    id: 'apy',
    header: () => 'Apy',
    cell: info => {
      const { apy, expiry } = info.getValue()
      return <ApyCell apy={apy} expiry={expiry} />
    },
    sortingFn: sortApyCell,
    aggregationFn: 'mean',
    enableGrouping: false,
  })
]

const StableOpportunities = () => {
  const [sorting, setSorting] = useState<SortingState>([{id: 'apy', desc: true}])
  const [grouping, setGrouping] = useState<GroupingState>([])
  const { data: opportunities, isLoading } = useOpportunities()

  const [textFilter, setTextFilter] = useState('')
  const [debouncedTextFilter] = useDebounce(textFilter, 500)

  const filteredOpportunities = useMemo(() => {
    const listed = opportunities.filter(op => isListedInExplore(op))
    const trimmedTextFilter = debouncedTextFilter.trim().toLocaleLowerCase()
    if (trimmedTextFilter === '') {
      return listed
    }
    return listed.filter(
      op => [op.poolName, op.platform, getChainName(op.chainId)].some(text => text.toLocaleLowerCase().includes(trimmedTextFilter))
    )
  }, [opportunities, debouncedTextFilter])

  const table = useReactTable({
    data: filteredOpportunities,
    columns,
    initialState: {
      columnVisibility: { accountAddress: false, chainId: false },
    },
    state: {
      sorting,
      grouping,
    },
    onSortingChange: setSorting,
    onGroupingChange: setGrouping,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    debugHeaders: true,
    enableSorting: true,
  })

  if (isLoading) {
    return <LoadingStatus>
      {/* Not `Container`: the server renders this, before styled-components styles reach the page. */}
      <div className='pt-[10px]'>
        <SearchBarPlaceholder />
        <TablePlaceholder name='Opportunity' columns={[{ header: 'Risk', lines: 1 }, { header: 'Apy', lines: 1, alignRight: true }]} />
      </div>
    </LoadingStatus>
  }
  return <Container>
    <SearchBar autoFocus={true} value={textFilter} onChange={e => setTextFilter(e.target.value)} onClear={() => setTextFilter('')} />
    <StaleSources />
    <MallowTable table={table}/>
  </Container>

}

/**
 * The Stable and Stocks tabs (ADR 0018). The choice is neither saved nor in the URL: a reload opens Stable.
 * With stocks off, only the Stable content, without a switch.
 */
const ExploreComponent = () => {
  const { stocks } = useFeatures()
  const [selected, setSelected] = useState<AssetTab>('stable')

  if (!stocks) return <StableOpportunities />
  return <>
    <AssetTabs selected={selected} onSelect={setSelected} />
    {/* Kept mounted: its sorting and search survive a visit to the other tab. */}
    <div hidden={selected !== 'stable'}><StableOpportunities /></div>
    {/* Mounted only when opened: the Stable tab asks no stock and no price. */}
    {selected === 'stocks' && <ExploreStocks />}
  </>
}

export default ExploreComponent
