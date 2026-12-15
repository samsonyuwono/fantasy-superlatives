import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { computeAwards } from '../scoring/awards.js';
import { EspnAccessError, httpStatus, leagueFetcher, type LeagueFetcher } from '../espn/client.js';
import { buildLeaderboard } from '../scoring/leaderboard.js';
import { generateRoast, parsePipelineMode, type PipelineMode, type RoastOptions } from '../roast/roast.js';
import { generatePlayoffRoast } from '../roast/playoff-roast.js';
import { formatEmailBody, formatSubject } from '../email/format.js';
import { formatPlayoffEmailBody, formatPlayoffSubject } from '../email/playoff-format.js';
import { sendRecap, sendFailureAlert, sendSectionSkippedAlert, type SecretFixes } from '../email/emailer.js';
import {
  isPrimerWeek,
  playoffFormatFor,
  buildPlayoffPicture,
  playoffRounds,
  PRIMER_WEEKS,
  type PlayoffFormat,
  type PlayoffPicture,
} from '../scoring/playoffs.js';
import { buildPlayoffWeek, isPastPlayoffs, seedTeams } from '../scoring/bracket.js';
import { completedWeek, isInSeason, LAST_PLAYOFF_WEEK, LAST_WEEK } from '../week.js';
import { required, githubRunUrl, setGithubOutput } from '../env.js';
import {
  accountsToUpdate,
  parseLeaguesJson,
  parseLeagueSecretsJson,
  resolveEspnConfig,
  type LeagueConfig,
  type LeagueSecrets,
} from '../config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = join(__dirname, '..', '..');

interface CommandLineOptions {
  week?: number;
  dryRun: boolean;
}

interface SharedConfig {
  anthropicApiKey: string;
  anthropicModel: string;
  roastPipeline: PipelineMode;
  resendApiKey: string;
  emailFrom: string;
  ownerAlertEmail: string;
}

export interface SkippedSection {
  section: string;
  error: Error;
}

export interface RecapResult {
  leagueId: string;
  status: 'sent' | 'skipped' | 'failed';
  error?: Error;
  skippedSections?: SkippedSection[];
}

const asError = (caught: unknown) => (caught instanceof Error ? caught : new Error(String(caught)));

/**
 * The playoff primer for `week`, or undefined when it isn't one of the league's last regular-season
 * weeks or ESPN sent no playoff settings. Throws when ESPN's data can't be trusted for the primer.
 * Without ESPN's settings there's no way to tell whether `week` is a primer week, so a missing or
 * failed settings request only counts in the last `PRIMER_WEEKS` weeks that are ever sent.
 */
export async function playoffPictureFor(espnFetcher: LeagueFetcher, league: LeagueConfig, week: number): Promise<PlayoffPicture | undefined> {
  const couldBePrimerWeek = week > LAST_WEEK - PRIMER_WEEKS;
  const espnSettings = await espnFetcher.playoffSettings().catch((error: unknown) => {
    if (couldBePrimerWeek) throw error;
    return undefined;
  });
  if (!espnSettings) {
    if (couldBePrimerWeek) console.warn(`[${league.displayName}] ESPN sent no playoff settings, so there's no playoff primer.`);
    return undefined;
  }
  const format = playoffFormatFor(espnSettings, league.playoffs);
  if (!isPrimerWeek(week, format)) return undefined;
  if (!league.playoffs) console.warn(`[${league.displayName}] No "playoffs" rules in leagues.json, so the primer shows standings only.`);
  return buildPlayoffPicture(await espnFetcher.standings(week, format.regularSeasonLength), format, week);
}

function parseCommandLineOptions(commandLineArguments: string[]): CommandLineOptions {
  const options: CommandLineOptions = { dryRun: false };
  for (let i = 0; i < commandLineArguments.length; i++) {
    const argument = commandLineArguments[i];
    if (argument === '--dry-run') options.dryRun = true;
    else if (argument === '--week') {
      const week = Number(commandLineArguments[++i]);
      if (!Number.isInteger(week)) throw new Error('--week requires an integer, e.g. --week 5');
      options.week = week;
    }
  }
  return options;
}

