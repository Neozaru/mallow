# jupiter-lend

- **Date:** 2026-12-28. **Issue:** https://github.com/Neozaru/mallow/issues/94 (ADR 0016).
- **What it is:** Jupiter Lend Earn on Solana: deposit a stablecoin, hold a jlToken. USDC, USDT, USDS, USDG, EURC, JupUSD.
- **Data:** `GET https://api.jup.ag/lend/v1/earn/tokens` ([docs](https://developers.jup.ag/docs/lend/earn/api)). No key:
  30 requests/min ([limits](https://developers.jup.ag/docs/portal/rate-limits)); results are cached 10 min.
  `totalRate` (supply + rewards, basis points) is read as an APR and compounded (ADR 0016, question 1), as
  [DefiLlama does](https://github.com/DefiLlama/yield-server/blob/master/src/adaptors/jupiter-lend/index.js).
  `rateToPrincipal` = `convertToAssets` (raw underlying for one whole jlToken).
- **Addresses** (Solana): jlToken and underlying mints in `src/adapters/jupiter-lend/index.ts`, from the API above.
  jlToken decimals: from the API, checked with `getTokenSupply` by the contract test.
- **Row link:** `https://jup.ag/lend/earn` ([docs](https://docs.jup.ag/user-docs/earn/lend/guides/using-earn)).
- **Positions** (Dashboard): the jlTokens a wallet holds (`getTokenAccountsByOwner`, `/api/solana/balances`) × `rateToPrincipal`.
- **Risk:** H until its collateral is reviewed: Earn and Borrow [share one pool](https://developers.jup.ag/docs/lend/liquidity).
- **Known limits:** USDGO is left out until the token is reviewed. The docs ask
  for a key, which calls work without today. The APR reading is not confirmed by Jupiter.
