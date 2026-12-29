import { CODE_TTL_SECONDS, MAIL_TIMEOUT_MS } from '../limits'
import type { AccountsConfig } from './config'

/**
 * Scaleway Transactional Email, `fr-par`, without SDK:
 * https://www.scaleway.com/en/docs/transactional-email/api-cli/send-emails-with-api/
 */
export const SCALEWAY_EMAILS_URL = 'https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails'

/** A short plain mail with the code and no tracking. Throws when the provider refuses it. */
export async function sendCode(mail: AccountsConfig['mail'], to: string, code: string): Promise<void> {
  const response = await fetch(SCALEWAY_EMAILS_URL, {
    method: 'POST',
    headers: { 'X-Auth-Token': mail.secretKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project_id: mail.projectId,
      from: { email: mail.from, name: 'mallow' },
      to: [{ email: to }],
      subject: 'Your mallow sign-in code', // Scaleway wants 10 characters or more
      text: `Your sign-in code for mallow is ${code}\n\nIt works for ${CODE_TTL_SECONDS / 60} minutes. `
        + 'If you did not ask for it, ignore this email.\n',
    }),
    signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`The mail provider answered ${response.status}`)
}
