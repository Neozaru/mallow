/** Next runs this once when the server starts. */
export async function register() {
  // Not in the edge runtime (the middleware), and not while `next build` runs.
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { startOpportunityRefresh } = await import('@/lib/server/opportunityRefresh')
    startOpportunityRefresh()
  }
}
