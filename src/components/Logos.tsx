/** The platform (or stock issuer) badge and the chain logo, shared by the yield rows and the stock rows. */
import { networkLogo } from '@/utils/logosUtils';
import styled from 'styled-components';
import { arbitrum, avalanche, base, bsc, gnosis, linea, mainnet, monad, optimism, plasma, polygon, scroll, sei, sonic, zksync } from 'viem/chains';

export const platformIcons = {
  coinbase: "https://assets.coingecko.com/markets/images/23/large/Coinbase_Coin_Primary.png",
  binance: "logos/platforms/binance.png",
  kraken: "https://assets.coingecko.com/markets/images/29/large/kraken.jpg",
  bitstamp: "https://assets.coingecko.com/markets/images/9/large/bitstamp.jpg",
  okx: "https://assets.coingecko.com/markets/images/96/large/WeChat_Image_20220117220452.png",
  aave: "/logos/platforms/aave.png",
  morpho: "https://assets.coingecko.com/coins/images/29837/standard/Morpho-token-icon.png",
  beefy: "https://assets.coingecko.com/coins/images/12704/standard/bifi.png",
  dsr: "https://pbs.twimg.com/profile_images/1828469202753122304/i8YRkB4A_400x400.jpg",
  ssr: "https://pbs.twimg.com/profile_images/1828469202753122304/i8YRkB4A_400x400.jpg",
  pendle: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcT-dQOIOQMdZqULJmTErCR_UY-loP626kk_EA&s',
  spark: "https://coin-images.coingecko.com/coins/images/38637/large/Spark-Logomark-RGB.png",
  fluid: "https://coin-images.coingecko.com/coins/images/14688/large/Frame_1686566116_%281%29_%281%29.png",
  metamask: "https://raw.githubusercontent.com/MetaMask/metamask-extension/main/app/images/icon-128.png",
  spiko: "https://coin-images.coingecko.com/coins/images/39666/large/USTB.png",
  superstate: "https://github.com/superstateinc.png",
  etherfi: "https://github.com/etherfi-protocol.png",
  kamino: "https://coin-images.coingecko.com/coins/images/35801/large/Kamino_200x200.png",
  jupiter: "https://coin-images.coingecko.com/coins/images/34188/large/jup.png",
  // Stock issuers. Each file names its source: https://xstocks.fi/favicon.svg and the logo of https://backed.fi/
  xstocks: "/logos/platforms/xstocks.svg",
  backed: "/logos/platforms/backed.svg",
}

export const chainIcons = {
  [mainnet.id]: networkLogo('ethereum.svg'),
  [bsc.id]: networkLogo('bnb.png'),
  [polygon.id]:networkLogo('polygon.png'),
  [gnosis.id]: networkLogo('gnosis.png'),
  [optimism.id]: networkLogo('op.png'),
  [arbitrum.id]: networkLogo('arbitrum.png'),
  [zksync.id]: networkLogo('zksync.png'),
  [scroll.id]: networkLogo('scroll.svg'),
  [base.id]: networkLogo('base.png'),
  [sonic.id]: networkLogo('sonic.png'),
  [avalanche.id]: networkLogo('avalanche.png'),
  [linea.id]: networkLogo('linea.png'),
  [sei.id]: networkLogo('sei.png'),
  [plasma.id]: networkLogo('plasma.png'),
  [monad.id]: "https://coin-images.coingecko.com/coins/images/38927/large/mon.png",
  solana: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
}

// Shown in place of an icon that fails to load: a plain grey disc.
const BROKEN_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="16" fill="#6b6880"/></svg>')}`

export function showPlaceholder({ currentTarget }: React.SyntheticEvent<HTMLImageElement>) {
  if (currentTarget.src !== BROKEN_ICON) currentTarget.src = BROKEN_ICON
}

/** Holds a 32px logo and its badge. */
export const TokenWrapper = styled.div`
  position: relative;
  width: 32px;
  height: 32px;
`;

export const ChainIcon = styled.img`
  width: 16px;
  height: 16px;
  margin-left: 8px;
  border-radius: 4px;
  object-fit: cover;
  align-self: center;
`;

export const PlatformIcon = styled.img`
  position: absolute;
  top: -4px;
  right: -4px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2px solid white;
  object-fit: cover;
  background-color: white;
`;
