import getChainName from '@/utils/getChainName';
import { networkLogo, tokenLogo } from '@/utils/logosUtils';
import Link from 'next/link';
import { FiArrowUpRight } from 'react-icons/fi';
import styled from 'styled-components';
import { arbitrum, avalanche, base, bsc, gnosis, linea, mainnet, monad, optimism, plasma, polygon, scroll, sei, sonic, zksync } from 'viem/chains';

const platformIcons = {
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
}

// TODO: Proper icons based on underlying asset
const tokenIcons = {
  USDC: tokenLogo('usdc.png'),
  JPYC: tokenLogo('jpyc.png'),
  aUSDC: tokenLogo('usdc.png'),
  USDT: tokenLogo('usdt.png'),
  USDt: tokenLogo('usdt.png'),
  USDT0: tokenLogo('usdt0.png'),
  'USD₮0': tokenLogo('usdt0.png'),
  aUSDT0: tokenLogo('usdt0.png'),
  'aUSD₮0': tokenLogo('usdt0.png'),
  ptaUSDT0: tokenLogo('usdt0.png'),
  ptaUSDC: tokenLogo('usdc.png'),
  ptstkaUSDC: tokenLogo('usdc.png'),
  stkaUSDC: tokenLogo('usdc.png'),
  ptstkaUSDT: tokenLogo('usdt.png'),
  stkaUSDT: tokenLogo('usdt.png'),
  stkaGHO: tokenLogo('gho.png'),
  aUSDT: tokenLogo('usdt.png'),
  aUSDS: tokenLogo('usds.png'),
  ptaUSDS: tokenLogo('usds.png'),
  ptUSDS: tokenLogo('usds.png'),
  DAI: tokenLogo('dai.png'),
  xDAI: tokenLogo('dai.png'),
  sDAI: tokenLogo('sdai.png'),
  WXDAI: tokenLogo('dai.png'),
  EURC: tokenLogo('eurc.webp'),
  EURe: tokenLogo('eure.svg'),
  USDS: tokenLogo('usds.png'),
  GHO: tokenLogo('gho.png'),
  aGHO: tokenLogo('gho.png'),
  stkGHO: tokenLogo('gho.png'),
  // https://github.com/MetaMask/metamask-mobile/blob/59cf97bffa83d3093fbbffcd538cab1cc5f34f2d/app/images/musd-icon-2x.png
  mUSD: tokenLogo('musd.png'),
  USTBL: "https://coin-images.coingecko.com/coins/images/39666/large/USTB.png",
  USTB: "https://coin-images.coingecko.com/coins/images/35012/large/Invesco_icon_lg.png",
  PYUSD: "https://coin-images.coingecko.com/coins/images/31212/large/PYUSD_Token_Logo_2x.png",
  USDG: "https://coin-images.coingecko.com/coins/images/51281/large/GDN_USDG_Token_200x200.png",
  JupUSD: "https://coin-images.coingecko.com/coins/images/70636/large/icon.png",

}

