import type { AdapterId, ProtocolAdapter } from './types'

/** Every protocol adapter. Add new adapters here (and to AdapterId). */
export const adapters: ProtocolAdapter[] = [
]

export function getAdapter(id: AdapterId): ProtocolAdapter {
  const adapter = adapters.find(a => a.id === id)
  if (!adapter) {
    throw new Error(`Unknown adapter ${id}`)
  }
  return adapter
}
