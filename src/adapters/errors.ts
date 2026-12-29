import { isAxiosError } from 'axios'

/**
 * - endpoint_gone: the source no longer exists (404/410, redirected away, DNS failure, no contract code).
 * - schema_changed: the source answers but not in the shape we read (GraphQL validation, missing fields).
 * - transient: timeout, rate limit, 5xx, network blip. Retry later.
 * - unexpected: anything else (usually a bug in the adapter).
 */
export type AdapterErrorKind = 'endpoint_gone' | 'schema_changed' | 'transient' | 'unexpected'

export class AdapterError extends Error {
  readonly kind: AdapterErrorKind
  readonly source?: string

  constructor(kind: AdapterErrorKind, message: string, options: { source?: string; cause?: unknown } = {}) {
    super(message, { cause: options.cause })
    this.name = 'AdapterError'
    this.kind = kind
    this.source = options.source
  }
}

export function kindFromHttpStatus(status: number): AdapterErrorKind {
  if (status === 404 || status === 410 || status === 401 || status === 403) return 'endpoint_gone'
  if (status === 408 || status === 429 || status >= 500) return 'transient'
  if (status >= 300 && status < 400) return 'endpoint_gone'
  return 'schema_changed' // other 4xx: the API rejects the request we send
}

/** Throw schema_changed when a field the adapter reads is missing or has the wrong type. */
export function assertShape(condition: unknown, message: string, source?: string): asserts condition {
  if (!condition) {
    throw new AdapterError('schema_changed', message, { source })
  }
}

const TRANSIENT_CODES = ['TIMEOUT', 'SERVER_ERROR', 'NETWORK_ERROR', 'ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']

const VIEM_NETWORK_ERRORS = ['HttpRequestError', 'TimeoutError', 'RpcRequestError', 'LimitExceededRpcError', 'InternalRpcError']

/** The RPC didn't answer, whatever viem (`cause`) or ethers (`error`) wrapped around it. */
function isRpcFailure(error: unknown, depth = 0): boolean {
  const e = error as { name?: string; code?: unknown; message?: string; cause?: unknown; error?: unknown } | undefined
  if (!e || typeof e !== 'object' || depth > 6) return false
  // The node answered: the call itself failed.
  if (e.code === 3 || e.name === 'ContractFunctionRevertedError' || e.name === 'ExecutionRevertedError' || /execution reverted/i.test(e.message ?? '')) return false
  return VIEM_NETWORK_ERRORS.includes(e.name ?? '') || isRpcFailure(e.cause, depth + 1) || isRpcFailure(e.error, depth + 1)
}

/** Turn anything an adapter throws (viem, ethers, axios, fetch…) into an AdapterError. */
export function toAdapterError(error: unknown, source?: string): AdapterError {
  // By name too: a shared refresh can throw the class of the other server bundle (see processState).
  if (error instanceof AdapterError || (error as Error | undefined)?.name === 'AdapterError') return error as AdapterError
  const e = error as { name?: string; code?: string; message?: string; shortMessage?: string; status?: number; cause?: { code?: string } }
  const message = e?.shortMessage || e?.message || String(error)

  if (isAxiosError(error)) {
    if (error.response) return new AdapterError(kindFromHttpStatus(error.response.status), message, { source, cause: error })
    if (error.code === 'ENOTFOUND') return new AdapterError('endpoint_gone', message, { source, cause: error })
    return new AdapterError('transient', message, { source, cause: error })
  }
  // viem
  if (e?.name === 'ContractFunctionZeroDataError' || /returned no data \("0x"\)/.test(message)) {
    return new AdapterError('endpoint_gone', message, { source, cause: error })
  }
  if (e?.name === 'AbiDecodingZeroDataError' || e?.name === 'ContractFunctionRevertedError') {
    return new AdapterError('schema_changed', message, { source, cause: error })
  }
  // Before CALL_EXCEPTION below: ethers reports a call that got no answer as a failed call.
  if (isRpcFailure(error)) {
    return new AdapterError('transient', message, { source, cause: error })
  }
  // ethers v5 / node
  if (e?.code === 'CALL_EXCEPTION') return new AdapterError('endpoint_gone', message, { source, cause: error })
  if (TRANSIENT_CODES.includes(e?.code || '') || TRANSIENT_CODES.includes(e?.cause?.code || '')) {
    return new AdapterError('transient', message, { source, cause: error })
  }
  if (e?.cause?.code === 'ENOTFOUND') return new AdapterError('endpoint_gone', message, { source, cause: error })
  if (e?.name === 'TypeError' && /Cannot read properties of (undefined|null)/.test(message)) {
    // The adapter read a field that is not there anymore.
    return new AdapterError('schema_changed', message, { source, cause: error })
  }
  return new AdapterError('unexpected', message, { source, cause: error })
}
