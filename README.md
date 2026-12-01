# 🏈 Fantasy Superlatives

An AI agent that writes the weekly recap for my ESPN fantasy football leagues. Every Tuesday
morning of the season it pulls the finished week from ESPN, works out a set of custom awards, and
has a team of Claude agents write a short roast that only uses real numbers. Then it emails the
recap, ready to paste into the league group chat. It has run every week of the 2026 season for two
leagues, unattended, on GitHub Actions.

**Stack:** TypeScript · Node.js · Claude API (`@anthropic-ai/sdk`) · ESPN Fantasy API · Resend ·
GitHub Actions · Vitest (270 tests)

## Sample output

A real Week 12 recap, trimmed, with team names changed (player names and numbers are real):

```
🏆 WEEK 12 AWARDS: THE DAMAGE REPORT 🏆

The Juggernaut goes to Blitz Brigade, who dropped 160.1 points and collected their 5th of the
season. Jahmyr Gibbs is Baller of the Week with 45.7 points all by himself. Blitz Brigade also hit
Noodle Squad with the Mercy Rule, 160.1–96.6, for their 2nd of the year.

Now the tragedy. Frozen Tundra ❄️ lost 136.0–137.3 to Bench Mob, so that's the Heartbreaker, and
also Robbed, since 136.0 would have beaten 6 of the other 9 teams. But it gets worse. The Bonehead
is also yours, Frozen Tundra ❄️. You benched Steelers D/ST (26.0) for Texans D/ST (3.0). That's a
23.0-point blunder in a game you lost by 1.3. Sit in that. 🧊

Meanwhile, Bench Mob wins The Sleepwalker for the 4th time by leaving 39.8 points on the bench,
and still won. Getting away with murder. 😴
...

━━━━━━━━━━━━━━━━━━━━━━
🏆 WEEK 12 AWARDS
━━━━━━━━━━━━━━━━━━━━━━
💪 The Juggernaut — Blitz Brigade (160.1)
💀 The Corpse — Basement Dwellers (90.8)
⭐ Baller of the Week — Jahmyr Gibbs, Blitz Brigade (45.7)
😴 The Sleepwalker — Bench Mob left 39.8 on the bench
🤡 The Bonehead — Frozen Tundra ❄️: started Texans D/ST (3.0) over Steelers D/ST (26.0) at D/ST
🍀 Backed Into It — Air Raid won with 111.5
😤 Robbed — Frozen Tundra ❄️ lost with 136.0
💔 Heartbreaker — Frozen Tundra ❄️ lost to Bench Mob by 1.3
🏳️ Mercy Rule — Blitz Brigade beat Noodle Squad by 63.5
🪖 One-Man Army — DeVonta Smith scored 37.5 of Air Raid's 111.5 (34%)

━━━━━━━━━━━━━━━━━━━━━━
🏟️ PLAYOFF PRIMER (2 weeks left · top 6 make it · top 2 get byes)
━━━━━━━━━━━━━━━━━━━━━━
1. Blitz Brigade 10-2, 1596.7 PF: clinched a playoff spot; clinches a bye with 1 more win
2. Frozen Tundra ❄️ 8-4, 1459.1 PF: clinched a playoff spot; still alive for a bye
...
7. Noodle Squad 5-7, 1363.3 PF: needs to win out and help, with no single result a must
```

## How it works

<img src="docs/roast-pipeline.png" alt="Roast pipeline: ESPN scores, awards, planner, writer, automatic check, fact-checker, retries, fallback, email" width="320" align="right">


```
leagues.json ─► for each league: ESPN box scores ─► awards.ts ─► Claude roast ─► Resend email
```

