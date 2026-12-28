# Changelog

One file per issue, `issue-<n>.md`, with **one line per PR**. Not one `CHANGELOG.md`: PRs open at the same time would
conflict. `yarn changelog` prints every line, newest first (date the line was written, issue, line).

The line is for someone who uses the app: what they see that is different, in plain words. No file names, no code, no
commit prefix. A PR that changes nothing they can see says so ("No change in the app: ...").

```text
Pro now shows your Aave positions in USDC and USDT on BNB Chain.
```

A follow-up PR for the same issue adds its own line under the first. A new commit on an open PR edits that PR's line.
If mallow-agent forgets it, `scripts/agent/run-publish.sh` adds one from the PR title.
