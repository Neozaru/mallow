import { useEffect, useState } from 'react'
import type { DisplayCurrency } from '@/hooks/useDisplayCurrency'
import { useFeatures } from '@/hooks/useFeatures'
import useStocks from '@/hooks/useStocks'
import { countTab } from '@/lib/countersClient'
import AssetTabs, { type AssetTab } from './AssetTabs'
import StockBalances from './StockBalances'

type DashboardTabsProps = {
  accountAddresses: WalletAddress[];
  currency: DisplayCurrency;
  /** Header label (if any) and buttons of the Stocks tab: those of the Stable one. */
  title?: React.ReactNode;
  actions: React.ReactNode;
  /** The Stable tab. */
  children: React.ReactNode;
}

/** The Stable and Stocks tabs (ADR 0017). The choice is neither saved nor in the URL: a reload opens Stable. */
const StockTabs = ({ accountAddresses, currency, title, actions, children }: DashboardTabsProps) => {
  const stocks = useStocks(accountAddresses)
  const { status } = stocks
  const [selected, setSelected] = useState<AssetTab>('stable')
  // Nothing held any more (its wallet was removed): back to Stable.
  if (selected === 'stocks' && status === 'empty') setSelected('stable')
  useEffect(() => countTab('dashboard', selected), [selected])

  return <>
    <AssetTabs selected={selected} onSelect={setSelected}
      stocksLabel={status === 'loading' ? 'Stocks …' : status === 'failed' ? 'Stocks ⚠️' : 'Stocks'}
      stocksDisabled={status === 'loading' || status === 'empty'} />
    {/* Kept mounted: its sorting and toggle survive a visit to the other tab. */}
    <div hidden={selected !== 'stable'}>{children}</div>
    {selected === 'stocks' && <StockBalances stocks={stocks} currency={currency} title={title} actions={actions} />}
  </>
}

/** With stocks off, only the Stable content: no switch, and no stock is asked for. */
const DashboardTabs = (props: DashboardTabsProps) => {
  const { stocks } = useFeatures()
  // The Stable content still counts without the switch (ADR 0020), as on Explore.
  useEffect(() => {
    if (!stocks) countTab('dashboard', 'stable')
  }, [stocks])
  return stocks ? <StockTabs {...props} /> : <>{props.children}</>
}

export default DashboardTabs
