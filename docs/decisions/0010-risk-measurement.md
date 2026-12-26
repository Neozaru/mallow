# ADR 0010: risk levels per market and per protocol.token

- Status: **Accepted** (Neozaru, merged in #65, 2026-12-26)
- Date: 2026-12-26
- Scope: issue #64. Changes `risks` in `mallow.config.ts` and `getOpportunityRisk`. No adapter, route or dependency change.

## Context

Today a row's risk is `max(chain, protocol, token)`, from 0 to 3 (S, L, M, H). On 2026-12-26 the 137 live rows gave
S 2, L 46, M 72, H 17. One value per protocol hides large differences:

- All 29 Beefy rows are M, including vaults lending 100 % against a reinsurance-token PT or to unsecured credit.
- All 8 Fluid rows are M, while 48 to 100 % of the loans they fund are against sUSDai, reUSD, PST or Ethena assets.
- Aave on Plasma is M, with 51 % of its supplied assets in Ethena and Maple tokens.
- 17 expired Pendle PTs are H only because their symbols are missing from the table (unlisted = 3).

## Options

1. **Keep the formula, edit the numbers.** Rejected: one number per protocol can't separate two vaults or products.
2. **Weighted or additive score** (`avg` and `weighted` exist in the code). Rejected: a safe chain offsets a bad
   asset, and the numbers are hard to justify on a 4-level gauge.
3. **Worst of chain, market and position, with a written rubric** (recommended).
4. **Compute it from live collateral data.** Rejected for now: it changes the adapter interface (ADR 0001) and each
   protocol needs its own source. The measurements below show it is possible later.

## Decision (proposed)

`risk = max(chain, market, position)`, where `position = vaults[id] ?? positions['platform.TOKEN'] ?? 3`.

- `TOKEN` is the symbol, uppercased, without the `.e` suffix (as today).
- **Unknown is H.** A new protocol, token or Beefy vault shows H until someone reviews it.
- A position is never below its token's own value (unit test): USDC, EURC 0; USDT, USDT0, USD₮0, DAI, sDAI, WXDAI,
  USDS, GHO, EURe 1; mUSD, JPYC 2.
- `market` is an optional floor for one platform on one chain.

### Rubric: the highest line that applies

| Level | When |
|---|---|
| 3 H | More than 10 % of what the deposit holds or is lent against can't be sold at a market price when needed (private or unsecured credit, synthetic or strategy dollars, reinsurance tokens) or is a single small-cap token. Or nobody reviewed it. |
| 2 M | One added way to lose or lock principal: a second contract or manager layer (aggregator, yield vault, PT), first-loss staking, funds an operator can move elsewhere, or a token or protocol version under 2 years old. |
| 1 L | One well-established dependency: a token weaker or more complex than USDC, a savings rate or lending market run by governance, or a curated vault lending only against BTC, ETH, their staking tokens and established stablecoins. |
| 0 S | USDC or EURC supplied directly to Aave v3. |

### Chain and market

| Value | Chains | Change |
|---|---|---|
| 0 | Ethereum | none |
| 1 | Rollups at Stage 1 ([L2BEAT](https://ethbeat.org/scaling/summary)): Arbitrum, Base, OP Mainnet, Unichain | Unichain 2 → 1 |
| 2 | Everything else (Stage 0 rollups, sidechains, other L1s) | Gnosis, BSC, Fraxtal 1 → 2 |

Market floor: `aave` on Plasma = **3** (USDe 30 %, sUSDe 14 %, syrupUSDT 8 % of supplied assets).

### Values per protocol.token (before chain and market)

| protocol.token | Today | New | Why |
|---|---|---|---|
| aave.USDC, aave.EURC | 0 | **0** | Fiat reserves [examined monthly](https://6778953.fs1.hubspotusercontent-na1.net/hubfs/6778953/USDCAttestationReports/2026/2026%20USDC_Examination%20Report%20October%2026.pdf); deepest market; Ethena and Maple are 5 % on Ethereum. In April 2026 stablecoin [withdrawals stuck](https://www.coindesk.com/markets/2026/04/20/a-usd300m-borrowing-spike-on-aave-signals-liquidity-crunch-after-exploit) after the rsETH exploit, with [no USDC loss modelled on Ethereum](https://governance.aave.com/t/rseth-incident-report-april-20-2026/24580). |
| aave.USDT, aave.USDT0, aave.USD₮0 | 1 | **1** | Peg has held, but S&P rates it [5 of 5, weak](https://www.cryptotimes.io/2026/11/19/sp-keeps-tether-usdt-at-weak-as-riskier-reserves-hit-28/) (28 % higher-risk reserves). USDT0 adds a [LayerZero](https://layerzero.network/publications/kelpdao-incident-report.pdf) bridge. |
| aave.DAI, aave.WXDAI, aave.USDS, aave.sDAI | 1 | **1** | Sky: [S&P B-](https://finance.yahoo.com/news/p-assigns-first-ever-credit-150826570.html), mixed on-chain and real-world backing, governance-run. |
| aave.GHO | 1 | **1** | Aave's own crypto-backed token. |
| aave.EURe | 1 | **1** | [E-money token](https://monerium.com/whitepapers/eure-whitepaper.xhtml) from Monerium (issuer's statement). |
| aave.mUSD | 2 | **2** | Issued by Bridge, [launched 2025](https://www.theblock.co/post/367713/metamask-musd-stablecoin-ethereum-linea-stripe-bridge): under 2 years. |
| aave.stkaUSDC, aave.stkaUSDT, aave.stkaGHO | 2 | **2** | [Umbrella](https://aave.com/docs/aave-v3/umbrella) first-loss: slashed for a deficit in its own asset, 20-day cooldown. |
| morpho.USDC, .EURC, .DAI, .USDT, .USDT0 | 1 | **1** | The adapter keeps only whitelisted collateral (today BTC, ETH and staking tokens). A curator can add markets; vaults that had exotic ones [lost in March 2026](https://oakresearch.io/en/analyses/investigations/the-resolv-usr-hack-curators-face-their-responsibilities). |
| sparklend: spark.DAI, .USDC, .USDT, .USDS | 2 | **1** | Aave v3 fork since 2023, governance-run; collateral in use is ETH, BTC and their staking tokens. |
| Spark Savings: spark.USDC, spark.USDT | 2 | **2** | Funds are [deployed elsewhere by an operator](https://docs.spark.finance/products/spark-savings/risk-architecture/usdt-strategy). |
| Spark sUSDS (Arbitrum, Base): spark.USDS | 2 | **1** | Sky savings rate, bridged. Same asset as `ssr.USDS`. |
| ssr.USDS, dsr.sDAI | 1 | **1** | Sky savings rate (as DAI and USDS above). |
| fluid.USDC, .USDT, .USD₮0, .USDT0, .GHO | 2 | **3** | See the next table. |
| pendle.ptaUSDC, .ptaUSDT, .ptaGHO, .ptsDAI, .ptUSDS, .ptstkaUSDC, .ptstkaUSDT, .ptstkGHO | 3 | **2** | A contract layer over an asset rated 2 or less. All are expired today: they redeem for the underlying. |
| pendle.ptaUSDT0 | 2 | **3** | Redeems for Aave USDT0 on Plasma (market floor 3). |
| metamask.mUSD | 2 | **2** | Young token, managed vault, new chain. What its Morpho part lends against was not checked. |
| beefy.USDC, .USDT, .USD₮0, .EURC, .USDS | 2 | **3**, reviewed vaults **2** | Second layer over very different strategies: see the last table. |

The same symbol can be two products (`spark.USDC`): `positions` holds the higher value (2) and `vaults` lowers
`sparklend-usdc-1` and `sparklend-usdt-1` to 1.

### Fluid: what the loans are against

Share of each token's vault loans on 2026-12-26, from [Fluid's vaults API](https://api.fluid.instadapp.io/v2/1/vaults)
(`totalBorrow`, or `liquidityBorrowData` for smart-debt vaults). A collateral pair counts in full if either side is
sUSDai, USDai, reUSD, PST, syrup or Ethena; every chain and token is above 10 % even without pairs.

| Chain | USDC | USDT / USDT0 / USD₮0 | GHO |
|---|---|---|---|
| Ethereum | 67 % | 72 % | 87 % (reUSD 62 %) |
| Arbitrum | 68 % | 80 % | 48 % |
| Plasma | | 100 % | 83 % |

sUSDai funds [GPU loans](https://docs.usd.ai/llms-full.txt) (up to 90 % of it) and redeems through a 30-day queue;
today's loan share was not checked. reUSD is backed by [reinsurance](https://docs.re.xyz/products/risks). Fluid took
bad debt in the March 2026 Resolv exploit, [covered by its team, with no direct loss to fToken holders on
Ethereum](https://github.com/yearn/risk-score/blob/master/reports/report/fluid.md).

### Beefy vaults

Collateral of the vault each strategy deposits into, on 2026-12-26 (`strategy()` then `morphoVault()` on-chain,
allocation from the [Morpho API](https://blue-api.morpho.org/graphql)). Ids are Beefy's.

| Vault id (value 3, the default) | Why |
|---|---|
| morpho-v2-ethereum-armitage-pendle-ecosystem-usdc | 100 % PT-reUSD |
| morpho-v2-ethereum-armitage-pendle-ecosystem-high-yield-usdc | PT-reUSD 68 %, PT-USD3 31 % |
| morpho-v2-ethereum-clearstar-3jane-ecosystem-vault-usdc | USD3 and USD3l 100 % ([unsecured credit](https://curation.yearn.fi/report/3jane-usd3/)) |
| morpho-v2-base-clearstar-reactor-usdc | [mGLO](https://www.theblock.co/post/405774/midas-mglobal-fasanara-aave-horizon) 33 %, [syzUSD](https://pharos.watch/stablecoin/syzusd-yuzu/) 32 %, [wFalconX](https://rockawayx.com/insights/borrowing-against-falconx-credit-vault-is-live-on-morpho) 25 %, USD3 |
| morpho-v2-ethereum-steakhouse-high-yield-usdc | [mF-ONE](https://www.theblock.co/post/360182/midas-tokenizes-fasanaras-f-one-fund-for-onchain-exposure-to-private-credit-digital-asset-strategies) 33 %, wFalconX 28 % |
| morpho-smokehouse-usdc | wFalconX 27 %, mF-ONE 24 % |
| morpho-base-steakhouse-high-yield-usdc | mGLO 23 %, wFalconX 6 %, PRIME 5 % |
| morpho-eth-gauntlet-frontier-usdc | PRIME 33 %, wFalconX 16 %, reUSD and its PT 15 %, sUSDai 3 % |
| morpho-v2-ethereum-steakhouse-reservoir-usdc | aguaUSDCgc (carry vault) 55 %, [wsrUSD](https://docs.reservoir.xyz/products/proof-of-reserves) 45 % |
| morpho-v2-base-re7-venice-ecosystem-usdc | VVV, a single small-cap token, 47 % (rest idle) |

| Vault id (reviewed: value 2) | Main collateral |
|---|---|
| morpho-v2-ethereum-steakhouse-prime-usdc | cbBTC, WBTC, wstETH, weETH |
| morpho-v2-ethereum-steakhouse-prime-usdt | wstETH, WBTC, cbBTC |
| morpho-steakhouse-usdc | weETH, WBTC, steakEURCV, cbBTC, wstETH |
| morpho-v2-ethereum-steakhouse-high-yield-usdt | cbBTC, wstETH, weETH, WBTC, XAUt 8 %, sUSDe 6 % |
| morpho-eth-gauntlet-prime-usdc | cbBTC, WBTC, wstETH |
| morpho-eth-kpk-usdc | cbBTC, rETH, WBTC, wstETH, OETH |
| morpho-base-gauntlet-prime-usdc | cbBTC 93 %, WETH |
| morpho-base-gauntlet-frontier-usdc | cbXRP 60 %, cbBTC, SOL and other large caps |
| morpho-base-steakhouse-prime-eurc | cbBTC 93 %, wstETH |
| morpho-arb-steakhouse-usdc | wstETH, WBTC, WETH |
| morpho-arb-steakhouse-v2-usdc | wstETH, WBTC, WETH, XAUt0 4 % |
| morpho-arb-steakhouse-usdt | WBTC, sUSDS 8 %, idle 31 % |
| morpho-arb-gauntlet-core-usdc | WBTC 81 %, sUSDS |
| morpho-arb-gauntlet-prime-usdc | WBTC, wstETH, WETH |
| morpho-arb-hyperithm-usdc | WBTC |
| morpho-op-gauntlet-prime-usdc | WBTC 92 %, sUSDC |
| sky-usds-spk | No lending: USDS farming SPK rewards |
| aavev4-avax-usdc, aavev4-avax-usdt | [Aave v4](https://descout.xyz/guides/aave-v4-s-hub-and-spoke-design-on-avalanche-and-its-planned-rwa-market/) (July 2026): listed assets are crypto and stablecoins; its RWA market is not live |

## To confirm when merging

Change any of these in this file before merging. All are judgement calls:

- **Aave USDC stays S** although withdrawals stuck in April 2026. If S must mean "never blocked", make it 1.
- **USDT stays L** despite the S&P score. The stricter choice is 2.
- **10 %** is the H threshold.
- **Fluid H** (8 rows) is the most visible change.
- **Liquid volatile tokens** (XRP, SOL, BNB, GNO, AVAX) don't make H: they can be liquidated at a market price.
- **weETH counts as crypto collateral**, although April 2026 showed a restaking token's bridge can fail.
- **Gnosis and BSC move to 2** (9 rows L → M).

## Consequences

- Rows become S 2, L 44, M 70, H 21. 54 of 137 change: 17 H → M, 21 M → H, 7 M → L, 9 L → M.
- Implementation: `risks` becomes `{ chains, markets, tokens, positions, vaults }`; `getOpportunityRisk` also takes
  the opportunity `id`; the `algo` option and the `protocols` / `symbols` tables go. A unit test covers the formula
  and the token floor, and the adapter skill's step on `risks.protocols` is updated. The gauge doesn't change.
- **Values age.** Collateral moves daily and nothing re-checks it: review these tables every quarter and when a
  protocol has an incident. A new or renamed vault (boosts included) shows H until listed.
- Not measured: Aave v4's collateral shares, the MetaMask vault's Morpho markets, USDT0's bridge configuration.
  Market shares for Aave are of supplied assets, a proxy for what loans are against.
