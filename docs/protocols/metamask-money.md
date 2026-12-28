# MetaMask Money Account (`metamask-money`)

- **Date**: 2026-12-25. **Issue**: https://github.com/Neozaru/mallow/issues/58
- **What it is**: MetaMask Mobile's Money Account: mUSD deposited in a Veda BoringVault (`vmUSD`) on Monad, curated by Steakhouse, lent on Aave and Morpho ([announcement](https://metamask.com/news/introducing-metamask-money-account)).
- **Data source**: on-chain only, Monad (143). APY = accountant `getRate` growth over the last 7 days, compounded yearly (trailing, not MetaMask's advertised rate).
  - Vault `0x1C8a336051D2024E318A229d01F9F6CF96efD316`: [indexer](https://github.com/enviodev/metamask-money-account-indexer), [Monad registry](https://github.com/monad-crypto/protocols/blob/main/mainnet/metamask.jsonc)
  - Accountant `0x98A45D90E81849a5743241d3ff765F9Fd788206a`, mUSD `0xacA92E438df0B2401fF60dA7E4337B687a2435DA`: [indexer](https://github.com/enviodev/metamask-money-account-indexer) (live `vault()` and `base()` of the accountant match)
  - RPC `https://rpc2.monad.xyz`, which keeps past state: [network info](https://docs.monad.xyz/developer-essentials/network-information), [historical data](https://docs.monad.xyz/developer-essentials/historical-data)
- **Rewards**: what the share price holds is counted, anything paid outside it is not. On 2026-12-25 it grew ~5.3 % a year while most of the vault sat in Aave at ~2.7 % APR, so it likely includes partner rewards. The advertised boost ("up to 6 %" until January 2027) is not visible in full.
- **Risk**: medium (2). Veda contracts and off-chain share price updates, Steakhouse's allocation choices, Aave / Morpho lending; [availability varies by region](https://metamask.com/news/introducing-metamask-money-account).
- **Separate address**: the Money Account can have its own address, not the main MetaMask one (reported by neozaru, not verified; [MetaMask support](https://support.metamask.com/trade/money-account/) says none is shown in the app). The balance appears once that address is in the portfolio; mallow doesn't derive it.
- **Known limits**: how fees and each reward source enter the share price was not verified. Idle mUSD outside the vault is not shown. If Veda moves the vault to a new accountant, the address here must change.
