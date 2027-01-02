/** Next runs this once when the server starts. */
export async function register() {
  // Not in the edge runtime (the middleware), and not while `next build` runs.
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    // OPPORTUNITIES_REFRESH=off: for browser tests, whose server must not call the sources.
    if (process.env.OPPORTUNITIES_REFRESH !== 'off') {
      const { startOpportunityRefresh } = await import('@/lib/server/opportunityRefresh')
      startOpportunityRefresh()
      // The 24h volume of every listed stock, which orders Explore (ADR 0027).
      const { startStockVolumeRefresh } = await import('@/lib/server/stockVolumes')
      startStockVolumeRefresh()
    }
    // The backup prices of the stocks (ADR 0026). Nothing runs without COINGECKO_API_KEY.
    const { startCoinGeckoRefresh } = await import('@/lib/server/coingeckoStocks')
    startCoinGeckoRefresh()
  }
}
