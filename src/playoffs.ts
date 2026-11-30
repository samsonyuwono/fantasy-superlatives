import type { PlayoffRules } from './config.js';
import type { EspnPlayoffFormat, Standings, StandingsTeam } from './espn.js';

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
  resultsIfWinningOut: GameResult[];
  thoseResultsAreEnough: boolean;
}

export type RaceStatus =
  | { kind: 'clinched' }
  | { kind: 'eliminated' }
  | { kind: 'alive'; winsToClinch?: number; canClinchOnWins: boolean; fewestWinsToGetIn?: number; help?: HelpNeeded };

export interface PointsForEdge {
  rival: string;
  margin: number;
}

export interface PrimerTeam extends StandingsTeam {
  seed: number;
  playoff?: RaceStatus;
  bye?: RaceStatus;
  pointsForEdge?: PointsForEdge;
}

export interface PlayoffPicture {
  weeksLeft: number;
  playoffTeamCount: number;
  byeCount: number;
  seeding: PlayoffRules['seeding'] | 'unknown';
  tiebreaker?: PlayoffRules['tiebreaker'];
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
export function playoffFormat(espnFormat: EspnPlayoffFormat, rules?: PlayoffRules): PlayoffFormat {
  const { regularSeasonLength, playoffTeamCount } = espnFormat;
  const byeCount = playoffTeamCount > 0 ? nextPowerOfTwo(playoffTeamCount) - playoffTeamCount : 0;
  return { regularSeasonLength, playoffTeamCount, byeCount, rules };
}

/** True for the last `PRIMER_WEEKS` recaps of a league's regular season, when it has playoffs. */
export function isPrimerWeek(week: number, format: PlayoffFormat): boolean {
  return format.playoffTeamCount > 0 && week <= format.regularSeasonLength && week > format.regularSeasonLength - PRIMER_WEEKS;
}

const winUnits = (team: StandingsTeam) => 2 * team.wins + team.ties;

function hasUsableSeeds(teams: StandingsTeam[]): boolean {
  const seeds = new Set(teams.map((team) => team.seed));
  return teams.every((team) => typeof team.seed === 'number' && team.seed >= 1 && team.seed <= teams.length) && seeds.size === teams.length;
}

function inSeedOrder(teams: StandingsTeam[]): StandingsTeam[] {
  if (hasUsableSeeds(teams)) return [...teams].sort((first, second) => first.seed! - second.seed!);
  return [...teams].sort((first, second) => winUnits(second) - winUnits(first) || second.pointsFor - first.pointsFor);
}

interface RemainingGame {
  teamIndexes: [number, number];
  week: number;
}

const NO_WINNER_YET = -1;
const WINNER_VARIES = -2;

interface RaceTally {
  alwaysSurelyIn: boolean;
  alwaysSurelyOut: boolean;
  everSurelyIn: boolean;
  unsureWithWins: boolean[];
  fewestWinsSurelyIn: number;
  winOutsSurelyIn: number;
  winnerOfEachGameWhenWinningOut: Int32Array;
}

function raceStatusesOverEveryOutcome(teams: StandingsTeam[], games: RemainingGame[], spotCounts: number[]): RaceStatus[][] {
  const teamCount = teams.length;
  const baseUnits = teams.map(winUnits);
  const gamesLeftByTeam = new Array<number>(teamCount).fill(0);
  for (const { teamIndexes } of games) for (const teamIndex of teamIndexes) gamesLeftByTeam[teamIndex]!++;
  const tallies: RaceTally[][] = spotCounts.map(() =>
    teams.map((_, i) => ({
      alwaysSurelyIn: true,
      alwaysSurelyOut: true,
      everSurelyIn: false,
      unsureWithWins: new Array<boolean>(gamesLeftByTeam[i]! + 1).fill(false),
      fewestWinsSurelyIn: Infinity,
      winOutsSurelyIn: 0,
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
        const surelyIn = rivalsAhead + rivalsLevel < spots;
        if (surelyIn) {
          tally.everSurelyIn = true;
          tally.fewestWinsSurelyIn = Math.min(tally.fewestWinsSurelyIn, winsLeftTaken[i]!);
          if (winsLeftTaken[i] === gamesLeftByTeam[i]) {
            tally.winOutsSurelyIn++;
            const winners = tally.winnerOfEachGameWhenWinningOut;
            for (let game = 0; game < games.length; game++) {
              if (winners[game] === NO_WINNER_YET) winners[game] = winnerOfGame[game]!;
              else if (winners[game] !== winnerOfGame[game]) winners[game] = WINNER_VARIES;
            }
          }
        } else {
          tally.alwaysSurelyIn = false;
          tally.unsureWithWins[winsLeftTaken[i]!] = true;
        }
        if (rivalsAhead < spots) tally.alwaysSurelyOut = false;
      }
    }
  }

  return tallies.map((raceTallies) => raceTallies.map((tally, i) => statusFromTally(tally, i, teams, games)));
}

function helpNeeded(tally: RaceTally, teamIndex: number, teams: StandingsTeam[], games: RemainingGame[]): HelpNeeded {
  const otherGames = games.map((game, index) => ({ ...game, index })).filter((game) => !game.teamIndexes.includes(teamIndex));
  const resultsIfWinningOut = otherGames.flatMap((game): GameResult[] => {
    const winner = tally.winnerOfEachGameWhenWinningOut[game.index]!;
    if (winner < 0) return [];
    const loser = game.teamIndexes.find((index) => index !== winner)!;
    return [{ winner: teams[winner]!.name, loser: teams[loser]!.name, week: game.week }];
  });
  const outcomesWithThoseResults = 2 ** (otherGames.length - resultsIfWinningOut.length);
  return { resultsIfWinningOut, thoseResultsAreEnough: tally.winOutsSurelyIn === outcomesWithThoseResults };
}

function statusFromTally(tally: RaceTally, teamIndex: number, teams: StandingsTeam[], games: RemainingGame[]): RaceStatus {
  if (tally.alwaysSurelyIn) return { kind: 'clinched' };
  if (tally.alwaysSurelyOut) return { kind: 'eliminated' };
  let winsToClinch: number | undefined;
  for (let wins = tally.unsureWithWins.length - 1; wins >= 0 && !tally.unsureWithWins[wins]; wins--) winsToClinch = wins;
  if (!tally.everSurelyIn) return { kind: 'alive', winsToClinch, canClinchOnWins: false };
  return {
    kind: 'alive',
    winsToClinch,
    canClinchOnWins: true,
    fewestWinsToGetIn: tally.fewestWinsSurelyIn,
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

function remainingGames(standings: Standings, seeded: StandingsTeam[], weeksLeft: number): RemainingGame[] {
  const indexByTeamId = new Map(seeded.map((team, i) => [team.teamId, i]));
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
  const shortTeam = seeded.find((_, i) => (gamesLeftByTeam.get(i) ?? 0) !== weeksLeft);
  if (shortTeam) throw new Error(`ESPN's remaining schedule doesn't give ${shortTeam.name} ${weeksLeft} games, so the playoff scenarios can't be worked out.`);
  return games;
}

function pointsForEdge(team: StandingsTeam, seed: number, seeded: StandingsTeam[], spots: number): PointsForEdge | undefined {
  const rival = seed <= spots ? seeded[spots] : seeded[spots - 1];
  if (!rival || rival === team || winUnits(rival) !== winUnits(team)) return undefined;
  return { rival: rival.name, margin: team.pointsFor - rival.pointsFor };
}

/**
 * The playoff race after `week`: every team in seed order (ESPN's seeds, or record then points
 * for when ESPN sends none), with its playoff and bye status when the league seeds by record.
 * Statuses come from trying every win/loss result of the remaining games: a team is surely in
 * when fewer rivals than there are spots finish level with or ahead of it, and surely out when
 * enough finish ahead. Finishing level at the line is left to the tiebreaker, so it never counts
 * as a clinch or an elimination. Throws when ESPN's standings or remaining schedule don't line up
 * with `week`, rather than working out scenarios from stale numbers.
 */
export function playoffPicture(standings: Standings, format: PlayoffFormat, week: number): PlayoffPicture {
  const weeksLeft = Math.max(0, format.regularSeasonLength - week);
  const seeded = inSeedOrder(standings.teams);
  const spots = Math.min(format.playoffTeamCount, seeded.length);
  const seeding = format.rules?.seeding ?? 'unknown';
  const tiebreaker = format.rules?.tiebreaker;
  checkStandingsAreCurrent(seeded, week);

  const teams: PrimerTeam[] = seeded.map((team, i) => ({ ...team, seed: i + 1 }));
  if (seeding === 'record' && weeksLeft > 0) {
    const games = remainingGames(standings, seeded, weeksLeft);
    const spotCounts = format.byeCount > 0 ? [spots, format.byeCount] : [spots];
    const [playoffStatuses, byeStatuses] = raceStatusesOverEveryOutcome(seeded, games, spotCounts);
    teams.forEach((team, i) => {
      team.playoff = playoffStatuses![i];
      team.bye = byeStatuses?.[i];
      if (tiebreaker === 'pointsFor' && team.playoff?.kind === 'alive') team.pointsForEdge = pointsForEdge(team, team.seed, seeded, spots);
    });
  }

  return { weeksLeft, playoffTeamCount: spots, byeCount: format.byeCount, seeding, tiebreaker, teams };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const onePlace = (points: number) => points.toFixed(1);
const signedPoints = (points: number) => `${points >= 0 ? '+' : '−'}${onePlace(Math.abs(points))}`;

/** A team's record as W-L, or W-L-T when it has ties. */
export function recordText(team: StandingsTeam): string {
  return team.ties > 0 ? `${team.wins}-${team.losses}-${team.ties}` : `${team.wins}-${team.losses}`;
}

function clinchText(winsToClinch: number, weeksLeft: number, what: string): string {
  return winsToClinch === weeksLeft ? `clinches ${what} by winning out` : `clinches ${what} with ${plural(winsToClinch, 'more win')}`;
}

function byeRaceText(bye: RaceStatus | undefined, weeksLeft: number): string | undefined {
  if (bye?.kind !== 'alive' || !bye.canClinchOnWins) return undefined;
  return bye.winsToClinch !== undefined ? clinchText(bye.winsToClinch, weeksLeft, 'a bye') : 'still alive for a bye';
}

const MOST_RESULTS_LISTED = 3;

function listed(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function resultsByLoser(results: GameResult[], weeksLeft: number): string[] {
  const resultsByTeam = new Map<string, GameResult[]>();
  for (const result of results) resultsByTeam.set(result.loser, [...(resultsByTeam.get(result.loser) ?? []), result]);
  return [...resultsByTeam].map(([loser, losses]) => {
    if (weeksLeft > 1 && losses.length === weeksLeft) return `${loser} losing out`;
    return `${loser} losing to ${listed(losses.map((loss) => `${loss.winner} (Week ${loss.week})`))}`;
  });
}

function helpText(help: HelpNeeded, weeksLeft: number): string {
  const grouped = resultsByLoser(help.resultsIfWinningOut, weeksLeft);
  const shown = grouped.slice(0, MOST_RESULTS_LISTED);
  const unlisted = grouped.length - shown.length;
  if (unlisted > 0) shown.push(`${plural(unlisted, 'more team')} losing`);
  return help.thoseResultsAreEnough ? `in if they win out with ${listed(shown)}` : `needs to win out and more help, including ${listed(shown)}`;
}

function aliveText(status: Extract<RaceStatus, { kind: 'alive' }>, picture: PlayoffPicture): string {
  if (status.winsToClinch !== undefined) return clinchText(status.winsToClinch, picture.weeksLeft, 'a playoff spot');
  if (status.help && status.help.resultsIfWinningOut.length > 0) return helpText(status.help, picture.weeksLeft);
  if (status.fewestWinsToGetIn !== undefined) {
    const wins = status.fewestWinsToGetIn === picture.weeksLeft ? 'to win out' : plural(status.fewestWinsToGetIn, 'more win');
    return `needs ${wins} and help, with no single result a must`;
  }
  return picture.tiebreaker === 'pointsFor' ? 'can only get in on the points-for tiebreaker' : 'can only get in on a tiebreaker';
}

/**
 * One fixed sentence on where a team stands, shared by the email and the roast's fact sheet so
 * they always agree. Undefined when there's nothing it can say for sure (an unknown seeding rule,
 * or a points-seeded league before the final week).
 */
export function describePlayoffStatus(team: PrimerTeam, picture: PlayoffPicture): string | undefined {
  if (picture.weeksLeft === 0) {
    if (team.seed <= picture.byeCount) return 'first-round bye';
    return team.seed <= picture.playoffTeamCount ? 'in the playoffs' : 'out';
  }
  const { playoff, bye } = team;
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
  return `${lastIn.name} holds the last playoff spot by ${onePlace(lastIn.pointsFor - firstOut.pointsFor)} points for over ${firstOut.name}.`;
}

/** The race in one line, e.g. "2 weeks left · top 6 make it · top 2 get byes". */
export function describeRace(picture: PlayoffPicture): string {
  const parts = [`top ${picture.playoffTeamCount} make it`];
  if (picture.byeCount > 0) parts.push(`top ${picture.byeCount} get byes`);
  if (picture.weeksLeft > 0) parts.unshift(`${plural(picture.weeksLeft, 'week')} left`);
  return parts.join(' · ');
}
