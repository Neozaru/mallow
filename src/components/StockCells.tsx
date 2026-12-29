/** How a tokenized stock is drawn, on the Dashboard and in Explore. */
import { useState } from 'react'

export const sign = (value: number) => value > 0 ? '+' : value < 0 ? '−' : ''

export const changeColor = (value: number | null) => !value ? 'text-grayTxt' : value > 0 ? 'text-[#34d399]' : 'text-error'

/** `ratio`: a decimal fraction. */
export const formatPercent = (ratio: number | null) => ratio === null ? '—' : `${sign(ratio)}${Math.abs(ratio * 100).toFixed(2)}%`

/** Logos that failed to load. Kept by the table's owner: the cells can be mounted again on a render. */
export function useBrokenLogos() {
  const [brokenLogos, setBrokenLogos] = useState<ReadonlySet<string>>(new Set())
  const onBrokenLogo = (url: string) => setBrokenLogos(broken => new Set(broken).add(url))
  return { brokenLogos, onBrokenLogo }
}

type StockLogoProps = { src: string | null; ticker: string; onError: () => void }

/** Sized and shaped like the token logos of the Stable tab. Without a logo, or a broken one: the ticker's first letter. */
function StockLogo({ src, ticker, onError }: StockLogoProps) {
  if (!src) {
    return <span aria-hidden data-testid='stock-logo-placeholder'
      className='flex h-8 w-8 flex-none items-center justify-center rounded-full bg-[rgb(50,15,105)] text-sm text-[#b4b0c4]'>
      {ticker.charAt(0)}
    </span>
  }
  // Decorative: the name is next to it. No referrer: the issuer needn't know which site asks.
  return <img src={src} alt='' referrerPolicy='no-referrer' onError={onError} className='h-8 w-8 flex-none rounded-full object-cover' />
}

type StockNameProps = {
  stock: { name: string; symbol: string; ticker: string; logo: string | null };
  brokenLogos: ReadonlySet<string>;
  onBrokenLogo: (url: string) => void;
}

/** The first cell of a stock's row: logo, name and symbol. */
export function StockName({ stock: { name, symbol, ticker, logo }, brokenLogos, onBrokenLogo }: StockNameProps) {
  return <div className='flex items-center gap-3'>
    <StockLogo src={logo && !brokenLogos.has(logo) ? logo : null} ticker={ticker} onError={() => logo && onBrokenLogo(logo)} />
    {/* `w-0`: a long name is cut, instead of widening its column or taking a third line. */}
    <div className='w-0 flex-1'>
      <div className='truncate' title={name}>{name}</div>
      <div className='truncate text-[13px] text-grayTxt'>{symbol}</div>
    </div>
  </div>
}

export function IssuerPriceMark() {
  return <abbr title='issuer price' className='text-grayTxt no-underline'>*</abbr>
}

/** Under a table of stocks: what its prices are. */
export function StockPriceNotes({ hasIssuerPrice }: { hasIssuerPrice: boolean }) {
  return <>
    {hasIssuerPrice && <p className='px-3 pt-3 text-center text-sm text-grayTxt'>* issuer price</p>}
    <p className='p-3 text-center text-sm text-grayTxt'>
      On-chain prices. They can differ from the stock market, mostly when it is closed.
    </p>
  </>
}