- `src/recap.ts`: the entrypoint. Runs every league independently, so one failing league never blocks the others. Each failure emails `OWNER_ALERT_EMAIL`.
- `src/config.ts`: loads `leagues.json` and matches each league with its cookies in `LEAGUE_SECRETS_JSON`.
- `src/espn.ts`: fetches and normalizes one week from ESPN, including each league's own lineup slots.
- `src/awards.ts`: pure, unit-tested award logic (no network).
- `src/leaderboard.ts`: tallies the awards over Weeks 1..N, which are fetched again on each run since nothing is stored. If an earlier week won't load, the recap goes out without it and `OWNER_ALERT_EMAIL` gets a note.
- `src/roast.ts`: Claude writes the prose from a fixed fact sheet. `ROAST_PIPELINE` picks how:
  - `off`: one Claude call.
  - `shadow` (the default): sends that one call's roast, and also runs the pipeline below and logs what it would have sent.
  - `on`: the pipeline. An analyst picks storylines, a writer drafts, and each draft must pass a code check (`src/factcheck.ts`: every number is in the fact sheet and every award except the bonus awards is named) and a Claude checker (`src/agents.ts`). A rejected draft goes back to the writer with the issues, up to 3 drafts. If all fail, the single-call roast is sent.
  In CI it's a repo variable: `gh variable set ROAST_PIPELINE --body on`, or `off` to roll back.
- `src/format.ts` / `src/emailer.ts`: build the plain-text body and send it via Resend.
- `src/week.ts`: works out the week from each league's `seasonWeek1Tuesday` and enforces the Weeks 1–14 gate.
- `src/guard.ts`: stops the fallback schedule from sending twice (see [the 9am trigger](SETUP.md#the-9am-et-trigger)).

## Engineering highlights

- **Guardrails against made-up stats.** The model writes from a fixed fact sheet, never raw data.
  Each draft must pass a code check (every number appears in the fact sheet and every core award is
  named) and then a Claude fact-checker. Failed drafts go back to the writer with the issues, up
  to 3 times, and a simpler single-call roast is the fallback, so a recap always goes out.
- **Safe rollout of the agent pipeline.** The multi-agent pipeline first ran in shadow mode next
  to the single-call roast, logging what it would have sent. It's now live, and one repo variable
  (`ROAST_PIPELINE=off`) rolls it back with no deploy.
- **On-time sends despite a late scheduler.** GitHub's cron often runs hours late, so an outside
  trigger dispatches the workflow at 9am ET, and the built-in schedule is a fallback with a guard
  that keeps anyone from getting two emails.
- **Failure isolation.** Each league runs independently, so one league failing never blocks
  another. Failures, expired ESPN cookies (checked every Monday) and missing leaderboard weeks all
  alert the owner by email.
- **No hardcoded league shapes.** Lineup slots and playoff rules come from each league's ESPN
  settings, so awards like The Sleepwalker and The Bonehead work for any lineup format.
- **Playoff primer.** In the last three regular-season weeks, the recap adds who has clinched,
  who is eliminated and what each team needs.

## The awards

| Award | Meaning |
|---|---|
| 💪 **The Juggernaut** | Highest team score of the week |
| 💀 **The Corpse** | Lowest team score of the week |
| ⭐ **Baller of the Week** | Highest-scoring individual starter, league-wide |
| 😴 **The Sleepwalker** | Most points left on the bench (optimal lineup − actual) |
| 🤡 **The Bonehead** | Worst single start/sit — the biggest one-player swap regret |
| 🍀 **Backed Into It** | Luckiest win (won the matchup, but would've beaten the fewest teams) |
| 😤 **Robbed** | Unluckiest loss (lost the matchup, but would've beaten the most teams) |

Bonus awards only appear in a week when someone earns them:

| Award | Meaning |
|---|---|
| 💔 **Heartbreaker** | Closest loss, if it was by 5 points or less |
| 🏳️ **Mercy Rule** | Winner of the biggest blowout, if it was by 60 points or more |
| 🪖 **One-Man Army** | One starter scored 30% or more of a winning team's points |

Below the weekly awards, a **season leaderboard** shows which team has won each award most often so far
(Baller of the Week and One-Man Army are left out, since they're about one player). The roast can call back to it ("third Corpse this season").

## Running it yourself

Install, configuration, secrets, deploying to GitHub Actions and adding a league are all in
[`SETUP.md`](SETUP.md). Quick check:

```bash
npm install
npm test
npm run typecheck
npx tsx src/recap.ts --week 4 --dry-run    # real ESPN + Claude, prints instead of emailing
```
