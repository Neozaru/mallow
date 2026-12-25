# ADR 0009: positions whose rate depends on the account (Aave App savings)

- Status: **Proposed**
- Date: 2026-12-25
- Scope: issue #61. Adds to the adapter interface (ADR 0001) and adds one read route (ADR 0003). Read-only.

## Context

Aave App savings are held in Aave's Stable Vault on Arbitrum, by a smart account with its own address
([disclosures](https://aave.com/legal/app/disclosures)). Each account is in a sub-vault, and each sub-vault has
its own rate ([`IStableVault`](https://github.com/aave-dao/stable-vault/blob/master/src/interfaces/IStableVault.sol)).

Today an adapter returns public rows with one `apy` each, and `POST /api/balances` only calls `balanceOf`.
Neither can give a position an APY that depends on its owner.

Vault: `0x893cd19936E606B6bEaB03580Af4518Ec2BD0599`
([address book](https://github.com/aave-dao/aave-address-book/blob/main/src/ts/StableVaultArbitrum.ts),
[explorer](https://arbiscan.io/address/0x893cd19936E606B6bEaB03580Af4518Ec2BD0599)). Read live on 2026-12-25:

- `ASV-USD`, 27 decimals, supply about 84M USD.
- `getActiveSubVaults()`: 44 sub-vaults, from 0 % to 7.10 % APY. `getDefaultSubVault()`: 0 %.
- 10 sample accounts with a position: `balanceOf` equals `getUserBalance`; APY 6.00 % or 6.25 %.
- An account with no position returns sub-vault id 0 and rate **0** (not 1e27): compounding it gives −100 %.

## Options

1. **Optional `fetchPositions` on the adapter, one route per adapter** (recommended). The protocol's reads stay
   in `src/adapters/aave-app/`, and another protocol with per-account rates can reuse the path.
2. **A dedicated `/api/aave-app` route**, interface unchanged. Slightly less code, but the adapter would read
   nothing a user sees, and the next such protocol needs another route.
3. **`/api/balances` also returns rates.** Rejected: it turns the one `balanceOf` route into a per-protocol one.
4. **`/api/balances` for the balance, plus one fixed APY.** It works for the balance, but rejected for the APY:
   any single rate is wrong for most accounts.

## Decision (proposed)

1. **Interface**: `ProtocolAdapter.fetchPositions?(ctx, accounts)` returns, for each account with a non-zero
   balance: account, chain id, pool token, raw balance, its decimals and `apy`. Same unit rules and errors as
   opportunities; a failed read throws, never an empty list.
2. **Route**: `POST /api/positions/<id>` `{ accounts }`, only for adapters that have `fetchPositions`. At most
   20 validated addresses, `rateLimited(req, res, 'positions', accounts.length)`, limit in `limits.ts`.
   No cache (as for allowances), so no new server state.
3. **Reads**: `getUserBalance(account)` (USD, 27 decimals) and `getUserSubVault(account)` on Arbitrum.
   APY = `(perSecondRate / 1e27) ^ 31_536_000 − 1`. A zero balance gives no position.
4. **Explore: no row.** No public rate tells what a new depositor would get. Rejected: the highest rate
   (7.10 %, misleading), the default sub-vault (0 %), a range (`apy` is one number).
5. **Adapter test**: `fetchOpportunities` returns no rows (`minOpportunities: 0`) but still reads the vault and
   fails if `decimals()` isn't 27, no sub-vault is active or a rate is outside `[0, 1]` APY. A test run by
   `yarn test:unit` checks that rate `1000000001922394148741344865` gives about 6.25 %. No real account
   address goes in the repo, so the live test doesn't cover a real position.
6. **Dashboard**: a `useAaveAppBalances` hook added to `useOnChainBalances`. It formats with the returned
   decimals, not `getTokenDecimals(symbol)`. The balance shows once the smart account's address is in Settings.
7. **Record** `docs/protocols/aave-app.md`: rate can be changed down to 0 %, cross-chain vault (bridging
   delays or failures), Aave DAO governance ([disclosures](https://aave.com/legal/app/disclosures),
   [architecture](https://aave.com/docs/vaults/stable-vaults/architecture)).

## To confirm when merging

Change any of these in this file before merging:

- **Labels**: platform `aave` (name and icon), pool name `Aave App Savings`, symbol `USD` (the balance is a USD
  amount, not one token).
- **Risk**: medium (2), written in the record. The Dashboard shows no risk and there is no Explore row, so
  `mallow.config.ts` doesn't change.

## Consequences

- One more read route, and a second optional method that adapters may implement.
- `/api/balances`, the other adapters and Explore don't change.
