# ADR 0013: weekly code audit, one more source of issues

- Status: **Accepted** when Neozaru merges it
- Date: 2026-12-27
- Scope: `code-audit.yml`, `scripts/agent/audit-*`. Replaces the bug-hunt planned in ADR 0002. How-to:
  `docs/agent/workflow.md#weekly-code-audit`.

## Context

protocol-watch and the E2E tests only find what somebody thought of checking. Two bugs in December (Aave amounts 10^12 too
high on BNB Chain, `/pro` stuck on "Loading..." when one source fails) reached `main` without any check noticing. Neozaru wants this
automated, with every decision left to him, issues only for bugs with a real impact, and no cost beyond the Claude
subscription.

## Decision

1. **A separate source**, feeding the same `agent:triage` queue. Rejected: adding it to e2e-nightly (other schedule, other
   permissions, needs Claude).
2. **Weekly, on the app code changed since the last successful audit**; a full audit only by hand. Rejected: every night
   (most nights nothing changed, and it eats the quota that fixes need); a rotating slice of `src/` (re-reads unchanged code
   every time).
3. **No proof, no issue.** Claude writes a test; a script runs it twice on a clean copy of the code. It must fail on an
   `expect()`, and a control test in the same file must pass, so a broken test proves nothing. Rejected: file:line evidence
   only (plausible but wrong reports are the main risk, and Neozaru would do the checking); a second Claude run as judge
   (twice the quota, still an opinion). Both December bugs pass this rule when written this way.
4. **Impact list, not a severity chosen by Claude**: wrong amount, wrong APY, missing position, blocked page, security.
   At most 2 issues a week, 4 for a full audit, which costs too much quota to stop at 2.
5. **Security problems are not described in public.** The repo is public, so are its issues, run logs and artifacts. The
   run keeps a count and opens an issue without details; Neozaru has it searched again in a private session. Rejected: a
   normal issue (tells everybody before the fix is deployed); a draft security advisory (private, but needs a new App
   permission and encrypted hand-over between the jobs: worth it only if such issues do come up); not looking for them.
6. **Two jobs**, as in ADR 0008: Claude and its tests run without any write token; the job with the App token runs none of
   their code.
7. **Opus**, 50 turns (full: 90), subscription token only. Rejected: Sonnet or Haiku (cheaper, but this is about precision;
   one line to change in `scripts/agent/config.json`); an API key (billed per use).

## Consequences

- One more Claude run in weeks when the app changed. The job also builds the app.
- An accepted issue brings its own regression test, so the free checks grow with each one.
- A test can be right about the code and wrong about what is wanted: rejecting the issue ("not planned") silences it.
- A security finding costs a second search, and that one can miss it.
- If most issues get rejected, lower the scope or set `AGENT_AUDIT_DISABLED`.
