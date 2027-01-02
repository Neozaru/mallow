/**
 * `yarn e2e:record`: saves live data to e2e/fixtures/recorded.json for the smoke test. Run it when an adapter is
 * added or its answer changes shape, then look at the diff. Uses the same server code as the API routes, with
 * ALCHEMY_API_KEY if set, else public RPCs. Fails, and writes nothing, if a source is down or a test wallet no
 * longer holds a position.
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Address } from 'viem'
import { arbitrum, base, gnosis, mainnet, monad, optimism } from 'viem/chains'
import { expect, it } from 'vitest'
import { fetchJson } from '@/adapters/fetchJson'
import { adapters } from '@/adapters/registry'
import { redactSecrets, serializeAdapterResult } from '@/adapters/serialize'
import { runAdapterOnServer } from '@/adapters/serverRun'
import mallowConfig from '@/mallow.config'
import { isEvmOpportunity, solanaAddress } from '@/lib/solana'
import stablecoinAddresses from '@/constants/stablecoinAddresses'
import { balanceKey, getChainBalances } from '@/lib/server/balancesCache'
import { getSolanaWalletBalances } from '@/lib/server/solanaBalancesCache'
import solanaStablecoinMints from '@/constants/solanaStablecoinMints'
import { createServerContext, getServerClient } from '@/adapters/context/server'
import sexyDaiAbi from '@/abis/sexyDaiAbi'
import { readHolding } from './support/chain'
import type { Recorded } from './support/recorded'
import { readSolanaHolding } from './support/solana'
import { recordStockCatalog, recordStockLogos, withoutCoinGeckoData } from './support/stockRecording'
import { solanaStockAddresses, solanaWallets, stockAddresses, stockWallets, testAddresses, testWallets } from './support/wallets'
import { readStocks } from '@/pages/api/stocks'
import { isEvmAddress } from '@/lib/walletAddress'

const FILE = fileURLToPath(new URL('./fixtures/recorded.json', import.meta.url))
/** Enough for every adapter; a slow public RPC on another chain would only hold up the recording. */
const CHAINS: number[] = [mainnet.id, base.id, arbitrum.id, gnosis.id, monad.id, optimism.id]
/** Pools kept per adapter on top of the ones a test wallet holds: enough for Explore, small enough for git. */
const MAX_OTHER_POOLS = 25
const SDAI = '0xaf204776c7245bF4147c2612BF6e5972Ee483701'

type Pool = { chainId: number; poolTokenAddress: Address }
const keyOf = (chainId: number, token: string, account: string) => `${chainId}:${token}:${account}`.toLowerCase()

