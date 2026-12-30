import { tv } from 'tailwind-variants'
import { pulse } from './Placeholder'

// Both look like buttons; the selected one also differs by its weight, not only by its colors. Hover and press only
// show on a tab that can be clicked.
const tabStyle = tv({
  base: 'flex-1 rounded p-2 text-base border cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-40',
  variants: {
    selected: {
      true: 'bg-[#8d54b2] border-primary font-bold text-white enabled:hover:bg-[#8049a3] enabled:active:bg-[#6d3f8b]',
      false: 'bg-widgetBg border-[#8d54b2] font-medium text-white/80 enabled:hover:bg-[#8d54b2]/40 enabled:hover:text-white enabled:active:bg-[#8d54b2]/70 disabled:border-transparent',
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
