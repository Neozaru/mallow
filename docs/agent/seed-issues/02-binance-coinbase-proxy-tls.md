---
title: "[security] Binance and Coinbase proxies disable TLS verification; Binance proxy uses plain http"
---
### Category

security

### Severity

high

### Evidence

```text
src/pages/api/exchanges/binance/[...endpoint].ts:11     const url = `http://api.binance.com/sapi/...`   (plain HTTP)
src/pages/api/exchanges/binance/[...endpoint].ts:9      forwards the 'x-mbx-apikey' header
src/pages/api/exchanges/binance/[...endpoint].ts:19-21  new Agent({ rejectUnauthorized: false })
src/pages/api/exchanges/coinbase/[...endpoint].ts:9     forwards the 'authorization' header
src/pages/api/exchanges/coinbase/[...endpoint].ts:11-13 new Agent({ rejectUnauthorized: false })
```

Binance: the first request carries the user's API key over plain HTTP, readable by anyone on the path.
Both: certificates are not verified on requests carrying API credentials.

### Affected files / adapters

src/pages/api/exchanges/binance/[...endpoint].ts
src/pages/api/exchanges/coinbase/[...endpoint].ts

### Suggested fix

Binance: use `https://api.binance.com/sapi/...`. Both: remove the custom `https.Agent` and the
`httpsAgent` option (and the unused `Agent` import). No other change. Same fix as the Kraken issue.

### How to verify

- `grep -rn "rejectUnauthorized\|http://" src/pages/api/exchanges/` returns nothing.
- `npm run lint`, `npx tsc --noEmit -p .`, `npm run build` pass.
- Manual (Neozaru): with Binance and Coinbase keys set, the Dashboard still loads their balances.

### Source

agent session

### Fingerprint

agent-session:security:binance-coinbase-proxy:tls-verification-disabled
