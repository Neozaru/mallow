import { useStaleSources } from '@/hooks/useAdapterOpportunities'
import FailedSources from './FailedSources'

const age = (since: number) => {
  const minutes = Math.max(1, Math.round((Date.now() - since) / 60_000))
  return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`
}

/** Says which data on the page is old, and since when. Nothing when all of it is recent. */
const StaleSources = () => {
  const sources = useStaleSources()
  if (sources.length === 0) return null
  return <FailedSources role='status' data-testid='stale-sources'>
    🕒 Older data, not updated since: {sources.map(({ name, since }) => `${name} ${age(since)}`).join(', ')}.
    {' '}APYs and values from these sources may have changed.
  </FailedSources>
}

export default StaleSources
