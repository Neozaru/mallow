import { createContext, useContext } from 'react'
import type { Features } from '@/lib/server/features'

/** Filled by the root layout, through ProvidersBundleWrapper: no page is without it. */
export const FeaturesContext = createContext<Features>({ stocks: true, remoteSettings: false })

/** The server's feature flags (lib/server/features): known from the first render, so nothing jumps. */
export const useFeatures = () => useContext(FeaturesContext)
