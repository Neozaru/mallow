# Aave App savings (`aave-app`)

- **Date**: 2026-12-25. **Issue**: https://github.com/Neozaru/mallow/issues/61 (design: [ADR 0009](../decisions/0009-per-account-positions.md))
- **What it is**: savings of the Aave App, held in Aave's Stable Vault on Arbitrum by a smart account with its own address ([disclosures](https://aave.com/legal/app/disclosures), [app](https://aave.com/app)).
- **Data source**: on-chain only, Arbitrum (42161). Vault `ASV-USD` `0x893cd19936E606B6bEaB03580Af4518Ec2BD0599`: [address book](https://github.com/aave-dao/aave-address-book/blob/main/src/ts/StableVaultArbitrum.ts), [explorer](https://arbiscan.io/address/0x893cd19936E606B6bEaB03580Af4518Ec2BD0599), [interface](https://github.com/aave-dao/stable-vault/blob/master/src/interfaces/IStableVault.sol).
  - Balance: `getUserBalance(account)`, in USD with 27 decimals, interest included.
  - APY: `getUserSubVault(account).perSecondRate` (per second, 1e27 = 0 %) compounded over 31 536 000 s. One rate per account.
- **Icon**: the logos of the three stablecoins the vault takes, USDC, USDT and GHO (`getTrustedAssets()` of its asset registry on Arbitrum `0x023bdA72445376AD5F7a8BcC613A5e1e0376441e`, checked 2026-12-31 in [issue #160](https://github.com/Neozaru/mallow/issues/160); [address book](https://github.com/aave-dao/aave-address-book/blob/main/src/ts/StableVaultArbitrum.ts)). The list is fixed in `src/hooks/balances/useAaveAppBalances.ts`: **the icon must change if Aave adds or removes a stablecoin**.
- **Explore**: no row. No public rate tells what a new depositor would get.
- **Separate address**: the balance appears once the smart account's address is in the portfolio (or checked on the Dashboard), not the main wallet's. mallow doesn't derive it.
- **Risk**: medium (2). The rate can be changed, down to 0 %; the vault is cross-chain (bridging delays or failures can delay withdrawals); governed by the Aave DAO ([disclosures](https://aave.com/legal/app/disclosures), [architecture](https://aave.com/docs/vaults/stable-vaults/architecture)).
- **Known limits**: the live contract test reads the vault and its active rates but no position (no real account address in the repo). Rate boosts paid outside the vault, if any, are not counted. Pending withdrawals (IOU tokens) are not shown.
