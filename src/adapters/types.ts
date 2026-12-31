import type { PublicClient } from 'viem'
import type { AdapterError } from './errors'

/**
 * Protocol adapter contract. Read docs/decisions/0001-adapter-interface.md and CLAUDE.md first.
 *
 * Unit conventions (enforced by src/adapters/contract.test.ts):
 * - apy: decimal fraction, compounded yearly (0.05 = 5 %). Never APR, never percent.
 * - rateToPrincipal: float, underlying per 1 whole pool token (1 for rebasing tokens).
 * - poolTokenDecimals: decimals to format a raw balanceOf(poolTokenAddress) with, so that
 *   formatUnits(balance, poolTokenDecimals) × rateToPrincipal = underlying amount.
 *   Equals decimals() for almost every token (checked live); never guessed from the symbol.
 */

export type AdapterId =
  | 'beefy'
  | 'sky-ssr'
  | 'sdai-gnosis'
  | 'morpho'
  | 'aave-v3'
  | 'aave-umbrella'
  | 'pendle-pt'
  | 'spark-savings'
  | 'sparklend'
  | 'fluid-lending'
  | 'metamask-money'
  | 'aave-app'
  | 'spiko'
  | 'superstate'
  | 'etherfi-liquid'
  | SolanaAdapterId

/** Adapters whose rows are all on Solana (ADR 0016). */
export type SolanaAdapterId =
  | 'jupiter-lend'
  | 'kamino-lend'

type AdapterFields = {
  rateToPrincipal: number;
  poolTokenDecimals: number;
  /**
   * Adapters run on the server, so they can't send a function. When set, the browser rebuilds
   * `convertPrincipalToLP(principal) = baseToShares(principal, lpSharePrice)` (see useAdapterOpportunities).
   */
  lpSharePrice?: bigint;
}

type NotFromAdapters = 'risk' | 'rateToPrincipal' | 'poolTokenDecimals' | 'convertPrincipalToLP'

/** An opportunity on an EVM chain. */
export type Opportunity = Omit<YieldOpportunityOnChain, NotFromAdapters> & AdapterFields

/** An opportunity on Solana: `chainId: 'solana'`, base58 addresses (ADR 0016). */
export type SolanaOpportunity = Omit<YieldOpportunitySolana, NotFromAdapters> & AdapterFields

export type AnyOpportunity = Opportunity | SolanaOpportunity

export type FetchJsonInit = {
  method?: 'GET' | 'POST';
  body?: unknown; // JSON-serialized
  headers?: Record<string, string>;
}

export interface AdapterContext {
  /** Chains enabled in mallow.config. Never return opportunities on other chains. */
  chainIds: number[];
  /** Read-only viem client. Browser: wagmi's client. Tests: http transport on the RPC env. */
  getClient(chainId: number): PublicClient;
  /** fetch + JSON parse. Throws an AdapterError whose kind classifies the failure. */
  fetchJson<T>(url: string, init?: FetchJsonInit): Promise<T>;
  /** Outputs of the adapters listed in dependsOn. Missing if that adapter failed: use a fallback. */
  deps: Partial<Record<AdapterId, Opportunity[]>>;
}

export type BaseAdapterContext = Omit<AdapterContext, 'deps'>

export type PartialFailure = {
  chainId?: number;
  error: AdapterError;
}

export interface AdapterResult {
  opportunities: AnyOpportunity[];
  partialFailures: PartialFailure[];
}

/** A position whose APY depends on its owner (ADR 0009). Same unit rules as Opportunity. */
export type AccountPosition = {
  accountAddress: `0x${string}`;
  chainId: number;
  poolTokenAddress: `0x${string}`;
  balance: bigint; // raw, base units
  poolTokenDecimals: number;
  apy: number;
}

/**
 * A deposit of a Solana wallet that it doesn't hold as a token (ADR 0016). `balance`: raw base units of the
 * underlying, to format with the `poolTokenDecimals` of the opportunity whose `poolAddress` this is.
 */
export type SolanaAccountPosition = {
  accountAddress: SolanaAddress;
  poolAddress: SolanaAddress;
  balance: bigint;
}

export interface ProtocolAdapter {
  id: AdapterId;
  protocol: Protocol;
  /** Endpoints / contracts used, for the test report. */
  sources: string[];
  dependsOn?: AdapterId[];
  /** false → not shown in Explore (data only used by balances or other adapters). Default true. */
  listed?: boolean;
  /** Server cache TTL: wins over the 10 min default only if shorter. */
  staleTimeMs?: number;
  expect?: {
    minOpportunities?: number; // default 1
    /** false only when the token's decimals() is not the scale of its amounts (Beefy). Explain why in the adapter. */
    poolTokenDecimalsMatchesOnChain?: boolean;
  };
  fetchOpportunities(ctx: AdapterContext): Promise<AdapterResult>;
  /**
   * Only for positions that public rows and `balanceOf` can't give: a rate that depends on the account (ADR 0009), or
   * tokens held for it by another contract (ether.fi Cash). Served by POST /api/positions/<id>. Accounts with a zero
   * balance are left out; a failed read throws.
   */
  fetchPositions?(ctx: BaseAdapterContext, accounts: `0x${string}`[]): Promise<AccountPosition[]>;
  /** The same for Solana wallets, same route (ADR 0016). */
  fetchSolanaPositions?(ctx: BaseAdapterContext, accounts: SolanaAddress[]): Promise<SolanaAccountPosition[]>;
}
