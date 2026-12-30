import { tv } from 'tailwind-variants'
import { pulse } from './Placeholder'

const tabStyle = tv({
  base: 'flex-1 rounded p-2 text-base font-medium border border-transparent cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
  variants: {
    selected: {
      true: 'bg-valueBg border-primary text-white',
      false: 'bg-widgetBg text-grayTxt',
    },
  },
})

export type AssetTab = 'stable' | 'stocks'

type AssetTabsProps = {
  selected: AssetTab;
  onSelect: (tab: AssetTab) => void;
  stocksLabel?: string;
  stocksDisabled?: boolean;
  /** The label pulses while the stocks are read. */
  stocksLoading?: boolean;
}

/** The Stable / Stocks switch of the Dashboard and Explore. */
const AssetTabs = ({ selected, onSelect, stocksLabel = 'Stocks', stocksDisabled, stocksLoading }: AssetTabsProps) => (
  <div role='tablist' className='flex gap-2 p-2'>
    <button type='button' role='tab' aria-selected={selected === 'stable'} className={tabStyle({ selected: selected === 'stable' })}
      onClick={() => onSelect('stable')}>
      Stable
    </button>
    <button type='button' role='tab' aria-selected={selected === 'stocks'} className={tabStyle({ selected: selected === 'stocks' })}
      disabled={stocksDisabled} aria-busy={stocksLoading || undefined} onClick={() => onSelect('stocks')}>
      <span className={stocksLoading ? `inline-block ${pulse}` : undefined}>{stocksLabel}</span>
    </button>
  </div>
)

export default AssetTabs
