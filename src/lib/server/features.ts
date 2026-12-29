/**
 * Feature flags: one switch per feature for the whole site, from the server's env `FEATURE_<NAME>`. Read at run time,
 * not at build time: staging and prod run the same image, and a restart applies a change. On unless `off`, `false` or
 * `0`. Not a secret: the pages get the values (hooks/useFeatures). A new flag: add its name to `FEATURES`.
 */
import type { NextApiResponse } from 'next'

const FEATURES = ['stocks'] as const
export type Feature = typeof FEATURES[number]
export type Features = Record<Feature, boolean>

export const isFeatureOn = (feature: Feature) =>
  !['off', 'false', '0'].includes(process.env[`FEATURE_${feature.toUpperCase()}`]?.trim().toLowerCase() ?? '')

export const getFeatures = () => Object.fromEntries(FEATURES.map(name => [name, isFeatureOn(name)])) as Features

/** For the routes of a feature, before anything else: when it is off, answers 404 and returns true. */
export function featureOff(res: NextApiResponse, feature: Feature): boolean {
  if (isFeatureOn(feature)) return false
  res.status(404).json({ error: 'Not found' })
  return true
}
