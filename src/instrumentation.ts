/** Next runs this once when the server starts. */
export async function register() {
  // Not in the edge runtime (the middleware), and not while `next build` runs.
  // OPPORTUNITIES_REFRESH=off: for browser tests of a server with a database, which must not call the sources.
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build'
    && process.env.OPPORTUNITIES_REFRESH !== 'off') {
    const { startOpportunityRefresh } = await import('@/lib/server/opportunityRefresh')
    startOpportunityRefresh()
  }
}