it('records the answers of the API routes', async () => {
  const allChains = mallowConfig.enabledChains
  mallowConfig.enabledChains = allChains.filter(c => CHAINS.includes(c.id)) as unknown as typeof mallowConfig.enabledChains
  const results = await Promise.all(adapters.map(async ({ id }) => {
    const { result, fetchedAt } = await runAdapterOnServer(id)
    return { id, result, fetchedAt }
  }))

  // Balances of every pool, plus the stablecoins held as is.
  const tokens = [
    ...results.flatMap(({ result }) => result.opportunities.filter(isEvmOpportunity).map(({ chainId, poolTokenAddress }) => ({ chainId, poolTokenAddress }))),
    ...stablecoinAddresses.flatMap(({ addresses }) => Object.entries(addresses)
      .map(([chainId, address]) => ({ chainId: Number(chainId), poolTokenAddress: address as Address }))),
  ].filter(t => CHAINS.includes(t.chainId)) satisfies Pool[]
  const balances: Recorded['balances'] = {}
  await Promise.all([...new Set(tokens.map(t => t.chainId))].map(async chainId => {
    const list = tokens.filter(t => t.chainId === chainId).map(t => t.poolTokenAddress)
    const found = await getChainBalances(chainId, testAddresses, list)
    for (const account of testAddresses) {
      for (const token of list) {
        const entry = found.balances.get(balanceKey(account, token))
        if (entry && entry.balance !== '0') balances[keyOf(chainId, token, account)] = entry.balance
      }
    }
  }))
  const isHeld = ({ chainId, poolTokenAddress }: Pool) => testAddresses.some(a => balances[keyOf(chainId, poolTokenAddress, a)])

  results.forEach(({ id, result }) => result.partialFailures.forEach(({ chainId, error }) =>
    console.warn(`${id}: chain ${chainId} not recorded: ${error.message.slice(0, 200)}`)))

  const recordedAdapters: Recorded['adapters'] = {}
  for (const { id, result, fetchedAt } of results) {
    let others = 0
    const opportunities = result.opportunities.filter(o => (isEvmOpportunity(o) && isHeld(o)) || others++ < MAX_OTHER_POOLS)
    recordedAdapters[id] = JSON.parse(serializeAdapterResult({ ...result, opportunities, partialFailures: [] }, fetchedAt))
  }

  const sexyDaiAssets: Recorded['sexyDaiAssets'] = {}
  for (const account of testAddresses) {
    const shares = balances[keyOf(gnosis.id, SDAI, account)]
    if (!shares) continue
    const assets = await getServerClient(gnosis.id)
      .readContract({ address: SDAI, abi: sexyDaiAbi, functionName: 'convertToAssets', args: [BigInt(shares)] })
    sexyDaiAssets[`${SDAI}:${shares}`.toLowerCase()] = String(assets)
  }

  // Per-account positions (ADR 0009). Empty while no test wallet has one: see docs/agent/e2e.md.
  const positions: Recorded['positions'] = {}
  const solanaAddresses = solanaWallets.map(w => solanaAddress(w.address))
  for (const { id, fetchPositions, fetchSolanaPositions } of adapters) {
    const found = fetchPositions ? await fetchPositions(createServerContext(), testAddresses)
      : await fetchSolanaPositions?.(createServerContext(), solanaAddresses)
    if (found) positions[id] = found.map(({ balance, ...position }) => ({ ...position, balance: balance.toString() }))
  }

  // Solana: the spot stablecoins and the jlTokens, as the Dashboard asks for them.
  const jupiter = results.find(r => r.id === 'jupiter-lend')!.result.opportunities
  const mints = [...solanaStablecoinMints.map(t => t.mint), ...jupiter.map(o => solanaAddress(o.poolTokenAddress))]
  const solana: Recorded['solana'] = { balances: {}, expected: [] }
  for (const address of [...solanaWallets.map(w => w.address), ...solanaStockAddresses]) {
    const { balances: found } = await getSolanaWalletBalances(solanaAddress(address), mints)
    found.forEach(({ balance, decimals, uiAmount }, mint) => {
      if (balance > BigInt(0)) solana.balances[`${mint}:${address}`] = { balance: balance.toString(), decimals, uiAmount }
    })
  }
  for (const wallet of solanaWallets) {
    for (const { symbol, mint } of wallet.holds) {
      const amount = await readSolanaHolding(wallet.address, mint)
      expect(amount, `${wallet.label} no longer holds ${symbol}: pick another wallet (docs/agent/e2e.md)`).toBeGreaterThan(2)
      solana.expected.push({ account: wallet.address, symbol, mint, amount })
    }
  }

  // Tokenized stocks (ADR 0017, 0019): the route's own answer. bTokens are also on chains left out above.
  mallowConfig.enabledChains = allChains
  const stockAccounts = stockAddresses.map(address => isEvmAddress(address) ? address : solanaAddress(address))
  const stocks: Recorded['stocks'] = { accounts: stockAccounts, answer: await readStocks(stockAccounts, false), logos: {} }
  // Public Solana RPCs refuse bursts (429): wait and ask again. What was read stays cached.
  for (let retry = 0; retry < 4 && stocks.answer.failures.wallets.length; retry++) {
    await new Promise(resolve => setTimeout(resolve, 12_000))
    stocks.answer = await readStocks(stockAccounts, false)
  }
  expect(stocks.answer.failures, 'a stock source is down').toEqual({ lists: [], wallets: [], prices: [] })
  for (const { symbol } of stockWallets.flatMap(w => w.holds)) {
    expect(stocks.answer.stocks.map(s => s.symbol), `no ${symbol} left: pick another wallet (docs/agent/e2e.md)`).toContain(symbol)
  }

  stocks.answer.stocks = stocks.answer.stocks.map(withoutCoinGeckoData)
    .map(stock => stock.priceSource === 'coingecko' ? { ...stock, value: stock.amount * stock.price! } : stock)
  await recordStockLogos(stocks.answer.stocks, stocks.logos)
  const stockCatalog = await recordStockCatalog(stocks.logos) // Explore (ADR 0018)

  const beefyIds = new Set(recordedAdapters.beefy.opportunities.map(o => o.id))
  type BeefyItem = { id: string; poolId?: string }
  const boosts = (await fetchJson<BeefyItem[]>('https://api.beefy.finance/boosts')).filter(b => beefyIds.has(b.id))
  const vaults = (await fetchJson<BeefyItem[]>('https://api.beefy.finance/vaults'))
    .filter(v => beefyIds.has(v.id) || boosts.some(b => b.poolId === v.id))

  const usd = async (from: string) => (await fetchJson<{ rates: { USD: number } }>(`https://api.frankfurter.dev/v1/latest?from=${from}&to=USD`)).rates.USD
  const btc = (await fetchJson<{ USD: { last: number } }>('https://blockchain.info/ticker')).USD.last

  const expected = await Promise.all(testWallets.flatMap(wallet => wallet.holds.map(async holding => {
    const amount = await readHolding(wallet.address, holding)
    expect(amount, `${wallet.label} no longer holds ${holding.adapter} ${holding.token}: pick another wallet (docs/agent/e2e.md)`).toBeGreaterThan(2)
    return { account: wallet.address, adapter: holding.adapter, chainId: holding.chainId, token: holding.token, amount }
  })))

  const recorded: Recorded = {
    recordedAt: new Date().toISOString(),
    adapters: recordedAdapters,
    balances,
    sexyDaiAssets,
    solana,
    stocks,
    stockCatalog,
    positions,
    beefy: { vaults, boosts },
    rates: { EUR: await usd('EUR'), JPY: await usd('JPY'), BTC: btc },
    expected,
  }
  writeFileSync(FILE, `${redactSecrets(JSON.stringify(recorded, null, 1))}\n`)
}, 600_000) // the stock volumes alone take a few minutes (ADR 0027)
