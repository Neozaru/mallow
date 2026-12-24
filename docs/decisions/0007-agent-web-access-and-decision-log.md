# ADR 0007: agent-fix gets web access; every decision is logged

- Status: **Accepted** (Neozaru, 2026-12-24)
- Date: 2026-12-24
- Scope: step 3 (repair) and step 4 (discovery) of the autonomy roadmap. Extends ADR 0002. Issue #49.

## Context

agent-fix had no web access (WebSearch/WebFetch denied, no curl). New adapters and many fixes need outside
facts: contract addresses, decimals, API shapes. Without the web, every such change takes two rounds, a plan
(ADR) and then the code, and a gap found while coding (wrong address, API that differs from its docs) can't
be fixed in the second round: it starts a new two-round cycle. The first case (issue #43, ADR-only PR #45)
showed it.

## Options

1. **Two stages, no web for the agent that pushes.** Pro: the agent holding the push token never reads
   arbitrary pages; Neozaru checks sources before code exists. Con: two approvals per change, an incomplete
   plan restarts the cycle, and the planner needs the web anyway (discovery only reads DefiLlama data).
2. **One stage with web** (chosen for adapters and fixes). Pro: the agent fixes its own gaps; one PR to
   review. Con: a malicious page can try to steer the agent (leak a token, use a wrong address).

## Decision

1. **agent-fix and agent-review may use WebSearch and WebFetch.** The job Claude runs in holds no GitHub write
   token (ADR 0008).
2. **Sources are mandatory.** Every contract address, token address and API URL an agent adds or changes has
   a source link (official docs, protocol GitHub or verified explorer), in the record and in the PR body. A
   value without a source, or contradicted by a live read (`yarn test:adapters`), is not shipped.
3. **Architecture is planned first.** A fix that needs an architecture decision (new dependency, route,
   service, storage, background job, adapter interface or `CLAUDE.md` hard rule change) first gets a PR with
   only a Proposed ADR (`Refs #n`, the issue stays open); the code follows once it is merged.
4. **Every decision is logged**, in the lightest form that fits:
   - architecture: numbered ADR in `docs/decisions/` (this file is one);
   - new adapter: `docs/protocols/<id>.md`, with source links;
   - any other real choice: a `## Decisions` section in the PR and, in the commit body,
     `Decision: <what>. Why: <reason>. Rejected: <alternative>.` (merge commits keep them on `main`;
     `git log --grep Decision:` lists them). A fix without a real choice logs nothing.

## Consequences

- Not airtight: code the agent writes and runs has network access, so an injected instruction could still leak
  the Claude key (a spend limit caps that) or slip in a wrong address (hence the sources, the live test and the
  review). It can't reach a GitHub write token (ADR 0008).
- The automatic review (ADR 0006) checks that each new address has a source and that a `## Decisions`
  section exists when the diff makes a choice.
