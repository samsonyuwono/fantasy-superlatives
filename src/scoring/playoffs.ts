import type { PlayoffRules } from '../config.js';
import type { EspnPlayoffSettings, Standings, StandingsTeam } from '../espn/client.js';

/** How many recaps at the end of the regular season include the playoff primer. */
export const PRIMER_WEEKS = 3;

export interface PlayoffFormat {
  regularSeasonLength: number;
  playoffTeamCount: number;
  byeCount: number;
  rules?: PlayoffRules;
}

export interface GameResult {
  winner: string;
  loser: string;
  week: number;
}

export interface HelpNeeded {
  resultsNeededIfWinningOut: GameResult[];
  resultsAreEnough: boolean;
}

export type RaceStatus =
  | { kind: 'clinched' }
  | { kind: 'eliminated' }
  | { kind: 'alive'; winsToClinch?: number; canGetInWithoutTiebreaker: boolean; fewestWinsToGetInWithHelp?: number; help?: HelpNeeded };

export interface PointsForEdge {
  rival: string;
  margin: number;
}

export interface PrimerTeam extends StandingsTeam {
  seed: number;
  playoffRace?: RaceStatus;
  byeRace?: RaceStatus;
  pointsForEdge?: PointsForEdge;
}

export interface PlayoffPicture {
  weeksLeft: number;
  playoffTeamCount: number;
  byeCount: number;
  seeding: PlayoffRules['seeding'] | 'unknown';
  tiebreaker?: PlayoffRules['tiebreaker'];
  seedOrderIsCertain: boolean;
  teams: PrimerTeam[];
}

function nextPowerOfTwo(count: number): number {
  let bracketSize = 1;
  while (bracketSize < count) bracketSize *= 2;
  return bracketSize;
}

/**
 * Join ESPN's schedule settings with the league's `playoffs` rules from `leagues.json`. Byes fill
 * the bracket up to the next power of two, so 6 playoff teams means the top 2 get byes.
 */
export function playoffFormatFor(espnSettings: EspnPlayoffSettings, rules?: PlayoffRules): PlayoffFormat {
  const { regularSeasonLength, playoffTeamCount } = espnSettings;
  const byeCount = playoffTeamCount > 0 ? nextPowerOfTwo(playoffTeamCount) - playoffTeamCount : 0;
  return { regularSeasonLength, playoffTeamCount, byeCount, rules };
}

/** How many playoff rounds the bracket takes: 6 teams with 2 byes fill an 8-team bracket, so 3 rounds. */
export function playoffRounds(format: PlayoffFormat): number {
  return Math.log2(format.playoffTeamCount + format.byeCount);
}

/** True for the last `PRIMER_WEEKS` recaps of a league's regular season, when it has playoffs. */
export function isPrimerWeek(week: number, format: PlayoffFormat): boolean {
  return format.playoffTeamCount > 0 && week <= format.regularSeasonLength && week > format.regularSeasonLength - PRIMER_WEEKS;
}

const halfWins = (team: StandingsTeam) => 2 * team.wins + team.ties;

function hasUsableSeeds(teams: StandingsTeam[]): boolean {
  const seeds = new Set(teams.map((team) => team.seed));
  return teams.every((team) => typeof team.seed === 'number' && team.seed >= 1 && team.seed <= teams.length) && seeds.size === teams.length;
}

function inFallbackSeedOrder(teams: StandingsTeam[], rules: PlayoffRules | undefined): StandingsTeam[] {
  const byPointsFor = (first: StandingsTeam, second: StandingsTeam) => second.pointsFor - first.pointsFor;
  if (rules?.seeding === 'points') return [...teams].sort(byPointsFor);
  return [...teams].sort((first, second) => halfWins(second) - halfWins(first) || byPointsFor(first, second));
}

/** Every team in seed order: ESPN's seeds when it sent a full set, otherwise the league's seeding rules. */
export function teamsInSeedOrder(teams: StandingsTeam[], rules: PlayoffRules | undefined): StandingsTeam[] {
  return hasUsableSeeds(teams) ? [...teams].sort((first, second) => first.seed! - second.seed!) : inFallbackSeedOrder(teams, rules);
}

