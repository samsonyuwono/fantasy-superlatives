import type { PlayoffRules } from '../config.js';
import type { StandingsTeam, WeekData } from '../espn/client.js';
import {
  decidedResults,
  matchupOutcome,
  optimalLineupPoints,
  startersOf,
  worstStartSit,
  type NormalizedMatchup,
  type NormalizedPlayer,
  type NormalizedTeam,
  type StartSitSwap,
} from './awards.js';
import { playoffRounds, teamsInSeedOrder, type PlayoffFormat } from './playoffs.js';

export interface SeededTeam extends StandingsTeam {
  seed: number;
}

export interface PlayoffSide {
  teamId: number;
  name: string;
  seed: number;
  score: number;
  projected?: number;
}

export interface PlayerPerformance {
  player: string;
  team: string;
  points: number;
  projected?: number;
}

export interface CostlyBench {
  team: string;
  optimalScore: number;
  swap?: StartSitSwap;
}

export interface PlayoffGame {
  number: number;
  advanced: PlayoffSide;
  eliminated: PlayoffSide;
  margin: number;
  tiedOnPoints: boolean;
  upset: boolean;
  hero?: PlayerPerformance;
  bust?: PlayerPerformance;
  costlyBench?: CostlyBench;
  biggestBoom?: PlayerPerformance;
}

export interface PreviewSide extends SeededTeam {
  projected?: number;
}

export interface PreviewGame {
  higherSeed: PreviewSide;
  lowerSeed: PreviewSide;
}

export interface PlayoffWeek {
  week: number;
  round: number;
  roundCount: number;
  games: PlayoffGame[];
  byes: SeededTeam[];
  nextRound?: PreviewGame[];
  champion?: SeededTeam;
}

export interface PlayoffWeekInput {
  week: number;
  format: PlayoffFormat;
  seededTeams: SeededTeam[];
  playoffWeeks: (WeekData & { week: number })[];
  nextWeek?: WeekData;
}

/** Every team with its seed (1 is the top seed), using ESPN's seeds or else the league's rules. */
export function seedTeams(teams: StandingsTeam[], rules: PlayoffRules | undefined): SeededTeam[] {
  return teamsInSeedOrder(teams, rules).map((team, i) => ({ ...team, seed: i + 1 }));
}

/** How far points ended up from a projection, in words, e.g. "13.2 over" or "2.5 under". */
export const overOrUnder = (points: number, projected: number) => `${Math.abs(points - projected).toFixed(1)} ${points >= projected ? 'over' : 'under'}`;

/** A team with its seed in front, e.g. "(3) Hurts Donut". */
export const seededName = (team: { seed: number; name: string }) => `(${team.seed}) ${team.name}`;

function higherSeedFirst<T>(first: T, second: T, seedOf: (team: T) => number): [T, T] {
  return seedOf(first) < seedOf(second) ? [first, second] : [second, first];
}

/** What a playoff round is called: the last is the Championship, the one before it the Semifinals. */
export function roundName(round: number, roundCount: number): string {
  if (round === roundCount) return 'Championship';
  if (round === roundCount - 1) return 'Semifinals';
  return `Round ${round}`;
}

/** True once `week` is past the league's last playoff round, so there's nothing left to recap. */
export function isPastPlayoffs(week: number, format: PlayoffFormat): boolean {
  return format.playoffTeamCount === 0 || week > format.regularSeasonLength + playoffRounds(format);
}

interface Decided {
  advancing: NormalizedTeam;
  eliminated: NormalizedTeam;
  margin: number;
  tiedOnPoints: boolean;
}

function decide(matchup: NormalizedMatchup, seedOf: (teamId: number) => number): Decided {
  const [decided] = decidedResults([matchup], 'winner');
  if (decided) {
    const [advancing, eliminated] = decided.teamId === matchup.home.teamId ? [matchup.home, matchup.away] : [matchup.away, matchup.home];
    return { advancing, eliminated, margin: decided.margin, tiedOnPoints: false };
  }
  const [advancing, eliminated] = higherSeedFirst(matchup.home, matchup.away, (team) => seedOf(team.teamId));
  return { advancing, eliminated, margin: 0, tiedOnPoints: true };
}

function projectedTotal(team: NormalizedTeam): number | undefined {
  const starters = startersOf(team);
  if (starters.length === 0 || starters.some((player) => player.projectedPoints === undefined)) return undefined;
  return starters.reduce((sum, player) => sum + player.projectedPoints!, 0);
}

const performance = (player: NormalizedPlayer, team: NormalizedTeam): PlayerPerformance => ({
  player: player.name,
  team: team.name,
  points: player.points,
  projected: player.projectedPoints,
});

function bestBy(players: { player: NormalizedPlayer; team: NormalizedTeam }[], score: (player: NormalizedPlayer) => number | undefined): PlayerPerformance | undefined {
  let best: { player: NormalizedPlayer; team: NormalizedTeam; value: number } | undefined;
  for (const { player, team } of players) {
    const value = score(player);
    if (value === undefined || value <= 0) continue;
    if (!best || value > best.value) best = { player, team, value };
  }
  return best && performance(best.player, best.team);
}

const startersWithTeam = (team: NormalizedTeam) => startersOf(team).map((player) => ({ player, team }));
const pointsOverProjection = (player: NormalizedPlayer) => (player.projectedPoints === undefined ? undefined : player.points - player.projectedPoints);

function costlyBench(matchup: NormalizedMatchup, eliminated: NormalizedTeam): CostlyBench | undefined {
  const optimalScore = optimalLineupPoints(eliminated);
  if (!matchupOutcome([matchup], eliminated.teamId, () => optimalScore).mistakeCostTheWin) return undefined;
  return { team: eliminated.name, optimalScore, swap: worstStartSit(eliminated) };
}

