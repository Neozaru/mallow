/**
 * Backed's stock bTokens (issue #116), being replaced by xStocks: a fixed list, as no new one is expected. Every address
 * is from the issuer's own public API, `https://api.xstocks.fi/api/v2/public/assets/<symbol>` (`deployments`:
 * `address`, `wrapperAddress`), read 2026-12-29. `yarn test:adapters` compares it with the live answers. Its bond and
 * treasury tokens are left out. All have 18 decimals (read on chain).
 */
import { arbitrum, avalanche, base, gnosis, mainnet, polygon, sonic } from 'viem/chains'
import mallowConfig from '@/mallow.config'
import type { BackedStockVersion, Stock } from '@/lib/stocks'

type Product = {
  symbol: string;
  name: string;
  /** Of the underlying share or fund: ticker and ISIN. */
  ticker: string;
  isin: string;
  /** The xStock of the same ISIN (`/public/assets/<symbol>x`), null when the issuer lists none. */
  replacedBy: string | null;
  address: EvmAddressInternal;
  chains: number[];
  /** Chains with another address than `address`. */
  otherAddresses?: Record<number, EvmAddressInternal>;
  /** The wrapped token (`w` + symbol), an ERC-4626 vault of the bToken. */
  wrapper?: { address: EvmAddressInternal; chains: number[] };
}

const ALL = [mainnet.id, base.id, arbitrum.id, gnosis.id, polygon.id, avalanche.id, sonic.id]
const NOT_SONIC = ALL.filter(id => id !== sonic.id)

const PRODUCTS: Product[] = [
  {
    symbol: 'bCOIN', name: 'Coinbase Global', ticker: 'COIN', isin: 'US19260Q1076', replacedBy: 'COINx',
    address: '0xbbcb0356bb9e6b3faa5cbf9e5f36185d53403ac9', chains: ALL,
    wrapper: { address: '0xdec933e2392ad908263e70a386fbf34e703ffe8f', chains: NOT_SONIC },
  },
  {
    symbol: 'bTSLA', name: 'Tesla', ticker: 'TSLA', isin: 'US88160R1014', replacedBy: 'TSLAx',
    address: '0x14a5f2872396802c3cc8942a39ab3e4118ee5038', chains: ALL,
    wrapper: {
      address: '0x1f82284c1658ad71c576f7230e6c2dee7901c1fa',
      chains: [mainnet.id, base.id, gnosis.id, polygon.id, avalanche.id],
    },
  },
  {
    symbol: 'bNVDA', name: 'NVIDIA', ticker: 'NVDA', isin: 'US67066G1040', replacedBy: 'NVDAx',
    address: '0xa34c5e0abe843e10461e2c9586ea03e55dbcc495', chains: ALL,
    wrapper: {
      address: '0x7e8101a1c322d394b3961498c7d40d2dfa94c392',
      chains: [mainnet.id, base.id, gnosis.id, polygon.id, avalanche.id],
    },
  },
  {
    symbol: 'bGOOGL', name: 'Alphabet', ticker: 'GOOGL', isin: 'US02079K3059', replacedBy: 'GOOGLx',
    address: '0xebee37aaf2905b7bda7e3b928043862e982e8f32', chains: ALL,
  },
  {
    symbol: 'bMSFT', name: 'Microsoft', ticker: 'MSFT', isin: 'US5949181045', replacedBy: 'MSFTx',
    address: '0x374a457967ba24fd3ae66294cab08244185574b0', chains: ALL,
  },
  {
    symbol: 'bMSTR', name: 'MicroStrategy', ticker: 'MSTR', isin: 'US5949724083', replacedBy: 'MSTRx',
    address: '0xac28c9178acc8ba4a11a29e013a3a2627086e422', chains: ALL,
    wrapper: {
      address: '0x1a4f71b0ff3c22540887bcf83b50054a213c673d',
      chains: [mainnet.id, base.id, gnosis.id, polygon.id, avalanche.id],
    },
  },
  {
    symbol: 'bGME', name: 'GameStop', ticker: 'GME', isin: 'US36467W1099', replacedBy: 'GMEx',
    address: '0x7212088a11b4d8f6fc90fbb3dfe793b45dd72323', chains: ALL,
  },
  {
    symbol: 'bCSPX', name: 'CSPX Core S&P 500', ticker: 'CSPX', isin: 'IE00B5BMR087', replacedBy: null,
    address: '0x1e2c4fb7ede391d116e6b41cd0608260e8801d59', chains: ALL,
    otherAddresses: { [base.id]: '0xc3ce78b037dda1b966d31ec7979d3f3a38571a8e' },
  },
  {
    symbol: 'bNIU', name: 'Niu Technologies', ticker: 'NIU', isin: 'US65481N1000', replacedBy: null,
    address: '0x2f11eeee0bf21e7661a22dbbbb9068f4ad191b86', chains: NOT_SONIC,
  },
]

/** One stock per product, with a version per chain and per token (plain and wrapped). */
export const BACKED_STOCKS: Stock[] = PRODUCTS.map(
  ({ symbol, name, ticker, isin, replacedBy, address, chains, otherAddresses, wrapper }) => {
    const common = {
      issuer: 'backed' as const,
      decimals: 18,
      quoteSymbol: symbol,
      replacedBy,
      // The `logo` of its xStock: the issuer's own `logo` of the bTokens answers 403, except bGME's (2026-12-29).
      logo: replacedBy && `https://${mallowConfig.stockIssuers.xstocks.logoHost}/logos/tokens/${replacedBy}.png`,
    }
    const versions: BackedStockVersion[] = [
      ...chains.map(chainId => ({
        ...common, chainId, address: otherAddresses?.[chainId] ?? address, shares: 'rebasing' as const, symbol,
      })),
      ...(wrapper?.chains ?? []).map(chainId => ({
        ...common, chainId, address: wrapper!.address, shares: 'erc4626' as const, symbol: `w${symbol}`,
      })),
    ]
    return { isin, ticker, name, versions }
  })