function fallbackOrderIsCertain(teamsInSeedOrder: StandingsTeam[], rules: PlayoffRules | undefined, lines: number[]): boolean {
  if (!rules) return false;
  if (rules.seeding === 'points' || rules.tiebreaker === 'pointsFor') return true;
  return lines.every((line) => {
    const lastAbove = teamsInSeedOrder[line - 1];
    const firstBelow = teamsInSeedOrder[line];
    return !lastAbove || !firstBelow || halfWins(lastAbove) !== halfWins(firstBelow);
  });
}

interface RemainingGame {
  teamIndexes: [number, number];
  week: number;
}

const NO_WINNER_YET = -1;
const WINNER_VARIES = -2;

interface RaceTally {
  safeInEveryOutcome: boolean;
  outInEveryOutcome: boolean;
  safeInSomeOutcome: boolean;
  notSafeWithWins: boolean[];
  fewestWinsToBeSafe: number;
  safeOutcomesWhenWinningOut: number;
  winnerOfEachGameWhenWinningOut: Int32Array;
}

function raceStatusesOverEveryOutcome(teams: StandingsTeam[], games: RemainingGame[], spotCounts: number[]): RaceStatus[][] {
  const teamCount = teams.length;
  const baseUnits = teams.map(halfWins);
  const gamesLeftByTeam = new Array<number>(teamCount).fill(0);
  for (const { teamIndexes } of games) for (const teamIndex of teamIndexes) gamesLeftByTeam[teamIndex]!++;
  const tallies: RaceTally[][] = spotCounts.map(() =>
    teams.map((_, i) => ({
      safeInEveryOutcome: true,
      outInEveryOutcome: true,
      safeInSomeOutcome: false,
      notSafeWithWins: new Array<boolean>(gamesLeftByTeam[i]! + 1).fill(false),
      fewestWinsToBeSafe: Infinity,
      safeOutcomesWhenWinningOut: 0,
      winnerOfEachGameWhenWinningOut: new Int32Array(games.length).fill(NO_WINNER_YET),
    })),
  );

  const highestUnits = Math.max(...baseUnits) + 2 * games.length;
  const units = new Int32Array(teamCount);
  const winsLeftTaken = new Int32Array(teamCount);
  const winnerOfGame = new Int32Array(games.length);
  const teamsWithUnits = new Int32Array(highestUnits + 2);
  const teamsAboveUnits = new Int32Array(highestUnits + 2);

  for (let outcome = 0; outcome < 2 ** games.length; outcome++) {
    units.set(baseUnits);
    winsLeftTaken.fill(0);
    for (let game = 0; game < games.length; game++) {
      const winner = games[game]!.teamIndexes[(outcome >> game) & 1]!;
      winnerOfGame[game] = winner;
      units[winner]! += 2;
      winsLeftTaken[winner]!++;
    }
    teamsWithUnits.fill(0);
    for (let i = 0; i < teamCount; i++) teamsWithUnits[units[i]!]!++;
    teamsAboveUnits[highestUnits + 1] = 0;
    for (let level = highestUnits; level >= 0; level--) teamsAboveUnits[level] = teamsAboveUnits[level + 1]! + teamsWithUnits[level + 1]!;

    for (let i = 0; i < teamCount; i++) {
      const rivalsAhead = teamsAboveUnits[units[i]!]!;
      const rivalsLevel = teamsWithUnits[units[i]!]! - 1;
      for (let race = 0; race < spotCounts.length; race++) {
        const spots = spotCounts[race]!;
        const tally = tallies[race]![i]!;
        const isSafe = rivalsAhead + rivalsLevel < spots;
        if (isSafe) {
          tally.safeInSomeOutcome = true;
          tally.fewestWinsToBeSafe = Math.min(tally.fewestWinsToBeSafe, winsLeftTaken[i]!);
          if (winsLeftTaken[i] === gamesLeftByTeam[i]) {
            tally.safeOutcomesWhenWinningOut++;
            const winners = tally.winnerOfEachGameWhenWinningOut;
            for (let game = 0; game < games.length; game++) {
              if (winners[game] === NO_WINNER_YET) winners[game] = winnerOfGame[game]!;
              else if (winners[game] !== winnerOfGame[game]) winners[game] = WINNER_VARIES;
            }
          }
        } else {
          tally.safeInEveryOutcome = false;
          tally.notSafeWithWins[winsLeftTaken[i]!] = true;
        }
        if (rivalsAhead < spots) tally.outInEveryOutcome = false;
      }
    }
  }

  return tallies.map((raceTallies) => raceTallies.map((tally, i) => statusFromTally(tally, i, teams, games)));
}