function loadSharedConfig(): SharedConfig {
  return {
    anthropicApiKey: required('ANTHROPIC_API_KEY'),
    anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
    roastPipeline: parsePipelineMode(process.env.ROAST_PIPELINE),
    resendApiKey: required('RESEND_API_KEY'),
    emailFrom: process.env.EMAIL_FROM || 'onboarding@resend.dev',
    ownerAlertEmail: required('OWNER_ALERT_EMAIL'),
  };
}

interface Recap {
  subject: string;
  body: string;
  skippedSections: SkippedSection[];
}

async function withoutSectionIfItFails<T>(
  section: string,
  league: LeagueConfig,
  skippedSections: SkippedSection[],
  load: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await load();
  } catch (caught) {
    const error = asError(caught);
    skippedSections.push({ section, error });
    console.warn(`[${league.displayName}] Sending without the ${section}:`, error.message);
    return undefined;
  }
}

const roastOptionsFor = (sharedConfig: SharedConfig, league: LeagueConfig): RoastOptions => ({
  apiKey: sharedConfig.anthropicApiKey,
  model: sharedConfig.anthropicModel,
  pipeline: sharedConfig.roastPipeline,
  league: league.displayName,
});

function throwIfNotPlayedYet(scores: number[], week: number, league: LeagueConfig): void {
  if (scores.every((score) => score === 0)) {
    throw new Error(
      `Week ${week} of season ${league.seasonYear} has no scores yet (every team is 0.0). ` +
        `This usually means that season/week hasn't been played. To test now, point this league ` +
        `at a completed season (e.g. 2025) in leagues.json.`,
    );
  }
}

/**
 * The league's playoff format when `week` comes after its regular season, by ESPN's settings, or
 * undefined for a regular-season week. Without ESPN's settings, Weeks 1–14 are taken to be regular
 * season, so a failed settings request only warns there; a later week throws, since it could be
 * either a playoff week or part of a longer regular season.
 */
export async function playoffFormatAfterRegularSeason(espnFetcher: LeagueFetcher, league: LeagueConfig, week: number): Promise<PlayoffFormat | undefined> {
  const isUsuallyRegularSeason = week <= LAST_WEEK;
  const espnSettings = await espnFetcher.playoffSettings().catch((error: unknown) => {
    if (!isUsuallyRegularSeason) throw error;
    console.warn(`[${league.displayName}] Couldn't load ESPN's playoff settings, so treating Week ${week} as a regular-season week:`, asError(error).message);
    return undefined;
  });
  if (!espnSettings && isUsuallyRegularSeason) return undefined;
  if (!espnSettings) throw new Error(`ESPN sent no playoff settings, so there's no telling whether Week ${week} is a playoff week.`);
  const format = playoffFormatFor(espnSettings, league.playoffs);
  return week > format.regularSeasonLength ? format : undefined;
}

async function buildRegularSeasonRecap(espnFetcher: LeagueFetcher, league: LeagueConfig, week: number, sharedConfig: SharedConfig): Promise<Recap> {
  const { matchups } = await espnFetcher.week(week);
  if (matchups.length === 0) {
    throw new Error(`No matchups returned for Week ${week} — check the league ID, season, and cookies.`);
  }
  console.info(`[${league.displayName}] Fetched ${matchups.length} matchups for Week ${week} of ${league.seasonYear}.`);
  throwIfNotPlayedYet(matchups.flatMap((matchup) => [matchup.home.score, matchup.away.score]), week, league);

  const awards = computeAwards(matchups, week);

  const skippedSections: SkippedSection[] = [];
  const leaderboard =
    week > 1
      ? await withoutSectionIfItFails('season leaderboard', league, skippedSections, async () => {
          const earlierWeekNumbers = Array.from({ length: week - 1 }, (_, i) => i + 1);
          const earlierWeeks = await espnFetcher.weeksWithoutNames(earlierWeekNumbers);
          return buildLeaderboard([...earlierWeeks, { week, matchups }]);
        })
      : undefined;
  const playoffPicture = await withoutSectionIfItFails('playoff primer', league, skippedSections, () => playoffPictureFor(espnFetcher, league, week));

  const roast = await generateRoast(awards, roastOptionsFor(sharedConfig, league), { leaderboard, playoffPicture });
  return {
    subject: formatSubject(week, league.displayName),
    body: formatEmailBody(awards, roast, leaderboard, playoffPicture),
    skippedSections,
  };
}

