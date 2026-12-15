# Fantasy Superlatives

Personal project. Every Tuesday it emails a recap of the past NFL week for each of my ESPN fantasy leagues: seven computed awards (plus up to three bonus awards when someone earns them) and a short Claude-written roast. I paste it into the league WhatsApp groups.

## Map
- `src/jobs/recap.ts`: the entrypoint. Runs each league in `leagues.json` independently; one league failing never blocks another, and each failure emails `OWNER_ALERT_EMAIL`.
- `src/` is grouped by pipeline stage: `jobs/` holds the scripts `tsx` runs (the workflows call them by path), and `scoring/` is pure logic with no network.
- Pipeline: `espn/client.ts` (the only module that talks to ESPN) → `scoring/awards.ts` (pure logic) → `scoring/leaderboard.ts` (season tally; there's no storage, so each run fetches Weeks 1..N again, and a failure here sends the recap without it) → `roast/roast.ts` (Claude writes the roast from a fixed fact sheet; the agent pipeline is described in `generateRoast`'s JSDoc) → `email/format.ts` / `email/emailer.ts` (Resend).
- `config.ts`: joins the committed `leagues.json` (non-secret) with the `LEAGUE_SECRETS_JSON` env var (ESPN cookies, keyed by league `id`).
- `week.ts`: the week number comes from each league's `seasonWeek1Tuesday`; sends are limited to Weeks 1–18. Each league's regular-season length comes from ESPN's playoff settings: weeks inside it get the awards recap, later weeks the playoff recap. Only if ESPN's settings can't be loaded are Weeks 1–14 assumed to be regular season.
- `scoring/bracket.ts`: the playoff recap's pure logic. It follows the winners bracket from the final seeds (ESPN's bracket tag doesn't reach us), flags upsets, compares scores with projections, finds each game's difference-makers, and previews the next round. Its roast lives in `roast/playoff-roast.ts` and its email in `email/playoff-format.ts`; the roast is always a single call (`generatePlayoffRoast`), whatever `ROAST_PIPELINE` says.
- `jobs/guard.ts`: dedupe logic for the fallback schedule (see below).
- `jobs/cookie-check.ts`: Monday check (`cookie-check.yml`) that ESPN still accepts each league's cookies. It sends one combined alert to `OWNER_ALERT_EMAIL`.
- `SETUP.md`: how to onboard a friend's league. `FEATURE_IDEAS.md`: backlog.

## Verify
- `npm test`, then `npm run typecheck`.
- `npx tsx src/jobs/recap.ts --week N --dry-run`: real ESPN data and a real Claude call, but prints instead of emailing. It still needs every env var, including `RESEND_API_KEY` and `OWNER_ALERT_EMAIL`. Leave off `--dry-run` only when I ask, because it emails real people.

## Things the code won't tell you
- **Production runs on GitHub Actions, not locally.** Late sends are explained in the comment at the top of `weekly-recap.yml`. Don't "fix" timing by editing the cron. First check `gh run list` for the 9am dispatch run (its `run-name` is set in the same file). If it's missing, the outside trigger didn't fire: ask me to check cron-job.org and its GitHub token, which expires.
- **Secrets live in two places that don't sync.** Local `.env` is for dev only. CI uses GitHub repo secrets, which can't be read back; update them with `gh secret set`. If local works but CI fails (or the reverse), suspect secret drift or expired ESPN cookies (`espn_s2`/`SWID`) first.
- **`LEAGUE_SECRETS_JSON` keys must match each league's `id` in `leagues.json`**, not its `displayName`. The cookies belong to an ESPN account, not a league, so leagues I'm in share the same cookies. A friend's league uses their cookies.
- **Every league can have a different lineup** (kicker or not, number of FLEX slots, and so on). Lineup slots come from each league's ESPN settings at runtime (`lineupSlotsFromCounts` in `espn/client.ts`). ESPN labels FLEX as `RB/WR/TE`. Never hardcode a lineup shape or assume one league's format. Test lineup-sensitive awards (Sleepwalker, Bonehead) against several shapes.
- **`ROAST_PIPELINE` (off | shadow | on) is a repo *variable*, not a secret**, so `gh variable set ROAST_PIPELINE --body on` flips it with no deploy. Unset means `shadow`: the single-call roast is sent and the pipeline's roast and trace only go to the Actions log. `off` is the instant rollback.
- `keepalive.yml` pushes a monthly commit so GitHub doesn't disable the scheduled workflow. Those `chore: keepalive` commits are expected.

## Working rules
- Never commit or push without my explicit OK for that specific change. `main` is live, since the Tuesday run uses it.
- Use Conventional Commits with a meaningful scope or none, e.g. `ci(schedule): ...`.
- Use the `gh` CLI for GitHub.
- Code should explain itself through its names and structure, without comments. If something isn't clear from the code, rename the variable or function until it is. Name variables, functions and parameters with full words, never abbreviations or single letters (`player`, not `pl` or `p`; `config`, not `cfg`; `error`, not `err`). The exceptions are loop indexes like `i`, generic type parameters like `T`, and names set by Node or ESPN (`__dirname`, `swid`). Only exported functions and variables get JSDoc; types and interfaces don't, even when exported.
