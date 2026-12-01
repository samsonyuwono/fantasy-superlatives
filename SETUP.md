# Setup and deploy

## 1. Install

```bash
npm install
cp .env.example .env
```

## 2. Configure leagues (`leagues.json`, committed)

Each league is one entry. Nothing in it is secret; see `leagues.json.example` for the shape.

| Field | Meaning |
|---|---|
| `id` | Short key you choose (e.g. `main`). It links the league to its cookies in `LEAGUE_SECRETS_JSON`. |
| `displayName` | Name shown in the email subject. |
| `leagueId` | ESPN league ID, from the league URL: `...?leagueId=123456`. |
| `seasonYear` | The year the season starts, e.g. `2026`. |
| `seasonWeek1Tuesday` | The Tuesday the Week 1 recap goes out (the day after Week 1's Monday Night Football), as `YYYY-MM-DD`. |
| `recipientEmails` | Who gets this league's recap. |
| `requiresAuth` | Optional. Set it to `false` for a public league, which then needs no cookies. |

To add a friend's league, see [Adding a league](#adding-a-league-for-friends) below. No code changes are needed.

## 3. Fill in secrets (`.env`, never committed)

| Variable | Where to get it |
|---|---|
| `LEAGUE_SECRETS_JSON` | ESPN cookies for every private league, keyed by league `id`: `{"main":{"espnS2":"...","swid":"{...}"}}`. Log in at fantasy.espn.com, open DevTools → Application → Cookies, and copy `espn_s2` and `SWID` (keep the `{ }` braces). The cookies belong to an ESPN account, so every league you're in uses the same pair. In `.env`, wrap the JSON in single quotes. |
| `ANTHROPIC_API_KEY` | [console.anthropic.com](https://console.anthropic.com). |
| `ANTHROPIC_MODEL` | Optional. Defaults to `claude-sonnet-5-5`. |
| `RESEND_API_KEY` | [resend.com](https://resend.com) (free). |
| `EMAIL_FROM` | Optional. Defaults to `onboarding@resend.dev`. On Resend's free tier it can only send to the address you signed up with. |
| `OWNER_ALERT_EMAIL` | Where failure alerts go (you, not the league). |

## 4. Test locally

```bash
npm test                                   # unit tests
npm run typecheck
npx tsx src/recap.ts --week 4 --dry-run    # real ESPN + Claude, prints instead of emailing
npx tsx src/recap.ts --week 4              # actually emails every league's recipients
```

Every variable above must be set even for `--dry-run`. Run a dry run against a recent completed
week to confirm your cookies and award output before relying on the schedule.

## 5. Deploy (GitHub Actions)

The weekly run happens on GitHub Actions (`.github/workflows/weekly-recap.yml`), using
**repository secrets**, not your local `.env`. The two don't sync, and GitHub secrets can't be read
back, so set them again whenever a value changes:

```bash
gh secret set LEAGUE_SECRETS_JSON    # paste the JSON (no outer quotes)
gh secret set ANTHROPIC_API_KEY
gh secret set ANTHROPIC_MODEL        # optional
gh secret set RESEND_API_KEY
gh secret set EMAIL_FROM             # optional
gh secret set OWNER_ALERT_EMAIL

# Run the whole pipeline on demand (a week number bypasses the Weeks 1–14 gate)
gh workflow run weekly-recap.yml -f week=4
```

ESPN cookies expire from time to time. If a run fails on ESPN auth, refresh
`LEAGUE_SECRETS_JSON` both locally and in GitHub. To catch this early, `cookie-check.yml` runs every
Monday during the season (`src/cookie-check.ts`). It asks ESPN for each league's settings and sends
one email to `OWNER_ALERT_EMAIL` listing any league that failed. Run it by hand with
`npx tsx src/cookie-check.ts --dry-run --force`, or `gh workflow run cookie-check.yml -f force=true`. `keepalive.yml` pushes a small monthly commit so
GitHub doesn't disable the scheduled workflow after 60 days of inactivity.

## The 9am ET trigger

GitHub's built-in scheduler routinely starts runs 4–6 hours late, so the on-time send comes from
[cron-job.org](https://cron-job.org), which calls this workflow's dispatch API every Tuesday at
**9:00 America/New_York** (DST handled). Dispatch runs start immediately. The workflow's own
`schedule` (11am ET) is only a fallback: its guard step (`src/guard.ts`) skips it if a
"Weekly recap (9am trigger)" run already happened that day, so nobody gets two emails. The script
limits itself to Weeks 1–14, so both triggers can stay enabled year-round.

One-time setup:

1. **GitHub token.** Go to github.com/settings/personal-access-tokens and create a fine-grained
   token with access to this repository only and the permission **Actions: Read and write**. Note
   the expiry and renew it before then. If it lapses, the fallback still sends, just late.
2. **cron-job.org job.** Custom schedule `0 9 * * 2`, time zone `America/New_York`:
   - `POST https://api.github.com/repos/<owner>/<repo>/actions/workflows/weekly-recap.yml/dispatches`
   - Headers: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`,
     `X-GitHub-Api-Version: 2022-11-28`, `Content-Type: application/json`
   - Body: `{"ref":"main","inputs":{"source":"external-9am"}}`
   - Enable failure notifications.

   A successful **Test run** returns `204` and starts a real run (which emails everyone).
   For a private repo, `404` means the token can't see the repo, and `422` means the body or
   `Content-Type` is wrong.

To simulate the 9am trigger by hand: `gh workflow run weekly-recap.yml -f source=external-9am -f week=N`.

## Adding a league (for friends)

This bot can send a weekly recap for more than one ESPN league. Adding your league doesn't
require writing any code — just send the owner a few values and they'll wire it up.

### What you need to send the owner

1. **Your ESPN league ID** — the number in your league's URL: `.../leagueId=XXXXXX`.
2. **The season year** — the year your season starts (e.g. `2026`).
3. **The Tuesday your Week 1 recap should go out** — the day after Week 1's Monday Night
   Football, in `YYYY-MM-DD` format.
4. **The email address(es)** that should receive the recap (one per person who wants it).
5. **How your league seeds the playoffs**: by record or by total points for, and what breaks
   ties between teams with the same record (points for, or head-to-head). It's under League →
   Settings → Playoffs on ESPN.
6. **If your league is private**, your ESPN login cookies (see below). If it's public, skip this.

> ⚠️ **About the cookies:** `espn_s2` and `SWID` are cookies from *your own logged-in ESPN
> browser session* — they're not a special "league key," they're tied to your ESPN account.
> Only send them to someone you trust, and only over a private channel (not a group chat).
> The owner uses them only to read your league's box scores; they can't do anything else with
> your account.

#### Getting your ESPN cookies (private leagues only)

1. Log into ESPN Fantasy Football in your browser and open your league.
2. Open DevTools (F12 or Cmd+Opt+I) → **Application** (Chrome) or **Storage** (Firefox) tab →
   **Cookies** → `espn.com`.
3. Copy the values of the `espn_s2` and `SWID` cookies (SWID includes the curly braces).

### What the owner does with it

The owner adds one entry to the committed `leagues.json` (see `leagues.json.example` for the
exact shape) with your league id, display name, season dates, and recipient email(s) — none of
that is secret. Then they merge your `espnS2`/`swid` into the single `LEAGUE_SECRETS_JSON`
GitHub Secret, keyed by the same league id.

The seeding answer goes in the league's optional `playoffs` field, e.g.
`"playoffs": { "seeding": "record", "tiebreaker": "pointsFor" }` (`seeding` is `record` or
`points`; `tiebreaker` is `pointsFor` or `headToHead`). The last three regular-season recaps
include a playoff primer. Everything else it needs (season length, playoff teams, byes) comes
from ESPN. Without `playoffs`, the primer shows standings only, with no clinch or elimination
scenarios. Divisions and multi-week matchups aren't supported. No workflow files, TypeScript, or other code ever
need to change to add a league — only those two edits.

The owner will do a dry run (`tsx src/recap.ts --dry-run --week N` against a past completed
season) to confirm your league's data comes through correctly before your first live Tuesday
send.
