import CountMeButton from './CountMeButton'
import PrivacySection from './PrivacySection'

/** What the usage counters record (ADR 0020). Change it with src/lib/counters.ts. */
const VisitCountersPrivacy = () => (
  <PrivacySection title='Counting visits'>
    <p>
      To know roughly how much mallow is used, we count visits per day and per month, new or returning, the use of the
      Stable and Stocks tabs, how many times an address is checked, and how many wallets a Dashboard has, as a range.
    </p>
    <p>
      Your browser only sends the name of what to count: never a wallet address, a balance, an email, an exchange name
      or the address of the page you are on. Only a total per day is stored, for 25 months, on mallow&apos;s server,
      without your IP address or your browser&apos;s name. No cookie, no visitor ID, no outside analytics service.
    </p>
    <p>
      To count you once, your browser keeps the dates and the names of what it already sent, for 13 months at most.
      To limit requests, the server holds your IP address in memory for about a minute: it is not part of the counts.
    </p>
    <p>
      This is about the counters only. To show a portfolio, your browser sends its wallet addresses to mallow&apos;s
      server, which reads their balances, and the web server may keep a log of the pages asked for, which can include
      an address.
    </p>
    <CountMeButton />
  </PrivacySection>
)

export default VisitCountersPrivacy
