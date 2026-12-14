import mallowConfig from '@/mallow.config'
import { memoize } from 'lodash'

const getSupportedChainIds = memoize(() => {
  return mallowConfig.enabledChains.map(({ id }) => id)
})

export default getSupportedChainIds
