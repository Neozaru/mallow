import { http } from 'wagmi'
import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { mapValues } from 'lodash'
import mallowConfig from './mallow.config'
import { env } from 'next-runtime-env';

// wagmi requires a transport per chain. It holds NO RPC URL of ours (they are server-only):
// `http()` falls back to the chain's public RPC. Hooks must not read the chain through wagmi
// (ESLint no-restricted-imports): reads go through src/pages/api. Transactions are sent by the
// user's wallet through its own connector.
const transports = mapValues(mallowConfig.chains, () => http())

export const wagmiconfig = getDefaultConfig({
  ssr: true,
  chains: mallowConfig.enabledChains,
  appName: 'Mallow',
  projectId: `${env('NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID')}`,
  transports
})
