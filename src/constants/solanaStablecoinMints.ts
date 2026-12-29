import { solanaAddress } from '@/lib/solana'

/** Stablecoins read as spot positions of a Solana wallet: mint address (case-sensitive) and its source. */
const solanaStablecoinMints = [
  // https://developers.circle.com/stablecoins/usdc-contract-addresses
  { symbol: 'USDC', mint: solanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v') },
  // https://tether.to/en/supported-protocols/
  { symbol: 'USDT', mint: solanaAddress('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB') },
  // https://developers.skyeco.com/guides/skylink/usds-ethereum-solana-bridge/
  { symbol: 'USDS', mint: solanaAddress('USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA') },
  // https://docs.paxos.com/guides/stablecoin/usdg/mainnet
  { symbol: 'USDG', mint: solanaAddress('2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH') },
  // https://docs.paxos.com/guides/stablecoin/pyusd/mainnet
  { symbol: 'PYUSD', mint: solanaAddress('2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo') },
  // https://developers.circle.com/stablecoins/eurc-contract-addresses
  { symbol: 'EURC', mint: solanaAddress('HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr') },
  // https://docs.jup.ag/user-docs/earn/jupusd
  { symbol: 'JupUSD', mint: solanaAddress('JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD') },
]

export default solanaStablecoinMints
