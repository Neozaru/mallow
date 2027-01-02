/** How a tokenized stock is drawn, on the Dashboard and in Explore. */
import { useState } from 'react'
import { STOCK_CHAIN_NAMES, type StockIssuer, type StockPrice, type StockVersion } from '@/lib/stocks'
import { ChainIcon, chainIcons, PlatformIcon, platformIcons, showPlaceholder, TokenWrapper } from './Logos'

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
  stock: { name: string; symbol: string; ticker: string; logo: string | null } & Pick<StockVersion, 'issuer' | 'chainId'>;
  brokenLogos: ReadonlySet<string>;
  onBrokenLogo: (url: string) => void;
}

const ISSUER_NAMES: Record<StockIssuer, string> = { xstocks: 'xStocks', coinbase: 'Coinbase', backed: 'Backed' }

/**
 * The first cell of a stock's row: logo, name and symbol, drawn like a yield row. The issuer's badge on the logo and the
 * chain's logo after the name tell apart the same stock from two issuers (ADR 0019).
 */
export function StockName({ stock: { name, symbol, ticker, logo, issuer, chainId }, brokenLogos, onBrokenLogo }: StockNameProps) {
  const issuerName = ISSUER_NAMES[issuer]
  const chainName = STOCK_CHAIN_NAMES[chainId]
  return <div className='flex items-center gap-3'>
    <TokenWrapper className='flex-none'>
      <StockLogo src={logo && !brokenLogos.has(logo) ? logo : null} ticker={ticker} onError={() => logo && onBrokenLogo(logo)} />
      <PlatformIcon src={platformIcons[issuer]} alt={issuerName} title={issuerName} onError={showPlaceholder} />
    </TokenWrapper>
    {/* `w-0`: a long name is cut, instead of widening its column or wrapping. */}
    <div className='w-0 flex-1'>
      <div className='flex'>
        <div className='truncate' title={name}>{name}</div>
        {/* `flex-none`: a long name is cut, never the chain's logo. */}
        <ChainIcon className='flex-none' src={chainIcons[chainId]} alt={chainName} title={chainName} onError={showPlaceholder} />
      </div>
      <div className='truncate text-[13px] text-grayTxt'>{symbol}</div>
    </div>
  </div>
}

/** In front of a price or a change that isn't the market's for this token (ADR 0025, 0026). */
function NotMarketMark({ title }: { title: string }) {
  return <abbr title={title} className='text-grayTxt no-underline'>*</abbr>
}

/** In front of a price that is the issuer's quote, or the backup. */
function PriceMark({ priceSource }: Pick<StockPrice, 'priceSource'>) {
  if (priceSource === 'issuer') return <NotMarketMark title='issuer price' />
  if (priceSource === 'coingecko') return <NotMarketMark title='CoinGecko price' />
  return null
}

/** A token's 24h change, marked when it is the backup's. */
function StockChange({ change24h, changeFromBackup }: Pick<StockPrice, 'change24h' | 'changeFromBackup'>) {
  return <>
    {changeFromBackup && <NotMarketMark title='24h change from CoinGecko' />}
    {formatPercent(change24h)}
  </>
}

type StockPriceCellProps = Pick<StockPrice, 'priceSource' | 'change24h' | 'changeFromBackup'> & { text: string }

/** The price cell of a stock's row, on both pages: the price (`text`), with its 24h change below it. */
export function StockPriceCell({ text, priceSource, change24h, changeFromBackup }: StockPriceCellProps) {
  return <div className='flex flex-col'>
    <span>
      <PriceMark priceSource={priceSource} />
      {text}
    </span>
    <span className={`text-[13px] ${changeColor(change24h)}`}>
      <StockChange change24h={change24h} changeFromBackup={changeFromBackup} />
    </span>
  </div>
}

/**
 * Under a table of stocks: what its prices are. `quotes`: the ones shown. `hasUncounted`: a row is left out of the 24h
 * total.
 */
export function StockPriceNotes({ quotes, hasUncounted = false }: { quotes: StockPrice[]; hasUncounted?: boolean }) {
  const usesCoinGecko = quotes.some(quote => quote.priceSource === 'coingecko' || quote.changeFromBackup)
  const hasMark = usesCoinGecko || quotes.some(quote => quote.priceSource === 'issuer')
  const notes = [
    hasMark && '* not a market price of this token: the issuer\'s quote, or CoinGecko\'s price or 24h change of the stock.',
    hasUncounted && '—: not in the 24h total.',
  ].filter(Boolean)
  return <>
    {notes.length > 0 && <p className='px-3 pt-3 text-center text-sm text-grayTxt'>{notes.join(' ')}</p>}
    <p className='p-3 text-center text-sm text-grayTxt'>
      Prices can differ from the stock market, mostly when it is closed.
      {/* The attribution CoinGecko's terms ask for. */}
      {usesCoinGecko && <> <a href='https://www.coingecko.com/en/api' target='_blank' rel='noreferrer' className='underline'>
        Powered by CoinGecko
      </a></>}
    </p>
  </>
}
