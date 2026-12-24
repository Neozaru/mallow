# Protocol records

One short file per protocol adapter: `docs/protocols/<adapter id>.md`. Unnumbered, so parallel PRs never
conflict. Numbered ADRs in `docs/decisions/` are for architecture decisions only.

Max ~20 lines, in this order:

- **Date** and **issue** link (the discovery issue that approved it).
- **What it is**: one or two lines.
- **Data source and contracts**: API or contract addresses and chains, APY vs APR from the source, with a
  **source link for each** (official docs, protocol GitHub or verified explorer).
- **Risk**: level (low / medium / high) and why.
- **Known limits**: what the adapter doesn't cover, what could not be verified.
