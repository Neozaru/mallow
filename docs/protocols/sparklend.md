# SparkLend (`sparklend`)

- **Date**: 2026-12-25. **Issue**: https://github.com/Neozaru/mallow/issues/42
- **What it is**: Spark's lending market, a fork of Aave v3 ([source](https://github.com/sparkdotfi/sparklend-v1-core)). Supply of DAI, USDC, USDT and USDS on Ethereum.
- **Data source**: on-chain only. PoolAddressesProvider `0x02C3eA4e34C0cBd694D2adFa2c690EECbC1793eE` ([registry](https://github.com/sparkdotfi/spark-address-registry/blob/master/src/SparkLend.sol)),
  which gives the Pool and the [PoolDataProvider](https://github.com/sparkdotfi/sparklend-v1-core/blob/master/contracts/misc/AaveProtocolDataProvider.sol); reserves and spTokens are listed by it.
  `liquidityRate` is a yearly rate in ray ([APR, accrued linearly](https://github.com/sparkdotfi/sparklend-v1-core/blob/master/contracts/protocol/libraries/math/MathUtils.sol)), compounded to APY. spTokens rebase.
- **Risk**: medium (2), the `spark` protocol level shared with Spark Savings. Overcollateralised lending on an
  [audited](https://docs.spark.finance/dev/security/security-and-audits) codebase; exposed to bad debt, oracles, high utilisation (delayed withdrawals) and Sky / Spark governance.
- **Known limits**: PYUSD and RLUSD are not listed: they are not in `src/constants/stablecoins.js`. The SPK farm (USDS staked
  for SPK tokens) is not covered. sDAI / sUSDS reserves are skipped. Gnosis is skipped (withdraw-only, per
  [Spark docs](https://docs.spark.finance/llms-full.txt)): positions there don't show. Frozen / paused flags and supply caps are not checked.
