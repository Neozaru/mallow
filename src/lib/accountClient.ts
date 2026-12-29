/** Calls of the account routes (ADR 0021), from the browser. */
export class AccountError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super(`Account request failed: ${status}`)
  }
}

export const UNAVAILABLE_MESSAGE = 'Accounts can\'t be reached right now. Your wallets and manual positions stay in this browser. Try again later.'

export async function accountRequest<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const response = await fetch(path ? `/api/account/${path}` : '/api/account', {
    method,
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new AccountError(response.status, data.error)
  return data as T
}
