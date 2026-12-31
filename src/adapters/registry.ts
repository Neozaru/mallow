import type { AdapterId, ProtocolAdapter } from './types'
import { beefyAdapter } from './beefy'
import { skySsrAdapter } from './sky-ssr'
import { sdaiGnosisAdapter } from './sdai-gnosis'
import { morphoAdapter } from './morpho'
import { aaveV3Adapter } from './aave-v3'
import { aaveUmbrellaAdapter } from './aave-umbrella'
import { pendlePtAdapter } from './pendle-pt'
import { sparkSavingsAdapter } from './spark-savings'
import { sparkLendAdapter } from './sparklend'
import { fluidLendingAdapter } from './fluid-lending'
import { metamaskMoneyAdapter } from './metamask-money'
import { aaveAppAdapter } from './aave-app'
import { spikoAdapter } from './spiko'
import { superstateAdapter } from './superstate'
import { etherfiLiquidAdapter } from './etherfi-liquid'
import { jupiterLendAdapter } from './jupiter-lend'
import { kaminoLendAdapter } from './kamino-lend'

/** Every protocol adapter. Add new adapters here (and to AdapterId). */
export const adapters: ProtocolAdapter[] = [
  beefyAdapter,
  skySsrAdapter,
  sdaiGnosisAdapter,
  morphoAdapter,
  aaveV3Adapter,
  aaveUmbrellaAdapter,
  pendlePtAdapter,
  sparkSavingsAdapter,
  sparkLendAdapter,
  fluidLendingAdapter,
  metamaskMoneyAdapter,
  aaveAppAdapter,
  spikoAdapter,
  superstateAdapter,
  etherfiLiquidAdapter,
  jupiterLendAdapter,
  kaminoLendAdapter,
]

export function getAdapter(id: AdapterId): ProtocolAdapter {
  const adapter = adapters.find(a => a.id === id)
  if (!adapter) {
    throw new Error(`Unknown adapter ${id}`)
  }
  return adapter
}
