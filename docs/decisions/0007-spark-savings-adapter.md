# ADR 0007: Spark Savings adapter

- Status: **Proposed** (for review by Neozaru)
- Date: 2026-12-21
- Scope: protocol candidate from issue #43 (weekly discovery). This ADR changes no code. The adapter is a
  separate issue and PR after this ADR is merged.

## Context

DefiLlama (2026-12-20, project `spark-savings`) lists 4 single-asset stablecoin pools above $10M TVL on mallow
chains, $1.32B in total, APY 3.80 % to 4.25 %:

| chain | asset | TVL | APY |
|---|---|---|---|
| Ethereum | USDT | $641.2M | 4.25 % |
| Arbitrum | USDS | $478.4M | 3.80 % |
| Ethereum | USDC | $186.2M | 3.80 % |
| Base | USDS | $12.1M | 3.80 % |

Spark Savings is the Spark (Sky ecosystem) savings product: sUSDS (ERC-4626, rate = Sky Savings Rate) and the
newer Spark Savings vaults for USDC and USDT (ERC-4626, governance-set rate).

Overlap with the existing `sky-ssr` adapter (`src/adapters/sky-ssr/index.ts`): it already emits sUSDS on
Ethereum (`ssr-1`) and Base (`ssr-8453`), with `listed: false` (used for balances and as the native rate of
USDS in other adapters), and is mapped to DefiLlama's `sky-lending`. Spark Savings does not add sUSDS on those
two chains as a new product; what is new is the Ethereum USDC and USDT vaults and sUSDS on Arbitrum.

## Decision (proposed)

### Data source

On-chain reads only (no HTTP API needed), through `ctx.getClient(chainId)`:

- **Ethereum USDC / USDT vaults**: ERC-4626. `convertToAssets(10^decimals)` gives the share price
  (`rateToPrincipal`). The yield comes from the vault's rate, read on-chain: a per-second accumulator rate (ray, 1e27,
  e.g. ssr ≈ 1.0000000012e27), compounded per second. APY = `(rate / 1e27)^31_536_000 − 1`. Do **not** use
  `rayAprToApy` (`src/adapters/units.ts`): it expects an annual APR in ray, and feeding it the per-second
  accumulator gives a wrong APY (about 172 % instead of about 4 %). Which view function exposes the rate
  (`vsr()`, `ssr()` or other) and its exact unit **could not be verified** (no web access): to confirm before
  implementation.
- **sUSDS on Arbitrum**: the token is a bridged ERC-4626-like token; share price and rate come from Spark's
  SSR oracle (`getConversionRate`, `getSSR`, or equivalent) deployed on that chain. Same open point as above
  on function names and units.
- Cross-check: DefiLlama yields pools (`project=spark-savings`) can be used by the contract test as a
  plausibility check (the adapter's APY within a few points of DefiLlama's), not as the data source.

### Contracts and tokens

Not verified here. To fill in the adapter PR from the Spark docs / Etherscan, then check on-chain
(`symbol()`, `decimals()`, `asset()`):

| chain | contract | known from the repo |
|---|---|---|
| Ethereum | sUSDS | `0xa3931d71877c0e7a3148cb7eb4463524fec27fbd` (already in `sky-ssr`) |
| Ethereum | Spark USDC vault (spUSDC) | unknown, to confirm |
| Ethereum | Spark USDT vault (spUSDT) | unknown, to confirm |
| Arbitrum | sUSDS | unknown, to confirm (+ SSR oracle address) |
| Base | sUSDS | `0x5875eee11cf8398102fdad704c9e96607675467a` (already in `sky-ssr`) |

`poolTokenDecimals` from a `decimals()` read (vault shares may or may not match the underlying: USDC and USDT
have 6 decimals), never from the symbol.

### Risks

From the issue (DefiLlama, unverified): category Yield, 0 audits listed, listed 2025-09-11, protocol TVL $1.42B,
parent `spark`.

- The issue says, from the model's memory and not verified, that sUSDS and the Spark vaults were audited
  (ChainSecurity, Cantina). Neozaru to verify before setting a risk level.
- Main risk is Sky itself: USDS backing (including RWA and Spark allocations) and governance changes to the
  rate. The USDT/USDC vault rates are set by governance, separately from the SSR, so they can change quickly.
- Vault liquidity: the vaults may not allow instant redemption of all TVL (liquidity depends on Spark's
  allocation). Not verified.
- Bridged sUSDS on Arbitrum/Base depends on the bridge/oracle (PSM3). The oracle can be stale or governed.
- Not verified at all: contract addresses, upgradeability and admin keys, audit reports. No web access.

### Adapter plan

- `src/adapters/spark-savings/index.ts`, `id: 'spark-savings'` (add to `AdapterId`, `registry.ts`),
  `protocol: 'spark-savings'` (add to `Protocol`, `platform` equals `protocol`), plus the `risk` entry in
  `mallow.config` (never set by the adapter).
- Map `'spark-savings': ['spark-savings']` in `src/discovery/config.ts` (`coveredDefillamaProjects`).
- Opportunity ids (stable): `spark-savings-<chainId>-<symbol lowercase>`:
  `spark-savings-1-usdc`, `spark-savings-1-usdt`, `spark-savings-42161-usds`.
  sUSDS on Ethereum and Base stays in `sky-ssr` (unlisted); decision for Neozaru: either keep it so (no
  duplicate rows) or list it under Spark Savings and set `sky-ssr` aside. Default: keep as is.
- Units: `apy` compounded decimal fraction (converted from the on-chain per-second rate, not percent);
  `rateToPrincipal` = `convertToAssets(10^shareDecimals) / 10^assetDecimals` as a float; `poolTokenDecimals` from
  `decimals()`; raw amounts `bigint`. Symbol = underlying (USDC, USDT, USDS), `poolName` = the vault name.
- Errors: throw `AdapterError` / `assertShape` when a rate read fails; per-chain failures in `partialFailures`
  (`perChain`). Only chains in `ctx.chainIds`.
- `expect.minOpportunities`: 3 (or fewer if Arbitrum is not enabled in the test context).

## Open questions for Neozaru

1. Unit of the rate: confirm per-second ray rate, compounded, so APY is computed rather than read.
2. Keep sUSDS Ethereum/Base only in `sky-ssr`?
3. Risk level to set in `mallow.config`.
