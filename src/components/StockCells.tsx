/** How a tokenized stock is drawn, on the Dashboard and in Explore. */
import { useState } from 'react'
import { STOCK_CHAIN_NAMES, type StockIssuer, type StockPrice, type StockVersion } from '@/lib/stocks'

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
  /** A third line: who issued the token, and on which chain. */
  origin?: string;
  brokenLogos: ReadonlySet<string>;
  onBrokenLogo: (url: string) => void;
}

const ISSUER_NAMES: Record<StockIssuer, string> = { xstocks: 'xStocks', coinbase: 'Coinbase', backed: 'Backed' }

/** "Coinbase · Base": tells apart the same stock from two issuers (ADR 0019). */
export const stockOrigin = ({ issuer, chainId }: Pick<StockVersion, 'issuer' | 'chainId'>) =>
  `${ISSUER_NAMES[issuer]} · ${STOCK_CHAIN_NAMES[chainId]}`

/** The first cell of a stock's row: logo, name, symbol and, if given, its origin. */
export function StockName({ stock: { name, symbol, ticker, logo }, origin, brokenLogos, onBrokenLogo }: StockNameProps) {
  return <div className='flex items-center gap-3'>
    <StockLogo src={logo && !brokenLogos.has(logo) ? logo : null} ticker={ticker} onError={() => logo && onBrokenLogo(logo)} />
    {/* `w-0`: a long name is cut, instead of widening its column or wrapping. */}
    <div className='w-0 flex-1'>
      <div className='truncate' title={name}>{name}</div>
      <div className='truncate text-[13px] text-grayTxt'>{symbol}</div>
      {origin && <div className='truncate text-[11px] text-grayTxt' title={origin}>{origin}</div>}
    </div>
  </div>
}

/** In front of a price or a change that isn't the market's for this token (ADR 0025). */
function NotMarketMark({ title }: { title: string }) {
  return <abbr title={title} className='text-grayTxt no-underline'>*</abbr>
}

export const IssuerPriceMark = () => <NotMarketMark title='issuer price' />

/** A token's 24h change, marked when it is the one of the xStock of the same share. */
export function StockChange({ change24h, changeFromXStock }: Pick<StockPrice, 'change24h' | 'changeFromXStock'>) {
  return <>
    {changeFromXStock && <NotMarketMark title='change of the xStock of the same share' />}
    {formatPercent(change24h)}
  </>
}

/**
 * Under a table of stocks: what its prices are. `hasMark`: a `*` is shown. `hasUncounted`: a row is left out of the 24h
 * total.
 */
export function StockPriceNotes({ hasMark, hasUncounted = false }: { hasMark: boolean; hasUncounted?: boolean }) {
  const notes = [
    hasMark && '* not a market price of this token: the issuer\'s quote, or the change of the xStock of the same share.',
    hasUncounted && '—: not in the 24h total.',
  ].filter(Boolean)
  return <>
    {notes.length > 0 && <p className='px-3 pt-3 text-center text-sm text-grayTxt'>{notes.join(' ')}</p>}
    <p className='p-3 text-center text-sm text-grayTxt'>
      Prices can differ from the stock market, mostly when it is closed.
    </p>
  </>
}
