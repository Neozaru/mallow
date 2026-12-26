# Fluid Lending (`fluid-lending`)

- **Date**: 2026-12-25. **Issue**: https://github.com/Neozaru/mallow/issues/44
- **What it is**: Fluid's (Instadapp) lending market: ERC-4626 fTokens whose deposits are lent through a liquidity layer shared with Fluid's vaults.
- **Data source**: `GET https://api.fluid.instadapp.io/v2/lending/{chainId}/tokens` ([docs](https://docs.fluid.instadapp.io/fluid-integration/lending/read/lending-tokens.html)). `totalRate` is an **APR in basis points** (supply + native rewards), compounded to APY; `convertToAssets` is the share price.
- **Contracts** (fTokens, from [deployments](https://github.com/Instadapp/fluid-contracts-public/blob/main/deployments/deployments.md); symbol, decimals, underlying and share price checked on-chain on 2026-12-25):
  - Ethereum: USDC `0x9Fb7b4477576Fe5B32be4C1843aFB1e55F251B33`, USDT `0x5C20B550819128074FD538Edf79791733ccEdd18`, GHO `0x6A29A46E21C730DcA1d8b23d637c101cec605C5B`
  - Arbitrum: USDC `0x1A996cb54bb95462040408C06122D45D6Cdb6096`, USD₮0 `0x4A03F37e7d3fC243e3f99341d36f4b829BEe5E03`, GHO `0x037dFf1C12805707d7c29F163E0F09fC9102657A`
  - Plasma: USDT0 `0x1DD4b13fcAE900C60a350589BE8052959D2Ed27B`, GHO `0x96D7478219bFCc9B5d25F08ccb983815ee9D05e2`
- **Risk**: high (3, [ADR 0010](../decisions/0010-risk-measurement.md)). Lenders are exposed to every collateral and protocol drawing on the shared liquidity layer (much of it synthetic dollars and reinsurance tokens), and the design is newer and more complex than Aave's.
  [Audits](https://docs.fluid.instadapp.io/audits-and-security.html) (liquidity layer; no separate EVM lending audit is listed there).
- **Known limits**: Merkle rewards (claimed separately, e.g. on fGHO) are not in the APY. Not covered: Base, Polygon, other underlyings (USDtb, USDe) and wrappers.
  Current withdrawable liquidity is not shown. Loss history was not verified.
