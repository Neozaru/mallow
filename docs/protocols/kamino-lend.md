# kamino-lend

- **Date:** 2026-12-28. **Issue:** https://github.com/Neozaru/mallow/issues/94 (ADR 0016).
- **What it is:** lending on Solana. Stablecoin reserves of Kamino Lend's main market: USDC, USDT, PYUSD, USDG, USDS.
- **Data:** `GET https://api.kamino.finance/kamino-market/{market}/reserves/metrics`, no key ([OpenAPI](https://api.kamino.finance/openapi/json)).
  `supplyApy` is an APY, decimal fraction, without token rewards ([SDK `totalSupplyAPY`](https://github.com/Kamino-Finance/klend-sdk/blob/master/src/classes/reserve.ts)).
- **Addresses** (Solana): market `7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF`
  ([`GET /v2/kamino-market`](https://api.kamino.finance/v2/kamino-market), `isPrimary`); reserves and mints in
  `src/adapters/kamino-lend/index.ts`, from the metrics call above. Mint decimals (6): `getTokenSupply`, checked by the contract test.
- **Row link:** `https://kamino.com/borrow/reserve/{market}/{reserve}`, as [DefiLlama builds it](https://github.com/DefiLlama/yield-server/blob/master/src/adaptors/kamino-lend/index.js).
- **Positions** (Dashboard): `GET .../kamino-market/{market}/users/{wallet}/obligations` gives deposits in receipt units, × `tokensPerCToken` of
  [`GET /reserves/{reserve}/stats`](https://api.kamino.finance/openapi/json) = tokens. Checked on 2026-12-29 against the 5 reserve accounts on chain. Debt is not subtracted.
- **Risk:** M for USDC, USDT, USDS (lending market; Solana is M). H for PYUSD and USDG: nobody reviewed the token.
- **Known limits:** other markets and Earn vaults are not listed nor read. The contract test does not call the two position
  endpoints (unit tests on samples). The API documents a rate limit without a number. No receipt token: `poolTokenAddress` is the underlying mint, `poolAddress` the reserve.
