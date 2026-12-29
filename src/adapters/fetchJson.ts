import { AdapterError, kindFromHttpStatus } from './errors'
import type { FetchJsonInit } from './types'

/** fetch + JSON with failure classification. Works in the browser (relative /api/ URLs) and in Node. */
export async function fetchJson<T>(url: string, init: FetchJsonInit & { signal?: AbortSignal } = {}): Promise<T> {
  const method = init.method ?? (init.body === undefined ? 'GET' : 'POST')
  let res: Response
  try {
    res = await fetch(url, {
      method,
      headers: {
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    })
  } catch (error) {
    const code = (error as { cause?: { code?: string } })?.cause?.code
    const kind = code === 'ENOTFOUND' ? 'endpoint_gone' : 'transient'
    throw new AdapterError(kind, `${method} ${url}: ${(error as Error).message}${code ? ` (${code})` : ''}`, { source: url, cause: error })
  }
  if (res.redirected && typeof window === 'undefined') {
    const requestedHost = new URL(url).host
    if (new URL(res.url).host !== requestedHost) {
      throw new AdapterError('endpoint_gone', `${method} ${url}: redirected to ${res.url}`, { source: url })
    }
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    const snippet = body.replace(/\s+/g, ' ').slice(0, 300)
    throw new AdapterError(kindFromHttpStatus(res.status), `${method} ${url}: HTTP ${res.status}${snippet ? ` ${snippet}` : ''}`, { source: url })
  }
  try {
    return (await res.json()) as T
  } catch (error) {
    // Timed out while reading the body: says nothing about its shape.
    if (init.signal?.aborted) throw new AdapterError('transient', `${method} ${url}: timed out`, { source: url, cause: error })
    throw new AdapterError('schema_changed', `${method} ${url}: response is not JSON`, { source: url, cause: error })
  }
}

type GraphqlResponse<T> = {
  data?: T;
  errors?: { message: string; status?: string; extensions?: { code?: string } }[];
}

/** POST a GraphQL query through ctx.fetchJson. GraphQL validation errors → schema_changed. */
export async function fetchGraphql<T>(
  fetcher: <R>(url: string, init?: FetchJsonInit) => Promise<R>,
  url: string,
  query: string,
  variables: Record<string, unknown> = {}
): Promise<T> {
  const body = await fetcher<GraphqlResponse<T>>(url, { method: 'POST', body: { query, variables } })
  if (body.errors?.length) {
    const message = body.errors.map(e => e.message).join('; ')
    const isValidation = body.errors.some(e =>
      e.status === 'GRAPHQL_VALIDATION_FAILED' ||
      e.extensions?.code === 'GRAPHQL_VALIDATION_FAILED' ||
      /Cannot query field|Unknown argument|Unknown type|Field .* argument/.test(e.message)
    )
    throw new AdapterError(isValidation ? 'schema_changed' : 'transient', `GraphQL ${url}: ${message}`, { source: url })
  }
  if (!body.data) {
    throw new AdapterError('schema_changed', `GraphQL ${url}: no data`, { source: url })
  }
  return body.data
}