function playoffGame(matchup: NormalizedMatchup, seededTeamById: Map<number, SeededTeam>): Omit<PlayoffGame, 'number'> {
  const seedOf = (teamId: number) => seededTeamById.get(teamId)!.seed;
  const { advancing, eliminated, margin, tiedOnPoints } = decide(matchup, seedOf);
  const side = (team: NormalizedTeam): PlayoffSide => ({
    teamId: team.teamId,
    name: seededTeamById.get(team.teamId)!.name,
    seed: seedOf(team.teamId),
    score: team.score,
    projected: projectedTotal(team),
  });
  const named = (team: NormalizedTeam): NormalizedTeam => ({ ...team, name: seededTeamById.get(team.teamId)!.name });
  const [advancingTeam, eliminatedTeam] = [named(advancing), named(eliminated)];

  return {
    advanced: side(advancing),
    eliminated: side(eliminated),
    margin,
    tiedOnPoints,
    upset: seedOf(advancing.teamId) > seedOf(eliminated.teamId),
    hero: tiedOnPoints ? undefined : bestBy(startersWithTeam(advancingTeam), (player) => (player.points > margin ? player.points : undefined)),
    bust: bestBy(startersWithTeam(eliminatedTeam), (player) => {
      const shortfall = player.projectedPoints === undefined ? undefined : player.projectedPoints - player.points;
      return shortfall !== undefined && shortfall > margin ? shortfall : undefined;
    }),
    costlyBench: costlyBench(matchup, eliminatedTeam),
    biggestBoom: bestBy([...startersWithTeam(advancingTeam), ...startersWithTeam(eliminatedTeam)], pointsOverProjection),
  };
}

function winnersBracketGames(matchups: NormalizedMatchup[], alive: Set<number>): NormalizedMatchup[] {
  return matchups.filter((matchup) => alive.has(matchup.home.teamId) && alive.has(matchup.away.teamId));
}

function previewGame(matchup: NormalizedMatchup, seededTeamById: Map<number, SeededTeam>): PreviewGame {
  const previewSide = (team: NormalizedTeam): PreviewSide => ({ ...seededTeamById.get(team.teamId)!, projected: team.projectedScore });
  const [higherSeed, lowerSeed] = higherSeedFirst(previewSide(matchup.home), previewSide(matchup.away), (side) => side.seed);
  return { higherSeed, lowerSeed };
}

/**
 * The winners bracket for playoff `week`. The playoff teams start alive; each week, a game between
 * two alive teams is a winners-bracket game and its loser is out (ESPN's own bracket tag isn't
 * passed on by the library, and every consolation game has at least one team already out). A tie
 * on points sends the higher seed through. Alive teams without a game are on a bye.
 *
 * Each of this week's games says whether it was an upset, each team's projected total (the sum of
 * its starters' projections, when ESPN had one for every starter), and the players who decided it:
 * the hero (a winning starter who outscored the margin alone), the bust (a losing starter who fell
 * short of his projection by more than the margin), a bench that cost the game, and the starter who
 * beat his projection by the most. After the final round there's a champion; before it, the next
 * round's matchups from `nextWeek`, when ESPN has them. Throws when a playoff week is missing or
 * has no winners-bracket game, rather than guessing who is still alive.
 */
export function buildPlayoffWeek({ week, format, seededTeams, playoffWeeks, nextWeek }: PlayoffWeekInput): PlayoffWeek {
  const seededTeamById = new Map(seededTeams.map((team) => [team.teamId, team]));
  const alive = new Set(seededTeams.filter((team) => team.seed <= format.playoffTeamCount).map((team) => team.teamId));
  const seedOf = (teamId: number) => seededTeamById.get(teamId)!.seed;
  const round = week - format.regularSeasonLength;
  const roundCount = playoffRounds(format);

  for (let playoffWeek = format.regularSeasonLength + 1; playoffWeek < week; playoffWeek++) {
    const earlierWeek = playoffWeeks.find((candidate) => candidate.week === playoffWeek);
    if (!earlierWeek) throw new Error(`Week ${playoffWeek} of the playoffs is missing, so the bracket can't be followed.`);
    for (const matchup of winnersBracketGames(earlierWeek.matchups, alive)) alive.delete(decide(matchup, seedOf).eliminated.teamId);
  }

  const thisWeek = playoffWeeks.find((candidate) => candidate.week === week);
  const games = winnersBracketGames(thisWeek?.matchups ?? [], alive);
  if (games.length === 0) throw new Error(`Week ${week} has no winners-bracket game between the ${alive.size} teams still alive.`);

  const teamsInGames = new Set(games.flatMap((matchup) => [matchup.home.teamId, matchup.away.teamId]));
  const byes = seededTeams.filter((team) => alive.has(team.teamId) && !teamsInGames.has(team.teamId));
  const playoffGames = games
    .map((matchup) => playoffGame(matchup, seededTeamById))
    .sort((first, second) => Math.min(first.advanced.seed, first.eliminated.seed) - Math.min(second.advanced.seed, second.eliminated.seed))
    .map((game, i) => ({ ...game, number: i + 1 }));
  for (const game of playoffGames) alive.delete(game.eliminated.teamId);

  const result: PlayoffWeek = { week, round, roundCount, games: playoffGames, byes };
  if (round >= roundCount) {
    const [championId] = [...alive];
    if (alive.size === 1 && championId !== undefined) result.champion = seededTeamById.get(championId);
    return result;
  }
  if (nextWeek) {
    result.nextRound = winnersBracketGames(nextWeek.matchups, alive)
      .map((matchup) => previewGame(matchup, seededTeamById))
      .sort((first, second) => first.higherSeed.seed - second.higherSeed.seed);
  }
  return result;
}
