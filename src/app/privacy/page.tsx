import type { Metadata } from 'next'
import { connection } from 'next/server'
import Layout from '@/components/Layout'
import VisitCountersPrivacy from '@/components/VisitCountersPrivacy'

export const metadata: Metadata = {
  title: 'Privacy - Mallow',
}

const Privacy = async () => {
  await connection() // the contact is read at run time, never at build time
  const contact = process.env.PRIVACY_CONTACT?.trim()

  return (
    <Layout page='privacy'>
      <div className='flex flex-col gap-8 p-5'>
        <header className='flex flex-col gap-3'>
          <h1 className='text-3xl'>Privacy</h1>
          <p>
            This site is run by the mallow project.
            {contact && <> Questions about your data: <a className='underline' href={`mailto:${contact}`}>{contact}</a></>}
          </p>
        </header>
        {/* One <PrivacySection> per subject: add the next one here. */}
        <VisitCountersPrivacy />
      </div>
    </Layout>
  )
}

export default Privacy