function helpNeeded(tally: RaceTally, teamIndex: number, teams: StandingsTeam[], games: RemainingGame[]): HelpNeeded {
  const otherGames = games.map((game, index) => ({ ...game, index })).filter((game) => !game.teamIndexes.includes(teamIndex));
  const resultsNeededIfWinningOut = otherGames.flatMap((game): GameResult[] => {
    const winner = tally.winnerOfEachGameWhenWinningOut[game.index]!;
    if (winner < 0) return [];
    const loser = game.teamIndexes.find((index) => index !== winner)!;
    return [{ winner: teams[winner]!.name, loser: teams[loser]!.name, week: game.week }];
  });
  const outcomesWithThoseResults = 2 ** (otherGames.length - resultsNeededIfWinningOut.length);
  return { resultsNeededIfWinningOut, resultsAreEnough: tally.safeOutcomesWhenWinningOut === outcomesWithThoseResults };
}

function statusFromTally(tally: RaceTally, teamIndex: number, teams: StandingsTeam[], games: RemainingGame[]): RaceStatus {
  if (tally.safeInEveryOutcome) return { kind: 'clinched' };
  if (tally.outInEveryOutcome) return { kind: 'eliminated' };
  let winsToClinch: number | undefined;
  for (let wins = tally.notSafeWithWins.length - 1; wins >= 0 && !tally.notSafeWithWins[wins]; wins--) winsToClinch = wins;
  if (!tally.safeInSomeOutcome) return { kind: 'alive', winsToClinch, canGetInWithoutTiebreaker: false };
  return {
    kind: 'alive',
    winsToClinch,
    canGetInWithoutTiebreaker: true,
    fewestWinsToGetInWithHelp: tally.fewestWinsToBeSafe,
    help: winsToClinch === undefined ? helpNeeded(tally, teamIndex, teams, games) : undefined,
  };
}

function checkStandingsAreCurrent(teams: StandingsTeam[], week: number): void {
  const behind = teams.find((team) => team.wins + team.losses + team.ties !== week);
  if (behind) {
    const gamesPlayed = behind.wins + behind.losses + behind.ties;
    throw new Error(`ESPN's standings don't match Week ${week} yet: ${behind.name} shows ${gamesPlayed} games played, not ${week}.`);
  }
}

function remainingGames(standings: Standings, teamsInSeedOrder: StandingsTeam[], weeksLeft: number): RemainingGame[] {
  const indexByTeamId = new Map(teamsInSeedOrder.map((team, i) => [team.teamId, i]));
  const games = standings.remainingMatchups.map((matchup): RemainingGame => {
    const firstTeam = indexByTeamId.get(matchup.homeTeamId);
    const secondTeam = indexByTeamId.get(matchup.awayTeamId);
    if (firstTeam === undefined || secondTeam === undefined) {
      throw new Error(`ESPN's Week ${matchup.week} schedule has a team that isn't in the standings (${matchup.homeTeamId} vs ${matchup.awayTeamId}).`);
    }
    return { teamIndexes: [firstTeam, secondTeam], week: matchup.week };
  });
  const gamesLeftByTeam = new Map<number, number>();
  for (const { teamIndexes } of games) for (const i of teamIndexes) gamesLeftByTeam.set(i, (gamesLeftByTeam.get(i) ?? 0) + 1);
  const shortTeam = teamsInSeedOrder.find((_, i) => (gamesLeftByTeam.get(i) ?? 0) !== weeksLeft);
  if (shortTeam) throw new Error(`ESPN's remaining schedule doesn't give ${shortTeam.name} ${weeksLeft} games, so the playoff scenarios can't be worked out.`);
  return games;
}

