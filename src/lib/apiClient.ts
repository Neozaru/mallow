/** Error of a call to our API routes. `shortMessage` mirrors viem/wagmi errors, which the UI reads. */
export type ApiError = Error & { shortMessage?: string }

/** Browser → our own Next.js API routes (src/pages/api). The only way the front-end reads the chain. */
export async function apiRequest<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => undefined)
  if (!res.ok) {
    const message = json?.error ?? `${url}: HTTP ${res.status}`
    throw Object.assign(new Error(message), { shortMessage: message })
  }
  return json as T
}
