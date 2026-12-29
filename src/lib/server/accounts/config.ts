/**
 * Accounts (ADR 0021) are off unless EVERY one of these server settings is set and valid. Off = no account route
 * answers, no privacy page, nothing visible. PR previews get none of them (deploy/previews/mallow-previews.sh).
 */
export const ACCOUNT_ENV = [
  'BETTER_AUTH_URL', 'BETTER_AUTH_SECRET', 'DATABASE_URL', 'ACCOUNTS_KEY', 'ACCOUNTS_MAIL_FROM',
  'SCALEWAY_SECRET_KEY', 'SCALEWAY_PROJECT_ID', 'PRIVACY_CONTACT_NAME', 'PRIVACY_CONTACT_EMAIL',
] as const

type AccountEnv = typeof ACCOUNT_ENV[number]

export type AccountsConfig = {
  /** Our own origin: the only `Origin` the account routes accept. */
  origin: string;
  secret: string;
  /** AES-256 key of the saved settings. */
  dataKey: Buffer;
  mail: { from: string; secretKey: string; projectId: string };
  privacy: { name: string; email: string };
}

/** https only; http for a local run. */
function originOf(url: string): string | undefined {
  try {
    const { protocol, hostname, origin } = new URL(url)
    return protocol === 'https:' || (protocol === 'http:' && hostname === 'localhost') ? origin : undefined
  } catch {
    return undefined
  }
}

let warned = ''

/** Names only, never values. Silent when no account setting is set: a database alone (ADR 0022) asks for nothing. */
function off(problems: AccountEnv[], isAsked: boolean): null {
  const message = problems.join(', ')
  if (isAsked && message !== warned) {
    warned = message
    console.warn(`Accounts are off: missing or invalid ${message}`)
  }
  return null
}

export function getAccountsConfig(env: Record<string, string | undefined> = process.env): AccountsConfig | null {
  const value = (name: AccountEnv) => env[name]?.trim() ?? ''
  const origin = originOf(value('BETTER_AUTH_URL'))
  const dataKey = Buffer.from(value('ACCOUNTS_KEY'), 'base64')

  const invalid = ACCOUNT_ENV.filter(name => !value(name)
    || (name === 'BETTER_AUTH_URL' && !origin)
    || (name === 'BETTER_AUTH_SECRET' && value(name).length < 32)
    || (name === 'ACCOUNTS_KEY' && dataKey.length !== 32))
  if (invalid.length > 0) return off(invalid, ACCOUNT_ENV.some(name => name !== 'DATABASE_URL' && value(name)))

  return {
    origin: origin!,
    secret: value('BETTER_AUTH_SECRET'),
    dataKey,
    mail: { from: value('ACCOUNTS_MAIL_FROM'), secretKey: value('SCALEWAY_SECRET_KEY'), projectId: value('SCALEWAY_PROJECT_ID') },
    privacy: { name: value('PRIVACY_CONTACT_NAME'), email: value('PRIVACY_CONTACT_EMAIL') },
  }
}
