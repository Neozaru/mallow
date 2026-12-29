'use client';

import { FeaturesContext } from '@/hooks/useFeatures';
import getQueryClient from '@/lib/getQueryClient';
import type { Features } from '@/lib/server/features';
import { wagmiconfig } from '@/wagmiconfig';
import { QueryClientProvider } from '@tanstack/react-query';
import { RainbowKitProvider } from '@rainbow-me/rainbowkit';
import { WagmiProvider } from 'wagmi';

const queryClient = getQueryClient()

export default function ProvidersBundleWrapper({ children, features }: { children: React.ReactNode; features: Features }) {
  return (
  <FeaturesContext.Provider value={features}>
    <WagmiProvider config={wagmiconfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider>
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </FeaturesContext.Provider>
  )
}
