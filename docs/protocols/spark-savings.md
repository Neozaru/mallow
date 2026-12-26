# Spark Savings (`spark-savings`)

- **Date**: 2026-12-24. **Issue**: https://github.com/Neozaru/mallow/issues/43
- **What it is**: Spark's savings products: USDC / USDT vaults paying a rate set per vault, and bridged sUSDS earning the Sky Savings Rate.
- **Data source**: on-chain only. `vsr` (vaults) and `getSSR` (oracles) are per-second factors in RAY, compounded to APY. Addresses:
  - Ethereum spUSDC `0x28B3a8fb53B741A8Fd78c0fb9A6B2393d896a43d`, spUSDT `0xe2e7a17dFf93280dec073C995595155283e3C372`: [docs](https://docs.spark.finance/dev/savings/spark-vaults-v2), [registry](https://github.com/sparkdotfi/spark-address-registry/blob/master/src/Ethereum.sol), [source](https://github.com/sparkdotfi/spark-vaults-v2/blob/master/src/SparkVault.sol)
  - Arbitrum sUSDS `0xdDb46999F8891663a8F2828d25298f70416d7610`, SSR oracle `0xEE2816c1E1eed14d444552654Ed3027abC033A36`: [registry](https://github.com/sparkdotfi/spark-address-registry/blob/master/src/Arbitrum.sol), [oracle docs](https://docs.spark.finance/dev/savings/cross-chain-savings-rate-oracle)
  - Base sUSDS `0x5875eEE11Cf8398102FdAd704C9E96607675467a`, SSR oracle `0x65d946e533748A998B1f0E430803e39A6388f7a1`: [registry](https://github.com/sparkdotfi/spark-address-registry/blob/master/src/Base.sol), [oracle docs](https://docs.spark.finance/dev/savings/cross-chain-savings-rate-oracle)
- **Risk** ([ADR 0010](../decisions/0010-risk-measurement.md)): medium (2) for the vaults, low (1) for bridged sUSDS.
  Vault funds can be taken by a whitelisted role to be deployed elsewhere, so withdrawals are capped by
  idle liquidity; rates are set by governance / an operator; USDS rows depend on Sky and on the bridge.
  [ChainSecurity audit of Vaults V2](https://reports.chainsecurity.com/Spark/ChainSecurity_Spark_SparkVaultsV2_Audit.pdf).
- **Known limits**: not covered: spPYUSD, spETH, Arbitrum spUSDT, sUSDS on other chains (Ethereum sUSDS is `sky-ssr`).
  Current idle liquidity is not shown. An L2 oracle keeps the old rate until a new one is relayed from Ethereum.
  Who holds the taker and rate-setter roles was not verified on-chain.
