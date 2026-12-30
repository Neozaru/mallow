/**
 * Feature flags: one switch per feature for the whole site, from the server's env `FEATURE_<NAME>`. Read at run time,
 * not at build time: staging and prod run the same image, and a restart applies a change. On unless `off`, `false` or
 * `0`. Not a secret: the pages get the values (hooks/useFeatures). A new flag: add its name to `FEATURES`.
 */
import type { NextApiResponse } from 'next'
import { isDatabaseConfigured } from './db'

const FEATURES = ['stocks', 'remoteSettings'] as const
export type Feature = typeof FEATURES[number]
export type Features = Record<Feature, boolean>

/** `remoteSettings` → `FEATURE_REMOTE_SETTINGS`. */
const envName = (feature: Feature) => `FEATURE_${feature.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()}`

export const isFeatureOn = (feature: Feature) =>
  !['off', 'false', '0'].includes(process.env[envName(feature)]?.trim().toLowerCase() ?? '')

/** What the pages get. A site without a database has nowhere to save a portfolio (ADR 0024): the page is told so. */
export const getFeatures = () => {
  const features = Object.fromEntries(FEATURES.map(name => [name, isFeatureOn(name)])) as Features
  features.remoteSettings &&= isDatabaseConfigured()
  return features
}

/** For the routes of a feature, before anything else: when it is off, answers 404 and returns true. */
export function featureOff(res: NextApiResponse, feature: Feature): boolean {
  if (isFeatureOn(feature)) return false
  res.status(404).json({ error: 'Not found' })
  return true
}