async function buildPlayoffRecap(
  espnFetcher: LeagueFetcher,
  league: LeagueConfig,
  week: number,
  format: PlayoffFormat,
  sharedConfig: SharedConfig,
): Promise<Recap> {
  const playoffWeekNumbers = Array.from({ length: week - format.regularSeasonLength }, (_, i) => format.regularSeasonLength + 1 + i);
  const [standings, playoffWeeks] = await Promise.all([
    espnFetcher.standings(format.regularSeasonLength, format.regularSeasonLength),
    espnFetcher.weeksWithoutNames(playoffWeekNumbers),
  ]);

  const skippedSections: SkippedSection[] = [];
  const nextWeek =
    week < format.regularSeasonLength + playoffRounds(format)
      ? await withoutSectionIfItFails('next-round preview', league, skippedSections, async () => (await espnFetcher.weeksWithoutNames([week + 1]))[0])
      : undefined;

  const playoffWeek = buildPlayoffWeek({ week, format, seededTeams: seedTeams(standings.teams, format.rules), playoffWeeks, nextWeek });
  throwIfNotPlayedYet(playoffWeek.games.flatMap((game) => [game.advanced.score, game.eliminated.score]), week, league);
  console.info(`[${league.displayName}] Found ${playoffWeek.games.length} winners-bracket games in Week ${week} of ${league.seasonYear}.`);

  const roast = await generatePlayoffRoast(playoffWeek, league.seasonYear, roastOptionsFor(sharedConfig, league));
  return {
    subject: formatPlayoffSubject(playoffWeek, league.displayName),
    body: formatPlayoffEmailBody(playoffWeek, roast, league.seasonYear),
    skippedSections,
  };
}

async function runLeagueRecap(
  league: LeagueConfig,
  secrets: Record<string, LeagueSecrets>,
  sharedConfig: SharedConfig,
  options: CommandLineOptions,
): Promise<RecapResult> {
  try {
    const isWeekForced = options.week !== undefined;
    const week = options.week ?? completedWeek(league.seasonWeek1Tuesday, new Date());

    if (!isWeekForced && !isInSeason(week)) {
      console.info(`[${league.displayName}] Week ${week} is outside the season and playoffs (Weeks 1–${LAST_PLAYOFF_WEEK}). Nothing to send.`);
      return { leagueId: league.id, status: 'skipped' };
    }

    const espnFetcher = leagueFetcher(resolveEspnConfig(league, secrets));
    const playoffFormat = await playoffFormatAfterRegularSeason(espnFetcher, league, week);
    if (playoffFormat && isPastPlayoffs(week, playoffFormat)) {
      console.info(`[${league.displayName}] The playoffs are over by Week ${week}. Nothing to send.`);
      return { leagueId: league.id, status: 'skipped' };
    }

    console.info(`[${league.displayName}] Building the Week ${week} ${playoffFormat ? 'playoff ' : ''}recap...`);
    const { subject, body, skippedSections } = playoffFormat
      ? await buildPlayoffRecap(espnFetcher, league, week, playoffFormat, sharedConfig)
      : await buildRegularSeasonRecap(espnFetcher, league, week, sharedConfig);

    if (options.dryRun) {
      console.info(`\n--- DRY RUN: ${league.displayName} (not sending) ---`);
      console.info(`Subject: ${subject}\n`);
      console.info(body);
      return { leagueId: league.id, status: 'skipped' };
    }

    await sendRecap({
      apiKey: sharedConfig.resendApiKey,
      from: sharedConfig.emailFrom,
      to: league.recipientEmails,
      subject,
      text: body,
    });
    console.info(`[${league.displayName}] Sent the Week ${week} recap to ${league.recipientEmails.join(', ')}.`);
    return { leagueId: league.id, status: 'sent', skippedSections };
  } catch (caught) {
    const error = asError(caught);
    console.error(`[${league.displayName}] Recap failed:`, error.message);
    return { leagueId: league.id, status: 'failed', error };
  }
}

