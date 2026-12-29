import { createServerContext } from './context/server'
import { getAdapter } from './registry'
import { runAdapter } from './run'
import type { AdapterId, AdapterResult, AnyOpportunity } from './types'

/** One run of an adapter from its source, on the server. `getDependency` gives the output of another adapter. */
export async function runFromSource(
  id: AdapterId,
  getDependency: (id: AdapterId) => Promise<AnyOpportunity[]>
): Promise<{ result: AdapterResult; dependencyFailed: boolean }> {
  let dependencyFailed = false
  const result = await runAdapter(
    getAdapter(id),
    createServerContext(),
    async depId => {
      try {
        return await getDependency(depId)
      } catch (error) {
        dependencyFailed = true
        throw error
      }
    }
  )
  return { result, dependencyFailed }
}
