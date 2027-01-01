import { tv } from 'tailwind-variants'
import { pulse } from './Placeholder'

// Text tabs on a thin line. The selected one has a thicker line and is bold, not only whiter. Hover and press only show
// on a tab that can be clicked.
const tabStyle = tv({
  base: 'flex-1 min-h-11 -mb-px border-b-[3px] text-base cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed',
  variants: {
    selected: {
      true: 'border-white font-bold text-white',
      false: 'border-transparent font-medium text-white/70 enabled:hover:text-white enabled:active:bg-white/10 disabled:text-white/40 aria-busy:text-white/60',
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

/** The Stable / Stocks tabs of the Dashboard and Explore. */
const AssetTabs = ({ selected, onSelect, stocksLabel = 'Stocks', stocksDisabled, stocksLoading }: AssetTabsProps) => (
  <div role='tablist' className='flex border-b border-white/20 px-2'>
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