function pointsForEdge(team: StandingsTeam, seed: number, teamsInSeedOrder: StandingsTeam[], spots: number): PointsForEdge | undefined {
  const rival = seed <= spots ? teamsInSeedOrder[spots] : teamsInSeedOrder[spots - 1];
  if (!rival || rival === team || halfWins(rival) !== halfWins(team)) return undefined;
  return { rival: rival.name, margin: team.pointsFor - rival.pointsFor };
}

/**
 * The playoff race after `week`: every team in seed order, with its playoff and bye status when the
 * league seeds by record. The order is ESPN's seeds; when ESPN sends none, it follows the league's
 * rules (points for, or record then points for), and `seedOrderIsCertain` is false if a tie at the
 * playoff or bye line needs a tiebreaker that can't be applied here.
 * Statuses come from trying every win/loss result of the remaining games: a team is safe when
 * fewer rivals than there are spots finish level with or ahead of it, and out when
 * enough finish ahead. Finishing level at the line is left to the tiebreaker, so it never counts
 * as a clinch or an elimination. Throws when ESPN's standings or remaining schedule don't line up
 * with `week`, rather than working out scenarios from stale numbers.
 */
export function buildPlayoffPicture(standings: Standings, format: PlayoffFormat, week: number): PlayoffPicture {
  const weeksLeft = Math.max(0, format.regularSeasonLength - week);
  const espnSeedsAreUsable = hasUsableSeeds(standings.teams);
  const seededTeams = teamsInSeedOrder(standings.teams, format.rules);
  const spots = Math.min(format.playoffTeamCount, seededTeams.length);
  const seedOrderIsCertain = espnSeedsAreUsable || fallbackOrderIsCertain(seededTeams, format.rules, [spots, format.byeCount]);
  const seeding = format.rules?.seeding ?? 'unknown';
  const tiebreaker = format.rules?.tiebreaker;
  checkStandingsAreCurrent(seededTeams, week);

  const teams: PrimerTeam[] = seededTeams.map((team, i) => ({ ...team, seed: i + 1 }));
  if (seeding === 'record' && weeksLeft > 0) {
    const games = remainingGames(standings, seededTeams, weeksLeft);
    const spotCounts = format.byeCount > 0 ? [spots, format.byeCount] : [spots];
    const [playoffStatuses, byeStatuses] = raceStatusesOverEveryOutcome(seededTeams, games, spotCounts);
    teams.forEach((team, i) => {
      team.playoffRace = playoffStatuses![i];
      team.byeRace = byeStatuses?.[i];
      if (tiebreaker === 'pointsFor' && team.playoffRace?.kind === 'alive') team.pointsForEdge = pointsForEdge(team, team.seed, seededTeams, spots);
    });
  }

  return { weeksLeft, playoffTeamCount: spots, byeCount: format.byeCount, seeding, tiebreaker, seedOrderIsCertain, teams };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const oneDecimal = (points: number) => points.toFixed(1);
/** Points with a sign in front, e.g. "+12.8" or "−2.5", using a true minus sign. */
export const signedPoints = (points: number) => `${points >= 0 ? '+' : '−'}${oneDecimal(Math.abs(points))}`;

/** A team's record as W-L, or W-L-T when it has ties. */
export function recordText(team: StandingsTeam): string {
  return team.ties > 0 ? `${team.wins}-${team.losses}-${team.ties}` : `${team.wins}-${team.losses}`;
}

function clinchText(winsToClinch: number, weeksLeft: number, what: string): string {
  return winsToClinch === weeksLeft ? `clinches ${what} by winning out` : `clinches ${what} with ${plural(winsToClinch, 'more win')}`;
}

function byeRaceText(bye: RaceStatus | undefined, weeksLeft: number): string | undefined {
  if (bye?.kind !== 'alive' || !bye.canGetInWithoutTiebreaker) return undefined;
  return bye.winsToClinch !== undefined ? clinchText(bye.winsToClinch, weeksLeft, 'a bye') : 'still alive for a bye';
}

const MOST_TEAMS_LISTED = 3;

function joinedWithAnd(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function describeResultsByLoser(results: GameResult[], weeksLeft: number): string[] {
  const resultsByTeam = new Map<string, GameResult[]>();
  for (const result of results) resultsByTeam.set(result.loser, [...(resultsByTeam.get(result.loser) ?? []), result]);
  return [...resultsByTeam].map(([loser, losses]) => {
    if (weeksLeft > 1 && losses.length === weeksLeft) return `${loser} losing out`;
    return `${loser} losing to ${joinedWithAnd(losses.map((loss) => `${loss.winner} (Week ${loss.week})`))}`;
  });
}

function helpText(help: HelpNeeded, weeksLeft: number): string {
  const grouped = describeResultsByLoser(help.resultsNeededIfWinningOut, weeksLeft);
  const shown = grouped.slice(0, MOST_TEAMS_LISTED);
  const unlisted = grouped.length - shown.length;
  if (unlisted > 0) shown.push(`${plural(unlisted, 'more team')} losing`);
  return help.resultsAreEnough ? `in if they win out with ${joinedWithAnd(shown)}` : `needs to win out and more help, including ${joinedWithAnd(shown)}`;
}

function aliveText(status: Extract<RaceStatus, { kind: 'alive' }>, picture: PlayoffPicture): string {
  if (status.winsToClinch !== undefined) return clinchText(status.winsToClinch, picture.weeksLeft, 'a playoff spot');
  if (status.help && status.help.resultsNeededIfWinningOut.length > 0) return helpText(status.help, picture.weeksLeft);
  if (status.fewestWinsToGetInWithHelp !== undefined) {
    const wins = status.fewestWinsToGetInWithHelp === picture.weeksLeft ? 'to win out' : plural(status.fewestWinsToGetInWithHelp, 'more win');
    return `needs ${wins} and help, with no single result a must`;
  }
  return picture.tiebreaker === 'pointsFor' ? 'can only get in on the points-for tiebreaker' : 'can only get in on a tiebreaker';
}

/**
 * One fixed sentence on where a team stands, shared by the email and the roast's fact sheet so
 * they always agree. Undefined when there's nothing it can say for sure (an unknown seeding rule,
 * a points-seeded league before the final week, or final seeds that hinge on an unknown tiebreaker).
 */
export function describePlayoffStatus(team: PrimerTeam, picture: PlayoffPicture): string | undefined {
  if (picture.weeksLeft === 0) {
    if (!picture.seedOrderIsCertain) return undefined;
    if (team.seed <= picture.byeCount) return 'first-round bye';
    return team.seed <= picture.playoffTeamCount ? 'in the playoffs' : 'out';
  }
  const { playoffRace: playoff, byeRace: bye } = team;
  if (!playoff) return undefined;
  if (playoff.kind === 'eliminated') return 'eliminated';
  if (playoff.kind === 'clinched') {
    if (bye?.kind === 'clinched') return 'clinched a first-round bye';
    const byeRace = byeRaceText(bye, picture.weeksLeft);
    return byeRace ? `clinched a playoff spot; ${byeRace}` : 'clinched a playoff spot';
  }
  const parts = [aliveText(playoff, picture)];
  const byeRace = byeRaceText(bye, picture.weeksLeft);
  if (byeRace) parts.push(byeRace);
  if (team.pointsForEdge) parts.push(`points for vs ${team.pointsForEdge.rival}: ${signedPoints(team.pointsForEdge.margin)}`);
  return parts.join('; ');
}

/**
 * For a points-seeded league, who holds the last playoff spot and by how much. Undefined for
 * other leagues, or when every team makes the playoffs.
 */
export function describePointsCutLine(picture: PlayoffPicture): string | undefined {
  if (picture.seeding !== 'points' || picture.weeksLeft === 0) return undefined;
  const lastIn = picture.teams[picture.playoffTeamCount - 1];
  const firstOut = picture.teams[picture.playoffTeamCount];
  if (!lastIn || !firstOut) return undefined;
  return `${lastIn.name} holds the last playoff spot by ${oneDecimal(lastIn.pointsFor - firstOut.pointsFor)} points for over ${firstOut.name}.`;
}

/** The race in one line, e.g. "2 weeks left · top 6 make it · top 2 get byes". */
export function describeRace(picture: PlayoffPicture): string {
  const parts = [`top ${picture.playoffTeamCount} make it`];
  if (picture.byeCount > 0) parts.push(`top ${picture.byeCount} get byes`);
  if (picture.weeksLeft > 0) parts.unshift(`${plural(picture.weeksLeft, 'week')} left`);
  return parts.join(' · ');
}
