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

export type Opportunity = Omit<YieldOpportunityOnChain, 'risk' | 'rateToPrincipal' | 'poolTokenDecimals' | 'convertPrincipalToLP'> & {
  rateToPrincipal: number;
  poolTokenDecimals: number;
  /**
   * Adapters run on the server, so they can't send a function. When set, the browser rebuilds
   * `convertPrincipalToLP(principal) = baseToShares(principal, lpSharePrice)` (see useAdapterOpportunities).
   */
  lpSharePrice?: bigint;
}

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
  opportunities: Opportunity[];
  partialFailures: PartialFailure[];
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
}
