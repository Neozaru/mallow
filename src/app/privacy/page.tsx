import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getAccountsConfig } from '@/lib/server/accounts/config'

// The name and contact are server settings: read at each request, never at build time.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Privacy - Mallow' }

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className='pb-5'>
    <h2 className='pb-1 text-xl font-bold'>{title}</h2>
    {children}
  </section>
)

/**
 * The one privacy page of the site (ADR 0021, shared with the usage counters of ADR 0020, which add their section
 * here). Today it only has something to say when accounts are on: without them it doesn't exist.
 */
const Privacy = () => {
  const config = getAccountsConfig()
  if (!config) notFound()
  const { name, email } = config.privacy

  return (
    <main className='mx-auto max-w-2xl p-5 text-white'>
      <p className='pb-4'><Link href='/dashboard' className='underline'>← Back to mallow</Link></p>
      <h1 className='pb-4 text-3xl font-bold'>Privacy</h1>
      <p className='pb-5'>An account is optional. Without one, your wallets and settings stay in your browser.</p>

      <Section title='Who is responsible'>
        <p>{name}. Contact: <a href={`mailto:${email}`} className='underline'>{email}</a></p>
      </Section>
      <Section title='What an account keeps'>
        <ul className='list-disc pl-5'>
          <li>Your email address.</li>
          <li>Your wallet addresses and manual positions, encrypted.</li>
          <li>The dates you signed in. No IP address or browser name is kept with them.</li>
        </ul>
        <p className='pt-2'>Exchange API keys are never saved on our server.</p>
        <p className='pt-2'>Apart from accounts, the server&apos;s logs may hold IP addresses and the pages asked.</p>
      </Section>
      <Section title='Why'>
        <p>To save your settings and find them on another device, at your request (performance of a contract).</p>
      </Section>
      <Section title='Who else receives it'>
        <ul className='list-disc pl-5'>
          <li>OVH, which hosts the server.</li>
          <li>Scaleway, which sends the emails with the sign-in codes.</li>
          <li>The storage provider of the backups, which only receives encrypted files.</li>
          <li>The RPC providers and public data services that read balances: wallet addresses, as without an account.</li>
        </ul>
      </Section>
      <Section title='How long'>
        <p>
          Until you delete the account. An account unused for 2 years gets a warning email, then is deleted. Backups are
          kept 30 days.
        </p>
      </Section>
      <Section title='Your rights'>
        <p>
          Access, correction, deletion and export: the account window of the Dashboard exports and deletes your account,
          or write to the address above. You can also complain to the{' '}
          <a href='https://www.cnil.fr/fr/plaintes' className='underline'>CNIL</a>, the French data protection authority.
        </p>
      </Section>
      <Section title='Cookie'>
        <p>One, only when you sign in, to stay signed in. No tracking.</p>
      </Section>
    </main>
  )
}

export default Privacy
