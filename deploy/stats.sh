#!/usr/bin/env bash
# Prints the usage counters (ADR 0020): the last 30 days and 12 months, in UTC. Needs jq.
# On the server: sudo bash stats.sh. Another file, such as a backup: bash stats.sh <file>.
set -euo pipefail
if [ $# -gt 0 ]; then json=$(cat -- "$1"); else json=$(docker exec mallow-prod cat /data/stats.json); fi

jq -r '
  def n($name): .[$name] // 0;
  def total($prefix): [to_entries[] | select(.key | startswith($prefix)) | .value] | add // 0;
  # Each range of wallets with its low end: the sum of count x low end is "at least N wallets".
  def ranges: [["1", 1], ["2", 2], ["3", 3], ["4-5", 4], ["6-10", 6], ["11+", 11]];
  (now - 30 * 86400 | strftime("%Y-%m-%d")) as $from
  | to_entries | sort_by(.key)
  | (
      "Per day. visit: visitors, return: of which came back, wallet: dashboards with a wallet, checks: addresses checked,",
      "ex-/db-: used the Stable or Stocks tab of Explore / Dashboard.",
      (["date      ", "visit", "return", "wallet", "checks", "ex-stbl", "ex-stck", "db-stbl", "db-stck"] | @tsv),
      (.[] | select(.key > $from) | .key as $day | .value
        | [$day, n("day-new") + n("day-returning"), n("day-returning"), total("day-wallets-"), n("address-check"),
           n("day-explore-stable"), n("day-explore-stocks"), n("day-dashboard-stable"), n("day-dashboard-stocks")]
        | @tsv),
      "",
      "Per month. visit: visitors, dash: dashboards with a wallet, then how many of them hold 1, 2... wallets,",
      "min: at least this many wallets in all.",
      (["month  ", "visit", "dash", (ranges[] | .[0]), "min"] | @tsv),
      (group_by(.key[:7]) | .[-12:][]
        | .[0].key[:7] as $month
        | (reduce (.[].value | to_entries[]) as $count ({}; .[$count.key] += $count.value)) as $sum
        | [ranges[] | $sum["month-wallets-" + .[0]] // 0] as $dashboards
        | [$month, ($sum | n("month-visit")), ($sum | total("month-wallets-"))] + $dashboards
          + [[[ranges, $dashboards] | transpose[] | .[0][1] * .[1]] | add]
        | @tsv)
    )
' <<< "$json"
