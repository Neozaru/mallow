import { useState } from 'react'
import { tv } from 'tailwind-variants'
import type { DisplayCurrency } from '@/hooks/useDisplayCurrency'
import useStocks from '@/hooks/useStocks'
import StockBalances from './StockBalances'

const tabStyle = tv({
  base: 'flex-1 rounded p-2 text-base font-medium border border-transparent cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
  variants: {
    selected: {
      true: 'bg-valueBg border-primary text-white',
      false: 'bg-widgetBg text-grayTxt',
    },
  },
})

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
const DashboardTabs = ({ accountAddresses, currency, title, actions, children }: DashboardTabsProps) => {
  const stocks = useStocks(accountAddresses)
  const { status } = stocks
  const [selected, setSelected] = useState<'stable' | 'stocks'>('stable')
  // Nothing held any more (its wallet was removed): back to Stable.
  if (selected === 'stocks' && status === 'empty') setSelected('stable')

  return <>
    <div role='tablist' className='flex gap-2 p-2'>
      <button type='button' role='tab' aria-selected={selected === 'stable'} className={tabStyle({ selected: selected === 'stable' })}
        onClick={() => setSelected('stable')}>
        Stable
      </button>
      <button type='button' role='tab' aria-selected={selected === 'stocks'} className={tabStyle({ selected: selected === 'stocks' })}
        disabled={status === 'loading' || status === 'empty'} onClick={() => setSelected('stocks')}>
        {status === 'loading' ? 'Stocks …' : status === 'failed' ? 'Stocks ⚠️' : 'Stocks'}
      </button>
    </div>
    {/* Kept mounted: its sorting and toggle survive a visit to the other tab. */}
    <div hidden={selected !== 'stable'}>{children}</div>
    {selected === 'stocks' && <StockBalances stocks={stocks} currency={currency} title={title} actions={actions} />}
  </>
}

export default DashboardTabs
