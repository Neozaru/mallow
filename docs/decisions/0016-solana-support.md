# ADR 0016: Solana in Explore and the Dashboard

- Status: **Proposed**
- Date: 2026-12-28
- Scope: issue #94. Plan only. Read-only: no Solana wallet app, no transaction.

**In plain words**

1. Explore gets Solana stablecoin yields from Kamino Lend and Jupiter Lend. Both answered without a key.
2. You paste a Solana address; its stablecoins and both protocols' positions join the same table and total.
3. A Solana address has its own type, so code written for Ethereum chains refuses it at build time.
4. No new dependency and no new required secret. Saved portfolios keep loading.
5. Two code PRs. The [questions](#questions-for-neozaru) at the end each have a recommendation.

## 1. Chain model

```ts
declare const solanaBrand: unique symbol
type SolanaAddress = string & { readonly [solanaBrand]: true }   // made only by isSolanaAddress()
type EvmOpportunity    = Base & { chainId: number;   poolTokenAddress: EvmAddressInternal; poolAddress: EvmAddressInternal }
type SolanaOpportunity = Base & { chainId: 'solana'; poolTokenAddress: SolanaAddress;      poolAddress: SolanaAddress }
type OnChainAccount = { chainType: 'evm'; address: EvmAddressInternal } | { chainType: 'solana'; address: SolanaAddress }
```

`tsc` (checked on a sample) refuses a `SolanaAddress` where `0x…` is expected and `'solana'` where a `number` chain id
is expected, and narrows the union on `chainId === 'solana'`. EVM hooks take `EvmOpportunity[]` and EVM accounts only.
At run time, `parseAddress` of the EVM routes already refuses a Solana address. Types don't help where code is `any`
(some components): the routes stay the guard.

- `isSolanaAddress`: our own base58 decode to exactly 32 bytes (about 20 lines). No checksum exists, so a typo can be
  another valid, empty address. An `0x…` string is never base58 (`0` is not in the alphabet).
- Solana addresses are **case-sensitive**: `sameAddress` and `balanceKey` lowercase today and must not for Solana.

Rejected: a made-up number for Solana (every `number` function would accept it); `string` addresses everywhere (loses
the check EVM code has now).

## 2. Yields

Called live on 2026-12-28 without a key. Numbers are one moment's.

### Kamino Lend (`https://api.kamino.finance`, [OpenAPI](https://api.kamino.finance/openapi/json))

- `GET /kamino-market/{market}/reserves/metrics`. Main market `7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF` (now named
  "SOL/BTC Market", `isPrimary`, from `GET /v2/kamino-market`).
- **Key:** none needed. **Limits:** the spec says "rate-limited for unauthenticated users", with **no number**; an
  `x-api-key` scheme exists. Answers are cached about 200 s (`cache-control`).
- **Rate:** `supplyApy` is an **APY**, decimal fraction. The SDK compounds the supply APR
  ([`totalSupplyAPY`](https://github.com/Kamino-Finance/klend-sdk/blob/master/src/classes/reserve.ts),
  [`calculateAPYFromAPR`](https://github.com/Kamino-Finance/klend-sdk/blob/master/src/classes/utils.ts)), and DefiLlama
  [reads it as an APY](https://github.com/DefiLlama/yield-server/blob/master/src/adaptors/kamino-lend/index.js).
  Token rewards are not in it (not counted, as for Fluid).

```json
{ "reserve": "D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59", "liquidityToken": "USDC",
  "liquidityTokenMint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "supplyApy": "0.043920943532087975",
  "borrowApy": "0.05932446471386088", "totalSupply": "69557188.564730270806", "totalSupplyUsd": "69540839.147558130956" }
```

v1 lists this market's stablecoin reserves above $1M: USDC, USDT, PYUSD, USDG, USDS. An explicit list, as for Fluid,
with each mint's decimals read on chain (the answer has none).

### Jupiter Lend Earn (`https://api.jup.ag/lend/v1/earn`, [docs](https://developers.jup.ag/docs/lend/earn/api))

- `GET /tokens` (and `GET /positions?users=a,b`).
- **Key:** the docs ask for `x-api-key`; both calls answered 200 **without** one. **Limits**
  ([page](https://developers.jup.ag/docs/portal/rate-limits)): no key 30 requests/min, free key 60/min, 60 s window.
  35 calls in a row got no 429. One call per 10 min fits well within it.
- **Rate:** `supplyRate + rewardsRate = totalRate`, in basis points. **Read as an APR** (question 1): DefiLlama
  [compounds it](https://github.com/DefiLlama/yield-server/blob/master/src/adaptors/jupiter-lend/index.js), and its
  [published figures](https://yields.llama.fi/pools) equal daily compounding of these (USDGO 909 → 9.5147 %, JupUSD
  535 → 5.495 %, USDT 363 → 3.6965 %). But the [SDK doc](https://github.com/jup-ag/jupiter-lend/blob/main/docs/earn/sdk.md)
  calls `supplyRate` a "Supply APY rate".
- `convertToAssets` = raw underlying for one whole jlToken: the `rateToPrincipal`.

```json
{ "address": "9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D", "symbol": "jlUSDC", "decimals": 6,
  "assetAddress": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "asset": { "symbol": "USDC", "decimals": 6 },
  "supplyRate": "408", "rewardsRate": "31", "totalRate": "439", "convertToAssets": "1074706" }
```

v1 keeps the stablecoins: USDC, USDT, USDS, USDG, EURC, JupUSD (USDGO: question 3). Both protocols fit, so no other one
is proposed. PYUSD, USDG, JupUSD (and USDGO) must be added to `constants/stablecoins`.

## 3. Wallets, read-only

**Check, save, remove:** the address fields and `/dashboard/<address>` accept both kinds, and saving and removing work
as for EVM. Positions join the same table and total. The connected wallet stays EVM.

**Saved data.** `onChainAccounts` already has `chainType`, so a Solana wallet is one more entry. Today's storage and
exports load unchanged (no `chainType` = `evm`). One catch: a version older than this, given a saved Solana wallet (a
rollback), fails its whole on-chain balance request and shows a partial total until the wallet is removed.

**Stablecoins and Jupiter** positions are both token balances (jlTokens sit in the wallet), so one read covers both:
JSON-RPC `getTokenAccountsByOwner`, once for each token program (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` and
Token-2022 `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`; sources:
[Token](https://github.com/solana-program/token/blob/main/interface/src/lib.rs),
[Token-2022](https://github.com/solana-program/token-2022/blob/main/README.md)).

- New route `POST /api/solana/balances { accounts, tokens }` (at most 20 accounts, mints validated as addresses),
  `rateLimited(req, res, 'solana-balances', accounts.length)`, 120 accounts/min and a 60 s `lru-cache` in `limits.ts`.
  A failed read is `failure`, shown as a partial total. `/api/balances` doesn't change.
- Plain `fetch` to the RPC. No Solana library.

```json
{ "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "owner": "B3q4P4XSmycvoHLaiEjchsGDafFPhKokvHvNRuW29N1y",
  "tokenAmount": { "amount": "7030552413983", "decimals": 6, "uiAmountString": "7030552.413983" } }
```

A Jupiter position in the API, for comparison (wallet hidden): `21233 × 1.054458 = 22389`, so balance × rate is right.

```json
{ "token": { "symbol": "jlEURC", "decimals": 6, "convertToAssets": "1054458" }, "ownerAddress": "<wallet>",
  "shares": "21233", "underlyingAssets": "22389" }
```

**Kamino** deposits are not in the wallet: they are in an "obligation" account. `GET
/kamino-market/{market}/users/{wallet}/obligations` (one call per wallet for one market; `[]` when none). The spec gives
no response schema. Trimmed live answer:

```json
[{ "obligationAddress": "<hidden>",
   "state": { "deposits": [{ "depositReserve": "H3t6qZ1JkguCNTi9uzVKqQ7dvt2cum4XiXWom6Gn5e5S",
     "depositedAmount": "52151511838", "marketValueSf": "71812224221598006178204" }] },
   "refreshedStats": { "userTotalDeposit": "62287.177615923507502", "userTotalBorrow": "49247.829283987219" } }]
```

- `depositedAmount` is in **receipt units, not tokens**. `marketValueSf / 2^60` is USD (it equals `userTotalDeposit`).
  Tokens = that USD ÷ (`totalSupplyUsd / totalSupply` of the reserve). Here 62,351 USDT, 1.19558 per receipt unit;
  a second sample gave the same ratio. The code PR checks it against the reserve account on chain.
- New optional `fetchSolanaPositions(ctx, accounts: SolanaAddress[])` on the adapter, next to `fetchPositions`
  (ADR 0009), same route `POST /api/positions/<id>`, which validates by the method the adapter has.
- A Kamino row has no receipt token: `poolTokenAddress` = the underlying mint, `poolAddress` = the reserve.

**RPC and `ALCHEMY_API_KEY`.** Alchemy serves Solana at `https://solana-mainnet.g.alchemy.com/v2/<key>`
([method](https://www.alchemy.com/docs/reference/gettokenaccountsbyowner), 10 compute units). **Not verified with your
key**: this run has none. The key's app may need Solana switched on in the dashboard. To check (expect a result, not 403):

```bash
curl -s "https://solana-mainnet.g.alchemy.com/v2/$ALCHEMY_API_KEY" -H 'content-type: application/json' -d \
 '{"jsonrpc":"2.0","id":1,"method":"getTokenSupply","params":["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"]}'
```

Without a key: `https://api.mainnet.solana.com` answered both reads; documented at 100 requests/10 s per IP, 40 per
method, not for production ([clusters](https://solana.com/docs/references/clusters), read through a search excerpt:
the page answered 429). The URL stays server-side, redacted like the others.

## 4. Dependencies and secrets

**None required.** Rejected: `@solana/web3.js`, `@solana/kit`, `klend-sdk`, `@jup-ag/lend-read` (large, for three HTTP
reads and a base58 check). Optional `JUPITER_API_KEY` (server only): question 4.

## 5. Explore

Chain name and icon "Solana"; the search box also matches chain names (today only pool and platform), no new control.
Platforms `kamino`, `jupiter`, each linking to its own app (URLs sourced in the code PR). **No Zap**: the Dashboard's
is Base-only already, and `SwapWrapper` must drop Solana rows from the swap picker, which reuses Explore's list.
The Dashboard's account link goes to a Solana explorer instead of DeBank.

**Risk** (ADR 0010): chain `solana` = 2 (another L1), so no Solana row is below M. Positions: question 2.

## 6. Discovery and tests

- Discovery: DefiLlama chain `Solana`; covered slugs `kamino-lend`, `jupiter-lend` (hides their vaults and other
  markets too). On 2026-12-28 the new candidates at $10M would be `sentora-curator` (a Kamino vault) and `hastra`.
- Contract test: base58 check for Solana rows; decimals cross-checked with `getTokenSupply` (plain `fetch`).
- Smoke data: `e2e:record` also saves Solana balances and positions; `recorded.ts` answers the new route; test
  holdings are read by plain JSON-RPC, apart from the app's code.
- Test wallet: JupUSD's Anchorage custodian wallet `B3q4P4XSmycvoHLaiEjchsGDafFPhKokvHvNRuW29N1y`
  ([Jupiter docs, key addresses](https://docs.jup.ag/user-docs/earn/jupusd)). It holds USDC and a Token-2022 token,
  **no Kamino or Jupiter position**. I found no holder of those with a public name. Until one is found: pools are
  checked in Explore and position mapping by unit tests on samples with placeholder addresses (as for `aave-app`).

## 7. Later: tokenized stocks

The chain and address model holds. Two things would not: Token-2022 mints can carry a
[display multiplier](https://solana.com/docs/tokens/extensions/scaled-ui-amount) (so a stock balance is the RPC's
`uiAmount`, not `amount / 10^decimals`; the new route returns both), and `balanceUsd` knows only currency rates, not
prices. Not designed here.

## Code steps

Two PRs: together they are too big for one run. You asked for both places at once: **don't promote to production between them.**

1. **Model and yields** (`Refs #94`): types; `jupiter-lend` and `kamino-lend` adapters, hooks, records; contract checks;
   Explore (name, icon, search, links); swap picker filter; risk config; stablecoin list; discovery; recorded data;
   `CLAUDE.md` and the adapter skill (Solana addresses, read-only JSON-RPC, server side).
2. **Wallets** (`Fixes #94`): address check; settings and address fields; `/api/solana/balances`;
   `fetchSolanaPositions`; Dashboard rows; e2e wallet and tests.

## Questions for Neozaru

Merging accepts the recommendations; edit this file to change one.

1. **Jupiter's rate: APR or APY?** Recommend **APR** (as above). To confirm: Jupiter's
   [statistics page](https://docs.jup.ag/user-docs/earn/lend/statistics) can switch a supply rate to APR; that APR
   should equal `totalRate`, about 0.1 point under the APY for USDC.
2. **Risk of the positions?** Recommend Kamino main market **M (2)**, Jupiter Lend **H (3)** until its collateral is
   reviewed: Earn and Borrow [share one pool](https://developers.jup.ag/docs/lend/liquidity), on
   [Fluid's design](https://www.theblock.co/post/355466/liquidity-begets-liquidity-solana-dex-aggregator-jupiter-unveils-a-new-lending-protocol),
   and Fluid is H here. Tokens nobody reviewed stay H (ADR 0010).
3. **USDGO** (9 %, mostly rewards)? Recommend **leave it out** until the token is reviewed.
4. **Jupiter key?** Recommend **none now**, with an optional `JUPITER_API_KEY` only if 429s appear.
5. **A Kamino deposit with a loan against it:** show the deposit or the net? Recommend **the deposit**, as Aave rows do
   today. The total then ignores the debt.
6. **Kamino Earn vaults** and the other Kamino and Jupiter markets (some larger than these)? Recommend **later**, each in
   its own issue.
