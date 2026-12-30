/** What shows while data loads: gray shapes, softly pulsing, where the content will appear. */

/** No animation for who asked the system for less motion. */
export const pulse = 'animate-pulse motion-reduce:animate-none'

/** One gray shape, sized by `className`. A screen reader skips it: `LoadingStatus` speaks for it. */
const Placeholder = ({ className }: { className: string }) => (
  <span aria-hidden data-testid='placeholder' className={`inline-block max-w-full rounded bg-[#b4b0c4]/20 align-middle ${pulse} ${className}`} />
)

export default Placeholder

/** The loading state of a page: announces "Loading" once, for all its placeholders. The tests wait for it to go. */
export const LoadingStatus = ({ children }: { children: React.ReactNode }) => (
  <div role='status' data-testid='loading'>
    <span className='sr-only'>Loading</span>
    <div aria-hidden>{children}</div>
  </div>
)

/** The lines of a table cell, each as high as the text it stands for: 16px, 13px, 11px. */
const LINES = [
  { box: 'h-6', bar: 'h-4' },
  { box: 'h-[19.5px]', bar: 'h-3' },
  { box: 'h-[16.5px]', bar: 'h-2.5' },
]

const Lines = ({ count, widths, alignRight }: { count: number; widths: string[]; alignRight?: boolean }) => (
  <div className={`flex flex-col ${alignRight ? 'items-end' : 'items-start'}`}>
    {LINES.slice(0, count).map(({ box, bar }, i) => <div key={box} className={`flex max-w-full items-center ${box}`}>
      <Placeholder className={`${bar} ${widths[i]}`} />
    </div>)}
  </div>
)

export type PlaceholderColumn = { header: string; lines: number; alignRight?: boolean }

type TablePlaceholderProps = {
  /** Header of the first column, the one with a logo. */
  name: string;
  nameLines?: number;
  /** The other columns. */
  columns: PlaceholderColumn[];
}

// The look of `MallowTable`, in Tailwind: the server renders Explore's placeholders, and styled-components styles
// only reach the page with its JavaScript.
const ROW = 'flex p-[10px]'
const CELL = 'flex-1 p-[5px] whitespace-nowrap first:flex-[2]'
const BORDER = 'border-[rgb(50,15,105)]'

/** A few rows shaped like those of `MallowTable`: a logo and its lines, then the amounts. */
export const TablePlaceholder = ({ name, nameLines = 2, columns }: TablePlaceholderProps) => (
  <div className={`flex flex-col rounded-lg border ${BORDER}`}>
    <div className={`${ROW} font-bold text-white`}>
      <div className={CELL}>{name}</div>
      {columns.map(({ header }) => <div key={header} className={`${CELL} last:text-right`}>{header}</div>)}
    </div>
    {[0, 1, 2, 3].map(row => <div key={row} className={`${ROW} border-b last:border-b-0 ${BORDER}`}>
      <div className={CELL}>
        <div className='flex items-center gap-3'>
          <Placeholder className='h-8 w-8 flex-none rounded-full' />
          <Lines count={nameLines} widths={['w-20', 'w-14', 'w-24']} />
        </div>
      </div>
      {columns.map(({ header, lines, alignRight }) => <div key={header} className={CELL}>
        <Lines count={lines} widths={['w-14', 'w-10', 'w-12']} alignRight={alignRight} />
      </div>)}
    </div>)}
  </div>
)
