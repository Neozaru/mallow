# Spiko US T-Bills (`spiko`)

- **Date**: 2026-12-27. **Issue**: https://github.com/Neozaru/mallow/issues/80
- **What it is**: USTBL, a share of Spiko's USD money market fund (US T-bills and cash). It accumulates: its NAV in USD grows. Only allowlisted (KYC) wallets can hold it ([transfers](https://docs.spiko.io/documentation/tokenization/transfers)).
- **Data source**: Spiko's public API, no key ([docs](https://docs.spiko.io/developers/public_api/getting_started), [OpenAPI](https://public-api.spiko.io/v0/docs/openapi.json)): [share class](https://public-api.spiko.io/v0/share-classes/USTBL) (decimals: 5, token addresses) and `https://public-api.spiko.io/v0/net-asset-values/USTBL?startDay=<day>`.
  APY = NAV growth over the last 30 days, compounded yearly, net of fees (on 2026-12-27: 3.92 %, as on [Spiko's page](https://www.spiko.io/spiko-treasury-bills)).
  DefiLlama showed 3.59 % that day. Its [adapter](https://github.com/DefiLlama/yield-server/blob/master/src/adaptors/spiko/index.js) doesn't compound, and counts the days between updates of Spiko's Ethereum feed, not between valuation days. From 2026-11-23 to 2026-12-23 (valuation days), the NAV gives 3.85 % simple and 3.92 % compounded; the rest of the gap is most likely the feed's dates (its past rounds were not read).
- **Contracts** (USTBL token): Ethereum `0xe4880249745eAc5F1eD9d8F7DF844792D560e750` ([deployments](https://github.com/spiko-tech/contracts/blob/main/.cache-1.json)), Arbitrum `0x021289588cd81dC1AC87ea91e91607eEF68303F5` ([deployments](https://github.com/spiko-tech/contracts/blob/main/.cache-42161.json)).
  On Arbitrum, the Ethereum token's address is another contract (and the reverse): don't share addresses between chains.
- **Icon**: CoinGecko ([coin data](https://api.coingecko.com/api/v3/coins/spiko-us-t-bills-money-market-fund)).
- **Risk** ([ADR 0010](../decisions/0010-risk-measurement.md)): low (1), to confirm. Short-dated US government debt ([holdings](https://public-api.spiko.io/v0/fund-assets/?fundId=3133596a-3e13-4a7f-ba6e-34d3744a9a7f)), but it relies on the issuer, its custodian, upgradeable permissioned contracts
  ([source](https://github.com/spiko-tech/contracts), [Trail of Bits, 2023](https://github.com/trailofbits/publications/blob/master/reviews/2023-10-spiko-securityreview.pdf)) and off-chain orders to redeem.
- **Known limits**: not covered: EURSAFO and Spiko's other funds, USTBL on other chains (Base, Polygon, non-EVM). No e2e test wallet. Whether a tracked account is allowlisted is not shown.
  The NAV is Spiko's off-chain figure (it matched the Arbitrum and Ethereum Chainlink oracles on 2026-12-27). Who can upgrade the contracts was not verified.
