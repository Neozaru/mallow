# ADR 0021: simple accounts, to find your settings on another device

- Status: **Accepted**: Neozaru asked for the first version, with the recommended options, on 2026-12-29. Storage
  changed the same day, by Neozaru's decision: one database server, PostgreSQL (ADR 0022), and no SQLite.
- Date: 2026-12-29
- Scope: issue #117, step 1 (sections 8 and 9). Amends ADR 0022 (the database now also keeps the accounts) and
  `CLAUDE.md`. Against ADR 0007's order, the record and the code are in the same PR, as Neozaru asked.

**In plain words**

1. An account is optional. Without one, mallow works as today, in the browser.
2. You type your email, we send a 6-digit code, you are in. No password. Google comes next.
3. The sign-in library runs inside the app ([Better Auth](https://better-auth.com)). Accounts are in our PostgreSQL (ADR 0022).
4. Saved: wallets and manual positions. **Never the exchange API keys.** Nothing in the browser is replaced without asking.
5. You can export and delete your account from the app. A privacy page comes with the first version.

## 1. Sign-in

| | **Better Auth** (recommended) | Logto (own service) | Keycloak (own service) |
|---|---|---|---|
| What | Library inside the Next.js app | Second service + PostgreSQL | Second service (Java) + database |
| Licence | [MIT](https://registry.npmjs.org/better-auth/latest) | [MPL 2.0](https://raw.githubusercontent.com/logto-io/logto/master/LICENSE) | [Apache 2.0](https://raw.githubusercontent.com/keycloak/keycloak/main/LICENSE.txt) |
| Maintained | [1.7.32, 23 December](https://github.com/better-auth/better-auth/releases) | [1.47.0, 7 December](https://github.com/logto-io/logto/releases) | [26.8.4, 21 December](https://github.com/keycloak/keycloak/releases) |
| Email code | [plugin included](https://better-auth.com/docs/plugins/email-otp) | [built in](https://docs.logto.io/end-user-flows/sign-up-and-sign-in) | [needs a third-party extension](https://keycloakpro.com/blogs/keycloak-magic-link-email-otp-passwordless-login) |
| Google | [included](https://better-auth.com/docs/authentication/google) | [built in](https://docs.logto.io/end-user-flows/sign-up-and-sign-in) | [built in](https://www.keycloak.org/docs/latest/server_admin/index.html) |
| Memory | No extra process (added memory not measured) | [8 GiB minimum advised](https://docs.logto.io/logto-oss/get-started-with-oss) | [750 MB at least, 2 GB advised](https://www.keycloak.org/server/containers) |
| To operate | Our database to back up, library updates | Two more containers, their updates | Same, and the heaviest to configure |
| To leave | Users are in our own tables | Users are in its PostgreSQL | Export through its tools |

Recommendation, **Better Auth**: one container stays one container. Leaving is easy: there are no passwords, so another
system only needs the email list, and people sign in by code again.

- Cost of the choice: security is now our update job. It has had
  [several advisories](https://github.com/better-auth/better-auth/security/advisories) in 2026. Pin the exact version
  (1.7.32 or later) and read that page at each update and in the code audit (ADR 0013).
- New dependency: `better-auth` (pinned to 1.7.32), nothing else (`pg` came with ADR 0022). Its telemetry is [off by default](https://better-auth.com/docs/reference/telemetry); we also turn it off.
- Its catch-all handler is **not** mounted: fixed routes under `/api/account` call the few functions used (send a code,
  sign in, sign out, delete). Its many other endpoints (passwords, profile, email change) don't exist on the site.
- Rejected: Auth.js (NextAuth), now [maintained by the Better Auth team, which points new projects to Better Auth](https://github.com/nextauthjs/next-auth/discussions/13252);
  hosted services (Clerk, Auth0: not self-hosted open source); writing it ourselves.

## 2. Email

**A code, not a password or a link.**

| | For | Against |
|---|---|---|
| **6-digit code** (recommended) | Read it on the phone, type it on the computer. No password stored | Needs email at each new sign-in |
| Link | One tap | Signs in wherever the mail app opens it, often not your browser; mail scanners can use it up |
| Password | No email to sign in | Hashes to protect, and reset still needs email |

Sending:

| Provider | Free, then | Note |
|---|---|---|
| **Scaleway TEM** (recommended) | [300 a month, then €0.40 per 1,000 from 2027-01-01](https://www.scaleway.com/en/transactional-email-tem/pricing-update-january-2027/) | French, no monthly fee |
| Brevo | [300 a day](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) | French, [data in the EU](https://help.brevo.com/hc/en-us/articles/360001005510-Data-storage-location). A review says free mails [carry its logo](https://www.emailsoftwareinsights.com/reviews/brevo/pricing/free-plan/) (not checked) |
| Resend | [100 a day, 3,000 a month](https://resend.com/pricing) | [Processes data in the US](https://resend.com/legal/privacy-policy): one more thing to declare |
| Our own mail server | free | OVH [leaves port 25 open on dedicated servers](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/dedicated-servers/mail-sending-optimization) but blocks spam. A new sender has no reputation; we would run it |

Called with `fetch`, no SDK: `POST https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails`
([send guide](https://www.scaleway.com/en/docs/transactional-email/api-cli/send-emails-with-api/)). Changing provider is
one function and the DNS records.

**Not landing in spam.** On 2026-12-29, `mallow.money` has [no MX](https://dns.google/resolve?name=mallow.money&type=MX),
[no SPF](https://dns.google/resolve?name=mallow.money&type=TXT) and [no DMARC](https://dns.google/resolve?name=_dmarc.mallow.money&type=TXT).
Send from a subdomain (`signin@mail.mallow.money`) with:

- SPF and DKIM, with the values the provider shows. [Gmail asks every sender](https://support.google.com/a/answer/81126) for one of them; set both.
- DMARC, starting with `p=none`.
- An MX record: [optional at Scaleway, but advised](https://www.scaleway.com/en/docs/transactional-email/how-to/authenticate-domain/).
- A short plain mail with the code and no tracking. Test with a Gmail and an Outlook address before launch.

## 3. Storage

**The PostgreSQL of ADR 0022**, one server per environment. No second database.

- Through `src/lib/server/db`: the same `DATABASE_URL`, the same connection pool (Better Auth
  [takes a `pg` pool](https://better-auth.com/docs/adapters/postgresql)), the same numbered migrations.
- All tables are named `accounts_*`: Better Auth's four (`user`, `session`, `identity` for its `account`,
  `verification`), the saved `settings`, and the ids and dates of deleted accounts (`deletions`).
- **Database down:** nobody can sign in or save, and the page says so. The browser keeps its list and the rest of mallow
  works. Nothing in the browser is removed or replaced because of it; a change made meanwhile is sent once it is back.
- Rejected: a SQLite file (the first choice here; Neozaru wants one database server and no SQLite); Better Auth creating
  its tables itself at run time (`getMigrations`: a second way to change the schema); a schema or database of their own
  (a second connection setting).

| Need | How |
|---|---|
| Where | The volume of the environment's database (`db-staging-data`, `db-prod-data`). Never shared |
| Backup | Host timer, nightly: `pg_dump` of the data of the `accounts_*` tables only, encrypted before it touches the disk, copied off the server, kept 30 days |
| Restore | Stop the app, empty the tables and load the dump in one transaction, start: the app deletes again the accounts listed in `accounts_deletions` (also copied with the backups, in case the database is lost). Tried once on staging before launch |
| Migrate | Migration 2 of `src/lib/server/db/migrations.ts`, applied on first use, also with accounts off (the tables are then empty). A test compares them with what Better Auth asks for: after a library update that needs more, add the next migration |
| Rollback | Migrations only add (tables, columns), so the previous image still runs. Staging migrates on merge, prod on promote, after a fresh backup |

## 4. What is saved

The settings JSON in its current format, **without `apiKeys`**: `{ onChainAccounts, manualPositions }`. The server
refuses any other field (400) and checks each value and the size. The local file and its Export button don't change.

**Exchange API keys and secrets are never saved on our server.** As today, the exchange proxy routes pass on each
request's key id and signature (and the OKX passphrase), without storing them. Accounts don't touch that.

Protection of the link between an email and wallet addresses:

- The saved settings are encrypted in the database (AES-256-GCM, `node:crypto`), with a key that is only in the server's
  env file and your password manager. A stolen database or backup then shows emails, not wallets.
- No IP address or browser name in the session table (Better Auth has [columns for both](https://github.com/better-auth/better-auth/blob/main/packages/core/src/db/get-tables.ts): leave them empty).
- Logs never contain an email, a code or settings.

| What leaks | What it reveals |
|---|---|
| Database or a backup | Emails, sign-in dates, who has an account |
| The same **and** the key, or a hacked server | Each email's wallet addresses, so their public history and balances on-chain, plus manual positions (names, USD amounts). A target for phishing or worse |
| Never, from this database | Exchange keys, private keys, passwords (none) |

A hacked server is the case encryption doesn't cover. End-to-end encryption would, but needs a passphrase that, once
lost, loses the data: not in this version.

## 5. First sign-in and two devices

| Account | Browser | What happens |
|---|---|---|
| empty | has data | "Save 3 wallets and 1 manual position to your account?" |
| has data | empty | Loaded |
| same | same | Nothing |
| has data | has different data | Asks: **Merge** (default), Use the account's, Use this browser's |

- Merge keeps everything: wallets by address (Solana case-sensitive), manual positions by id, both kept if they differ.
- Before your answer replaces the browser's list, a copy stays in the browser and Export is offered. A list loaded
  by itself later (changed on another device) leaves that copy as it is.
- After that, each change is sent to the account, which has a version number. The browser remembers the last version
  it got. Server newer and nothing changed here: loaded. Server newer **and** unsent changes here: same question.
- A removed wallet comes back if you choose Merge with a device that still has it. Accepted for the first version.
- Sign out keeps the data in the browser, with a box to remove it. Another account signing in there is a first sign-in.
- API keys stay in their browser: a new device asks for them again. The dialog says so.

```text
┌───────────────────────┐   ┌───────────────────────┐   ┌───────────────────────┐
│ ✕  Sign in            │   │ ✕  Check your email   │   │ ✕  Two lists          │
│                       │   │                       │   │                       │
│ Find your wallets on  │   │ Code sent to          │   │ Account:  2 wallets   │
│ another device.       │   │ you@example.com       │   │ Here:     3 wallets,  │
│ Optional.             │   │                       │   │           1 position  │
│                       │   │ [ _ _ _ _ _ _ ]       │   │                       │
│ Email                 │   │                       │   │ [▓ Merge both      ▓] │
│ [ you@example.com   ] │   │ [▓ Sign in         ▓] │   │ [ Use the account's ] │
│ [▓ Email me a code ▓] │   │                       │   │ [ Use this browser's] │
│                       │   │ Send again (in 60 s)  │   │                       │
│ Exchange keys stay in │   │ Other email           │   │ Export this browser's │
│ this browser. Privacy │   │                       │   │ list first            │
└───────────────────────┘   └───────────────────────┘   └───────────────────────┘
      Google button: step 2, above the email field
```

## 6. User rights (site run from France)

In the account dialog, from the first version:

- **Export**: a JSON file with the email, dates and saved settings.
- **Delete account**: removes every row at once; asks a new code if the sign-in is older than a day. Backups forget it
  within 30 days. The browser keeps its local data.

A `/privacy` page, linked from the sign-in dialog, with what [GDPR art. 13](https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre3) asks.
It is **the same page as in ADR 0020** (usage counters): one `/privacy` for the site. This step creates it; the counters
add their section and "Don't count me" to it, and then it also shows with accounts off (today it is a 404 then). The
name and contact address are server settings (`PRIVACY_CONTACT_NAME`, `PRIVACY_CONTACT_EMAIL`), never written in the
repo; without them accounts stay off. ADR 0020 recommends the project name and `privacy@mallow.money`: set those.

| Item | Text |
|---|---|
| Who | The name and contact address from the server settings |
| What | Email, wallet addresses, manual positions, sign-in dates. Server logs: IP address and pages asked |
| Why, on what basis | To save and sync your settings, at your request (contract) |
| Who receives it | OVH (server), the backup host, Scaleway (email), Google (added with step 2), the RPC providers and data services (wallet addresses, to read balances, as today) |
| Kept | Until you delete the account. Unused for 2 years: a warning email, then deleted ([CNIL's advised delay](https://www.cnil.fr/fr/questions-reponses-sur-les-referentiels-relatifs-la-gestion-des-activites-commerciales-et-des)). Backups 30 days |
| Rights | Access, correction, deletion, export, and a complaint to the CNIL |
| Cookie | One, to stay signed in. [No consent banner needed](https://www.cnil.fr/fr/cookies-et-autres-traceurs/regles/cookies/lignes-directrices-modificatives-et-recommandation) |

Also: a legal notice naming the host ([LCEN art. 1-1](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000049568614):
a non-professional publisher may stay anonymous there), a one-page record of processing, and on a leak a
[report to the CNIL within 72 hours](https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre4).
This is a plan, not legal advice.

## 7. Security

**Sessions.** Stored in the database, 30 days, renewed by use. "Sign out everywhere" is not in the first version.

**Cookie.** `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`. PR previews (`preview-N.mallow.money`) are the
[same site](https://developer.mozilla.org/en-US/docs/Glossary/Site) as `mallow.money`, so:

- `SameSite` doesn't stop them: every account route that changes something checks `Origin` against our own address.
  Better Auth does it for its routes, [not for ours](https://better-auth.com/docs/reference/security).
- They could set a cookie for the whole domain and sign a visitor in to someone else's account. A
  [`__Host-` cookie can't be overridden that way](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie).
  Better Auth [adds `__Secure-` in front of custom names](https://github.com/better-auth/better-auth/blob/main/packages/better-auth/src/cookies/index.ts),
  so set `useSecureCookies: false`, the full name and `secure: true` ourselves, and test the `Set-Cookie` header.

**PR previews never reach accounts.** No auth secret, mail key or database in them (they already have no secret, no
`DATABASE_URL` and no access to the host, ADR 0011), and accounts are off unless all are set. Still: a preview's page is
unreviewed code. **Never type an email code into a preview.** It shows no sign-in, so one that does is a red flag.

**Rate limits.** The auth and account routes call `rateLimited()` like the others. Codes: 3 per address per 15 minutes,
and 200 mails a day in total (bounds the bill and abuse; an attacker can use up a day's quota, signed-in people aren't
affected). A code lives 5 minutes, 3 tries, [stored hashed](https://better-auth.com/docs/plugins/email-otp) (the default
is plain). Better Auth's own limiter [trusts `X-Forwarded-For` by default](https://better-auth.com/docs/concepts/rate-limit):
turn it off, and keep one limiter with our `getClientIp`. The same answer whether an account exists or not.

**Same address by email and by Google.** No password exists, so nobody can register your address in advance and keep
access. For Google (step 2):
[`disableImplicitLinking: true`](https://better-auth.com/docs/concepts/users-accounts): if the address already has an
account, Google is refused until you sign in by code and press "Link Google". Why: Google is only
[authoritative for Gmail and Workspace addresses](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).
Whoever controls your mailbox controls the account, as with most sites.

## 8. Steps

| Step | In the app | What you do by hand |
|---|---|---|
| **1. Email accounts** (this PR) | Code sign-in, save and load, merge question, sign out, export, delete, privacy page. Off until configured | Scaleway account, sending domain, DNS records, API key. A contact mailbox. On the server: the database of ADR 0022, then secrets in `staging.env` and `prod.env` (different ones), backup timer and off-site copy, one restore test |
| **2. Google** | Google button, "Link Google" | Google Cloud project and consent screen (only `openid email profile`), one client for staging and one for prod, redirect `/api/auth/callback/google`, two env values each |
| **3. Wallet limit** | About 3 saved wallets without an account. Existing lists are kept, only adding is stopped. A nudge, not a lock | Set it in `prod.env`, not on staging |
| **4. Cleanup** | The 2-year warning and deletion, before the first account is that old | Nothing |

Others (GitHub, Apple) are one more entry each, later. Out: payments, teams, wallet-signature sign-in, notifications.

**What step 1 changes:**

- Code: `src/lib/server/accounts/`, `src/pages/api/account/`, migration 2 in `src/lib/server/db/`, `limits.ts`,
  `src/lib/accountSettings.ts` and `src/hooks/useAccountSync.ts` (sync), an Account button and dialog on the Dashboard,
  `src/app/privacy/`.
- Deploy: `deploy/accounts/` (backup script and timer), `deploy/README.md` (section 5), `.env.example`. `compose.yaml`,
  the image and Node don't change.
- **The switch:** accounts are on only when all of these server settings are set and valid: `BETTER_AUTH_URL`,
  `BETTER_AUTH_SECRET`, `DATABASE_URL`, `ACCOUNTS_KEY`, `ACCOUNTS_MAIL_FROM`, `SCALEWAY_SECRET_KEY`,
  `SCALEWAY_PROJECT_ID`, `PRIVACY_CONTACT_NAME`, `PRIVACY_CONTACT_EMAIL`. Else the account routes answer 404,
  `/api/account` says `enabled: false`, and nothing shows.
- On but the database down: the account routes answer 503 and `/api/account` says `unavailable: true`.
- `CLAUDE.md`: the database also keeps the accounts; the backup timer is the one job; account routes check `Origin`.
  Read-only stays: nothing signs or moves money.
- Tests: a real PostgreSQL (`TEST_DATABASE_URL`, as in CI) and a fake mailer (refused fields, `Origin`, limits, database
  down, delete and restore), merge rules, backup script, browser tests and screenshots with a fake account API.

**Not in this version:** Google (step 2), the wallet limit (3), the 2-year warning and deletion (4, promised on the
privacy page, so due before the first account is 2 years old), "Sign out everywhere", a separate legal notice with the
host's address and phone, the one-page record of processing.

## 9. Answers to the questions

The recommended options, taken on 2026-12-29:

1. **A 6-digit code**, no password.
2. **Name and contact address:** server settings; recommended values `mallow` and `privacy@mallow.money`.
3. **Money:** nothing in the code depends on it. If mallow earns money, ask someone who knows French law what the legal
   notice needs.
4. **Scaleway.**
5. **Backups:** another provider than the server's (any `rclone` remote), encrypted with an
   [age](https://github.com/FiloSottile/age) public key.
6. **Wallets and manual positions.**
