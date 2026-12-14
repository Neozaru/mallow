---
title: "[security] Kraken proxy disables TLS verification on requests carrying API keys"
---
### Category

security

### Severity

high

### Evidence

```text
src/pages/api/exchanges/kraken/[...endpoint].ts:15-17
    const agent = new Agent({
      rejectUnauthorized: false
    });
src/pages/api/exchanges/kraken/[...endpoint].ts:11-12  forwards the user's 'API-Key' and 'API-Sign' headers
src/pages/api/exchanges/kraken/[...endpoint].ts:23     httpsAgent: agent
```

The proxy accepts any TLS certificate for `https://api.kraken.com`, so anyone who can intercept traffic
between the server and Kraken (DNS hijack, hostile network) can read the user's Kraken API key and signed
requests. Also recorded in `docs/decisions/0001-adapter-interface.md` ("Known security issue").

### Affected files / adapters

src/pages/api/exchanges/kraken/[...endpoint].ts

### Suggested fix

Remove the custom `https.Agent` (and the `httpsAgent` option and the now-unused `Agent` import), so axios
uses Node's default agent, which verifies certificates. Nothing else changes in the handler.
Out of scope here: Binance and Coinbase have the same pattern (separate issue), and the uncommitted
work in `src/lib/getKrakenBalances.ts` must not be touched.

### How to verify

- `grep -n rejectUnauthorized "src/pages/api/exchanges/kraken/[...endpoint].ts"` returns nothing.
- `npm run lint`, `npx tsc --noEmit -p .`, `npm run build` pass.
- Manual (Neozaru): with Kraken keys set, the Dashboard still loads Kraken balances.

### Source

agent session

### Fingerprint

agent-session:security:kraken-proxy:tls-verification-disabled
