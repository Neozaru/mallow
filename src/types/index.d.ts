type EvmAddressInternal = `0x${string}`

type YieldOpportunityBase = {
  id: string;
  symbol: string;
  poolName: string;
  apy: number;
  metadata?: {
    link: string;
  },
  isSpot?: boolean;
}

type RiskValue = 0 | 1 | 2 | 3

type Protocol = 'spot' | 'aave' | 'morpho' | 'beefy' | 'dsr' | 'ssr' | 'pendle' | 'spark' | 'fluid' | 'metamask' | 'spiko' | 'superstate'

type YieldOpportunityOnChain = YieldOpportunityBase & {
  id: string;
  poolTokenAddress: EvmAddressInternal;
  poolAddress: EvmAddressInternal; // Often same as poolTokenAddress - but not always
  platform: Protocol;
  chainId: number;
  rateToPrincipal?: number; // Underlying per 1 whole pool token (float). See src/adapters/types.ts
  poolTokenDecimals?: number; // decimals() of poolTokenAddress (always set by adapters)
  convertPrincipalToLP?: (principal: bigint) => bigint; // Hack.
  risk?: RiskValue;
  expiry?: Date;
  type: 'onchain';
}

type YieldOpportunityExchange = YieldOpportunityBase & {
  platform: 'kraken' | 'coinbase' | 'binance' | 'bitstamp' | 'okx';
  type: 'exchange';
}

type YieldOpportunityManual = YieldOpportunityBase & {
  type: 'manual';
}

type PositionBalances = {
  balance: bigint;
  balanceUnderlying: number;
  formattedBalance: string;
}

type WithBalanceUsd = {
  balanceUsd: number;
}

type WithCurrency = {
  currency: string;
}

type YieldPositionOnChain = YieldOpportunityOnChain & PositionBalances & { accountAddress: EvmAddressInternal }

type YieldPositionExchange = YieldOpportunityExchange & PositionBalances

type YieldPositionManual = YieldOpportunityManual & PositionBalances & WithBalanceUsd

type YieldPositionAnyWithCurrencyInfo = (YieldPositionOnChain | YieldPositionExchange | YieldPositionManual) & WithBalanceUsd & WithCurrency

type LoadableData<T> = {
  isLoading: boolean;
  data?: T;
  error?: unknown;
  isFetching?: boolean | undefined;
  refetch?: () => void;
  failedSources?: string[]; // names of the sources that didn't answer: `data` may miss their positions
};

type FetchableData<T> = LoadableData<T> & {
  isFetching: boolean;
};

type TokenConfig = {
  address: EvmAddressInternal;
  chainId: number;
}

type ContractCallBigIntResultOk = {
  result: bigint;
  status: 'success';
}

type ContractCallBigIntError = {
  status: 'failure';
  error?: unknown;
}

type ContractCallBigIntResult = ContractCallBigIntResultOk | ContractCallBigIntResultError

type TokenInfo = {
  symbol: string;
  address: `0x${string}`;
  decimals: number;
  name?: string;
}

type TokenAmountBaseAndDisplay = {
  base: bigint;
  display: string;
  displayUsd: string;
}