/** The cookie fixes for a failed league when ESPN rejected its cookies (401/403), else undefined. */
export function cookieFixesFor(leagueId: string, error: Error, secrets: Record<string, LeagueSecrets>): SecretFixes | undefined {
  if (!EspnAccessError.isAuthStatus(httpStatus(error))) return undefined;
  const accounts = accountsToUpdate([leagueId], secrets);
  return accounts.length > 0 ? { accounts, missing: [] } : undefined;
}

/** Pure summary of a batch of league results: which failed, and the process exit code. */
export function summarize(results: RecapResult[]): { failed: RecapResult[]; exitCode: number } {
  const failed = results.filter((result) => result.status === 'failed');
  return { failed, exitCode: failed.length > 0 ? 1 : 0 };
}

async function main(): Promise<void> {
  const options = parseCommandLineOptions(process.argv.slice(2));
  const sharedConfig = loadSharedConfig();

  const leagues = parseLeaguesJson(readFileSync(join(REPOSITORY_ROOT, 'leagues.json'), 'utf8'));
  const secrets = parseLeagueSecretsJson(required('LEAGUE_SECRETS_JSON'));

  if (leagues.length === 0) {
    console.info('leagues.json has no leagues configured. Nothing to send.');
    return;
  }

  const settledRecaps = await Promise.allSettled(
    leagues.map((league) => runLeagueRecap(league, secrets, sharedConfig, options)),
  );
  const results: RecapResult[] = settledRecaps.map((settlement, i) =>
    settlement.status === 'fulfilled'
      ? settlement.value
      : { leagueId: leagues[i]!.id, status: 'failed', error: settlement.reason },
  );

  const { failed, exitCode } = summarize(results);
  const leagueById = new Map(leagues.map((league) => [league.id, league]));

  if (!options.dryRun) {
    const runUrl = githubRunUrl();

    const sharedAlertOptions = {
      apiKey: sharedConfig.resendApiKey,
      from: sharedConfig.emailFrom,
      ownerEmail: sharedConfig.ownerAlertEmail,
      runUrl,
    };
    const alertJobs = [
      ...failed.map((result) => {
        const league = leagueById.get(result.leagueId)!;
        const fixes = cookieFixesFor(result.leagueId, result.error!, secrets);
        return {
          league,
          failure: true,
          send: () => sendFailureAlert({ ...sharedAlertOptions, league, error: result.error!, fixes }),
        };
      }),
      ...results.flatMap((result) => {
        const league = leagueById.get(result.leagueId)!;
        return (result.skippedSections ?? []).map(({ section, error }) => ({
          league,
          failure: false,
          send: () => sendSectionSkippedAlert({ ...sharedAlertOptions, league, section, error }),
        }));
      }),
    ];

    const settledAlerts = await Promise.allSettled(alertJobs.map((job) => job.send()));
    settledAlerts.forEach((settlement, i) => {
      if (settlement.status === 'rejected') {
        console.error(`[${alertJobs[i]!.league.displayName}] Alert did not send:`, settlement.reason);
      }
    });

    const everyFailedLeagueAlerted = settledAlerts.every(
      (settlement, i) => !alertJobs[i]!.failure || settlement.status === 'fulfilled',
    );
    if (failed.length > 0 && everyFailedLeagueAlerted) {
      setGithubOutput('alerted', 'true');
    }
  }

  console.info(`Done: ${results.length - failed.length}/${results.length} leagues succeeded.`);
  process.exitCode = exitCode;
}

const isRunDirectly = import.meta.url === `file://${process.argv[1]}`;
if (isRunDirectly) {
  main().catch((error) => {
    console.error('Recap failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
