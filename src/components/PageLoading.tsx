'use client';

/**
 * What a page shows while it loads: in its `loading.tsx`, as soon as the menu is tapped, then in the page itself while
 * its data comes.
 */
import { useFeatures } from '@/hooks/useFeatures'
import AssetTabs from './AssetTabs'
import Placeholder, { LoadingStatus, TablePlaceholder } from './Placeholder'
import { SearchBarPlaceholder } from './SearchBar'

/** Around what a `loading.tsx` shows: the page itself hasn't come yet (the safety net of `Layout` looks for it). */
export const RouteLoading = ({ children }: { children: React.ReactNode }) => (
  <div className='contents' data-route-loading>{children}</div>
)

/** The Stable / Stocks switch, its Stocks tab not ready yet. */
const AssetTabsLoading = () => useFeatures().stocks
  ? <AssetTabs selected='stable' onSelect={() => {}} stocksDisabled stocksLoading />
  : null

/** The search bar and table of the opportunities. */
export const ExplorePlaceholder = () => (
  <LoadingStatus>
    {/* No styled-components here: the server renders this, before their styles reach the page. */}
    <div className='pt-[10px]'>
      <SearchBarPlaceholder />
      <TablePlaceholder name='Opportunity' columns={[{ header: 'Risk', lines: 1 }, { header: 'Apy', lines: 1, alignRight: true }]} />
    </div>
  </LoadingStatus>
)

export const ExploreLoading = () => <>
  <AssetTabsLoading />
  <ExplorePlaceholder />
</>

/** The total, the buttons and the positions. */
export const DashboardLoading = () => <>
  <AssetTabsLoading />
  <LoadingStatus>
    <div className='flex flex-col items-start gap-2 p-[10px]'>
      <Placeholder className='h-12 w-44' />
      <Placeholder className='h-7 w-28' />
    </div>
    <div className='flex px-2 py-4'><Placeholder className='h-11 w-full' /></div>
    <TablePlaceholder name='Position' columns={[{ header: 'Balance', lines: 2 }, { header: 'Apy', lines: 1, alignRight: true }]} />
  </LoadingStatus>
</>

/** One of the two amount fields: the amount and its token, then the balance. */
const SwapInputPlaceholder = () => (
  <div className='flex flex-col rounded-lg p-4 bg-background'>
    <div className='flex h-10 items-center justify-between'>
      <Placeholder className='h-7 w-20' />
      <Placeholder className='h-8 w-28' />
    </div>
    <div className='mt-1 flex h-5 items-center'><Placeholder className='h-3 w-16' /></div>
  </div>
)

/** The shape of the form of `SwapComponent`. */
export const SwapPlaceholder = () => (
  <LoadingStatus>
    <div className='flex items-center justify-center h-screen'>
      <div className='w-full max-w-[360px] rounded border border-primary/50 p-5 bg-[#3a184d]'>
        <SwapInputPlaceholder />
        <div className='flex justify-center p-1'><Placeholder className='h-6 w-6' /></div>
        <SwapInputPlaceholder />
        <div className='flex pt-5'><Placeholder className='h-11 w-full' /></div>
      </div>
    </div>
  </LoadingStatus>
)