const chainIcons = {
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

const platformNames = {
  coinbase: "Coinbase",
  binance: "Binance",
  kraken: "Kraken",
  bitstamp: "Bitstamp",
  okx: "OKX EEA",
  aave: "Aave",
  morpho: "Morpho",
  beefy: "Beefy",
  dsr: "DSR",
  ssr: "Sky Savings",
  pendle: "Pendle",
  spark: "Spark",
  fluid: "Fluid",
  metamask: "MetaMask",
  spiko: "Spiko",
  superstate: "Superstate",
  etherfi: "ether.fi",
  kamino: "Kamino",
  jupiter: "Jupiter",
}

// Shown in place of an icon that fails to load: a plain grey disc.
const BROKEN_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="16" fill="#6b6880"/></svg>')}`

function showPlaceholder({ currentTarget }: React.SyntheticEvent<HTMLImageElement>) {
  if (currentTarget.src !== BROKEN_ICON) currentTarget.src = BROKEN_ICON
}

const PlatformWrapper = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
`;

const TokenWrapper = styled.div`
  position: relative;
  width: 32px;
  height: 32px;
`;

const TokenIcon = styled.img`
  width: 100%;
  height: 100%;
  border-radius: 50%;
  object-fit: cover;
`;

// Behind a logo that isn't round, so that it is a disc like the others in a group. The colour of the logo itself.
const groupedIconDiscs: Record<string, string> = {
  USDT: '#50af95',
}

// Three logos in the space of one token icon, fanned around the platform badge (top right): top left, bottom left,
// bottom right. They overlap a little, each with a ring of the page's colour around it.
const TokenGroup = styled.span`
  display: block;
  position: relative;
  width: 100%;
  height: 100%;
`;

const GroupedTokenIcon = styled.img`
  position: absolute;
  box-sizing: border-box;
  width: 19px; // a 16px logo and its ring
  height: 19px;
  border: 1.5px solid var(--background);
  border-radius: 50%;
  background-clip: padding-box;
  object-fit: contain;

  &:nth-child(1) { top: -1px; left: -2px; }
  &:nth-child(2) { top: 14px; left: -1px; }
  &:nth-child(3) { top: 15px; left: 14px; }
`;

const ChainIcon = styled.img`
  width: 16px;
  height: 16px;
  margin-left: 8px;
  border-radius: 4px;
  object-fit: cover;
  align-self: center;
`;

const PlatformIcon = styled.img`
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

const PlatformInfo = styled.div`
  display: flex;
  flex-direction: column;
`;

const PlatformName = styled.div`
  font-size: 16px;
  font-weight: bold;
  color: white;
`;

const PoolName = styled.div`
  font-size: 13px;
  color: #b4b0c4;
  display: flex;
  align-items: center;
`;

const PoolNameText = styled.span`
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;

  @media (max-width: 431px) {
    display: inline-block;
    max-width: 15ch;
  }

  @media (max-width: 400px) {
    display: inline-block;
    max-width: 13ch;
  }

  min-width: 0;
  flex: 0 1 auto;
  margin-right: 5px;
`

const PlatformNameWrapper = styled.div`
  display: flex;
  flex-direction: row;
`;

const ExternalLinkWrapper = styled.span`
  display: flex;
  flex: none;
`

interface PlatformParameters {
  symbol: string;
  type: string | undefined;
  poolName: string;
  chainId?: ChainIdAny;
  link?: string;
  platform?: string;
  iconTokens?: IconTokens; // shown together instead of the symbol's icon
}

function ExternalLink({ href }) {
  return (
    <Link href={href} target="_blank" rel="noopener noreferrer" aria-label="Open pool page">
      {/* SVG, not the "↗" character: iOS can draw that one as a colour emoji */}
      <FiArrowUpRight size="1.2em" aria-hidden="true" />
    </Link>
  )
}

const PlatformDisplay = (params: PlatformParameters) => {
  const { link, platform, symbol, poolName, chainId, type, iconTokens } = params
  const isSpot = platform === 'spot'
  const isManual = type === 'manual'
  const platformIconUrl = platform && platformIcons[platform] || `https://placehold.co/32x32?text=${platform}`;
  const tokenIconUrl = tokenIcons[symbol.split('.')[0]] || `https://placehold.co/32x32?text=${symbol}`;
  const platformName = isManual ? symbol : platform && platformNames[platform] || platform || 'Unknown Platform';
  const chainName = chainId ? getChainName(chainId) : ''
  const chainIconUrl = chainId
    ? chainIcons[chainId] || `https://placehold.co/12x12?text=${chainName}`
    : undefined

  return (
    <PlatformWrapper>
        <TokenWrapper>
          {iconTokens
            ? <TokenGroup role="img" aria-label={`${iconTokens[0]}, ${iconTokens[1]} and ${iconTokens[2]}`}>
                {iconTokens.map(token => <GroupedTokenIcon key={token} src={tokenIcons[token]} alt="" style={{ backgroundColor: groupedIconDiscs[token] }} onError={showPlaceholder} />)}
              </TokenGroup>
            : <TokenIcon src={tokenIconUrl} alt={symbol} onError={showPlaceholder} />}
          {!isSpot && <PlatformIcon src={platformIconUrl} alt={platform} onError={showPlaceholder} />}
        </TokenWrapper>
        <PlatformInfo>
          <PlatformNameWrapper>
            <PlatformName>{isSpot ? symbol : platformName}</PlatformName>
            {chainIconUrl && <ChainIcon src={chainIconUrl} alt={chainName} onError={showPlaceholder} />}
          </PlatformNameWrapper>
          <PoolName>
            <PoolNameText>{poolName || 'Spot'}</PoolNameText>
            {link && <ExternalLinkWrapper><ExternalLink href={link}/></ExternalLinkWrapper>}
          </PoolName>
        </PlatformInfo>
    </PlatformWrapper>
  );
};
export default PlatformDisplay
