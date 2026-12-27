import axios, { AxiosRequestConfig } from 'axios';
import SettingsService from './settingsService';
import { createHash, createHmac } from 'crypto';
import { stringify } from 'querystring';
import getNewNonce from './getNewNonce';
import { buildKrakenBalancesOnly, buildKrakenPositions, KrakenAllocation, KrakenBalanceResult, KrakenStrategy } from './krakenEarn';

class RequestQueue {
  private queue: Promise<void> = Promise.resolve();

  add<T>(requestFn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => requestFn());
    // Swallow failures here (the caller still gets them): one rejected call must not block the next ones.
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}

// Create a global instance of the queue
const requestQueue = new RequestQueue()

const postWithQueue = <T>(url: string, data, extra: AxiosRequestConfig) => {
  return requestQueue.add(() => axios.post<KrakenResponse<T>>(url, data, extra))
}

function getKrakenSignature(endpoint, data, secret) {
  let encoded;
  if (typeof data === 'string') {
    const jsonData = JSON.parse(data);
    encoded = jsonData.nonce + data;
  } else if (typeof data === 'object') {
    const dataStr = stringify(data);
    encoded = data.nonce + dataStr;
  } else {
    throw new Error('Invalid data type');
  }
  const sha256Hash = createHash('sha256').update(encoded).digest();
  const message = endpoint + sha256Hash.toString('binary');
  const hmac = createHmac('sha512', Buffer.from(secret, 'base64'));
  hmac.update(message, 'binary');
  const signature = hmac.digest('base64');
  return signature;
}

type KrakenResponse<T> = {
  error: unknown[];
  result: T;
}

type Paged<T> = { items: T[]; next_cursor?: string | null }

const krakenPost = async <T>(endpoint: string, params: Record<string, string>, apiKey: string, apiSecret: string): Promise<T> => {
  const payload = { nonce: getNewNonce(), ...params }
  const headers = {
    'api-key': apiKey,
    'api-sign': getKrakenSignature(endpoint, payload, apiSecret)
  }
  const response = await postWithQueue<T>(`/api/exchanges/kraken${endpoint}`, payload, { headers })
  if (response.data.error.length > 0) {
    throw new Error(`Kraken ${endpoint}: ${JSON.stringify(response.data.error)}`)
  }
  return response.data.result
}

// Live responses fit in one page (91 strategies, no next_cursor). The cap and the repeated-cursor
// check only guard against a looping cursor, which would burn the Kraken and `exchanges` budgets.
const MAX_PAGES = 10

const krakenPostAllPages = async <T>(endpoint: string, params: Record<string, string>, apiKey: string, apiSecret: string): Promise<T[]> => {
  const items: T[] = []
  const seen = new Set<string>()
  let cursor: string | null | undefined
  for (let pages = 0; pages < MAX_PAGES; pages++) {
    const page = await krakenPost<Paged<T>>(endpoint, cursor ? { ...params, cursor } : params, apiKey, apiSecret)
    items.push(...(page.items ?? []))
    cursor = page.next_cursor
    if (!cursor) return items
    if (seen.has(cursor)) break
    seen.add(cursor)
  }
  console.warn(`getKrakenBalances: ${endpoint} pagination stopped (repeated cursor or ${MAX_PAGES} pages)`)
  return items
}

export async function getKrakenBalances(onFailure?: () => void): Promise<YieldPositionExchange[]> {
  const apiKey = SettingsService.getSettings().apiKeys.krakenApiKey
  const apiSecret = SettingsService.getSettings().apiKeys.krakenApiSecret
  if (!apiKey || !apiSecret) {
    return []
  }
  let balances: KrakenBalanceResult
  try {
    balances = await krakenPost<KrakenBalanceResult>('/0/private/Balance', {}, apiKey, apiSecret)
  } catch (error) {
    console.error('getKrakenBalances: error', error instanceof Error ? error.message : error)
    onFailure?.()
    return []
  }
  try {
    const allocations = await krakenPostAllPages<KrakenAllocation>('/0/private/Earn/Allocations', { hide_zero_allocations: 'true' }, apiKey, apiSecret)
    const strategies = await krakenPostAllPages<KrakenStrategy>('/0/private/Earn/Strategies', {}, apiKey, apiSecret)
    return buildKrakenPositions(balances, allocations, strategies)
  } catch (error) {
    // e.g. a key without the Earn permission: keep the balances, without Earn names and rates.
    console.error('getKrakenBalances: Earn unavailable, balances only', error instanceof Error ? error.message : error)
    return buildKrakenBalancesOnly(balances)
  }
}
