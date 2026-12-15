import { AdapterError, type AdapterErrorKind } from './errors'
import type { AdapterResult } from './types'

/**
 * Wire format of GET /api/adapters/<id>. JSON has no bigint nor Date: they are tagged
 * ({ $bigint: '123' }, { $date: iso }) and revived by `parseAdapterResult`.
 * Errors are sent as { kind, message, source }.
 */

type WireError = { kind: AdapterErrorKind; message: string; source?: string }

export type AdapterWireError = { error: WireError }

function replacer(this: Record<string, unknown>, key: string, value: unknown) {
  if (typeof value === 'bigint') return { $bigint: value.toString() }
  if (this[key] instanceof Date) return { $date: (this[key] as Date).toISOString() }
  return value
}

function reviver(_key: string, value: unknown) {
  if (value && typeof value === 'object') {
    const tagged = value as { $bigint?: unknown; $date?: unknown }
    if (typeof tagged.$bigint === 'string') return BigInt(tagged.$bigint)
    if (typeof tagged.$date === 'string') return new Date(tagged.$date)
  }
  return value
}

/** viem / ethers errors can embed the RPC URL, whose path is the Alchemy API key: never send it. */
export function redactSecrets(text: string): string {
  const withoutAlchemyKeys = text.replace(/(\.g\.alchemy\.com\/v2\/)[^\s"'&)\]\\]+/g, '$1***')
  const apiKey = typeof process !== 'undefined' ? process.env.ALCHEMY_API_KEY : undefined
  return apiKey ? withoutAlchemyKeys.split(apiKey).join('***') : withoutAlchemyKeys
}

function toWireError(error: AdapterError): WireError {
  return {
    kind: error.kind,
    message: redactSecrets(error.message),
    source: error.source ? redactSecrets(error.source) : undefined,
  }
}

/** `fetchedAt`: epoch ms when the server computed the result (it may come from the server cache). */
export function serializeAdapterResult(result: AdapterResult, fetchedAt: number): string {
  return JSON.stringify({
    fetchedAt,
    opportunities: result.opportunities,
    partialFailures: result.partialFailures.map(({ chainId, error }) => ({ chainId, error: toWireError(error) })),
  }, replacer)
}

export function serializeAdapterError(error: AdapterError): string {
  return JSON.stringify({ error: toWireError(error) } satisfies AdapterWireError)
}

function fromWireError(wire: WireError): AdapterError {
  return new AdapterError(wire.kind, wire.message, { source: wire.source })
}

export function parseAdapterResult(text: string): AdapterResult & { fetchedAt: number } {
  const body = JSON.parse(text, reviver)
  return {
    fetchedAt: body.fetchedAt,
    opportunities: body.opportunities,
    partialFailures: (body.partialFailures as { chainId?: number; error: WireError }[])
      .map(({ chainId, error }) => ({ chainId, error: fromWireError(error) })),
  }
}

export function parseAdapterError(text: string): AdapterError | undefined {
  try {
    const body = JSON.parse(text) as Partial<AdapterWireError>
    return body.error ? fromWireError(body.error) : undefined
  } catch {
    return undefined
  }
}
