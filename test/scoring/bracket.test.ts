import { describe, it, expect } from 'vitest';
import { buildPlayoffWeek, isPastPlayoffs, roundName, seedTeams, type SeededTeam } from '../../src/scoring/bracket.js';
import { playoffFormatFor } from '../../src/scoring/playoffs.js';
import type { NormalizedMatchup, NormalizedPlayer, NormalizedTeam } from '../../src/scoring/awards.js';
import type { WeekData } from '../../src/espn/client.js';

const REGULAR_SEASON = 14;

const seeded = (count: number): SeededTeam[] =>
  Array.from({ length: count }, (_, i) => ({
    teamId: 100 + i + 1,
    name: `Seed ${i + 1}`,
    wins: 14 - i,
    losses: i,
    ties: 0,
    pointsFor: 1500 - i * 10,
    seed: i + 1,
  }));

const idOfSeed = (seed: number) => 100 + seed;

const player = (name: string, points: number, slot: string, eligibleSlots: string[], projectedPoints?: number): NormalizedPlayer => ({
  name,
  points,
  slot,
  eligibleSlots,
  projectedPoints,
});

function scoringTeam(seed: number, score: number, projectedScore?: number): NormalizedTeam {
  return {
    teamId: idOfSeed(seed),
    name: `Team ${idOfSeed(seed)}`,
    score,
    projectedScore,
    players: [player(`Starter ${seed}`, score, 'QB', ['QB'], score)],
  };
}

const game = (home: NormalizedTeam, away: NormalizedTeam): NormalizedMatchup => ({ home, away });
const simpleGame = (homeSeed: number, homeScore: number, awaySeed: number, awayScore: number) =>
  game(scoringTeam(homeSeed, homeScore), scoringTeam(awaySeed, awayScore));
const weekOf = (week: number, matchups: NormalizedMatchup[]): WeekData & { week: number } => ({ week, matchups });

const sixTeams = playoffFormatFor({ regularSeasonLength: REGULAR_SEASON, playoffTeamCount: 6 });
const fourTeams = playoffFormatFor({ regularSeasonLength: REGULAR_SEASON, playoffTeamCount: 4 });
const eightTeams = playoffFormatFor({ regularSeasonLength: REGULAR_SEASON, playoffTeamCount: 8 });

const roundOneOfSix = weekOf(15, [simpleGame(3, 100, 6, 110), simpleGame(4, 120, 5, 90), simpleGame(7, 80, 10, 70), simpleGame(8, 60, 9, 65)]);

describe('roundName', () => {
  it('names the last two rounds and numbers the rest', () => {
    expect(roundName(3, 3)).toBe('Championship');
    expect(roundName(2, 3)).toBe('Semifinals');
    expect(roundName(1, 3)).toBe('Round 1');
  });
});

describe('isPastPlayoffs', () => {
  it('runs through the last playoff round', () => {
    expect(isPastPlayoffs(17, sixTeams)).toBe(false);
    expect(isPastPlayoffs(18, sixTeams)).toBe(true);
    expect(isPastPlayoffs(16, fourTeams)).toBe(false);
    expect(isPastPlayoffs(17, fourTeams)).toBe(true);
  });

  it('runs into Week 18 for a 15-week regular season with 3 playoff rounds', () => {
    const fifteenWeekSeason = playoffFormatFor({ regularSeasonLength: 15, playoffTeamCount: 6 });
    expect(isPastPlayoffs(18, fifteenWeekSeason)).toBe(false);
    expect(isPastPlayoffs(19, fifteenWeekSeason)).toBe(true);
  });

  it('is always past for a league without playoffs', () => {
    expect(isPastPlayoffs(15, playoffFormatFor({ regularSeasonLength: REGULAR_SEASON, playoffTeamCount: 0 }))).toBe(true);
  });
});

describe('seedTeams', () => {
  it('uses ESPN seeds when every team has one', () => {
    const teams = [
      { teamId: 1, name: 'A', wins: 10, losses: 4, ties: 0, pointsFor: 1400, seed: 2 },
      { teamId: 2, name: 'B', wins: 11, losses: 3, ties: 0, pointsFor: 1300, seed: 1 },
    ];
    expect(seedTeams(teams, undefined).map((team) => [team.name, team.seed])).toEqual([
      ['B', 1],
      ['A', 2],
    ]);
  });

  it('falls back to the league rules without ESPN seeds', () => {
    const teams = [
      { teamId: 1, name: 'A', wins: 10, losses: 4, ties: 0, pointsFor: 1400 },
      { teamId: 2, name: 'B', wins: 10, losses: 4, ties: 0, pointsFor: 1500 },
    ];
    expect(seedTeams(teams, { seeding: 'record', tiebreaker: 'pointsFor' }).map((team) => team.name)).toEqual(['B', 'A']);
  });
});

describe('buildPlayoffWeek bracket', () => {
  it('recaps the first round of a 6-team bracket with byes, ignoring consolation games', () => {
    const playoffWeek = buildPlayoffWeek({ week: 15, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [roundOneOfSix] });

    expect(playoffWeek.round).toBe(1);
    expect(playoffWeek.roundCount).toBe(3);
    expect(playoffWeek.games.map((entry) => [entry.number, entry.advanced.name, entry.eliminated.name])).toEqual([
      [1, 'Seed 6', 'Seed 3'],
      [2, 'Seed 4', 'Seed 5'],
    ]);
    expect(playoffWeek.byes.map((team) => team.name)).toEqual(['Seed 1', 'Seed 2']);
    expect(playoffWeek.champion).toBeUndefined();
  });

  it('flags an upset only when the lower seed goes through', () => {
    const [upset, chalk] = buildPlayoffWeek({ week: 15, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [roundOneOfSix] }).games;
    expect(upset!.upset).toBe(true);
    expect(upset!.margin).toBe(10);
    expect(chalk!.upset).toBe(false);
  });

  it('previews the next round from next week\'s matchups between teams still alive', () => {
    const nextWeek: WeekData = {
      matchups: [
        game(scoringTeam(1, 0, 124.5), scoringTeam(6, 0, 112)),
        game(scoringTeam(4, 0, 121.7), scoringTeam(2, 0, 118.3)),
        simpleGame(3, 0, 5, 0),
      ],
    };
    const playoffWeek = buildPlayoffWeek({ week: 15, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [roundOneOfSix], nextWeek });

    expect(playoffWeek.nextRound!.map((preview) => [preview.higherSeed.seed, preview.higherSeed.projected, preview.lowerSeed.seed, preview.lowerSeed.projected])).toEqual([
      [1, 124.5, 6, 112],
      [2, 118.3, 4, 121.7],
    ]);
  });

  it('has no preview when next week\'s matchups are unavailable', () => {
    expect(buildPlayoffWeek({ week: 15, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [roundOneOfSix] }).nextRound).toBeUndefined();
  });

  it('follows earlier rounds to find who is still alive, then crowns the champion', () => {
    const semifinals = weekOf(16, [simpleGame(1, 130, 6, 100), simpleGame(2, 90, 4, 95), simpleGame(3, 120, 5, 80)]);
    const final = weekOf(17, [simpleGame(1, 140, 4, 133), simpleGame(6, 150, 2, 100)]);

    const semifinalWeek = buildPlayoffWeek({ week: 16, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [roundOneOfSix, semifinals] });
    expect(semifinalWeek.games.map((entry) => entry.advanced.name)).toEqual(['Seed 1', 'Seed 4']);
    expect(semifinalWeek.byes).toEqual([]);

    const finalWeek = buildPlayoffWeek({ week: 17, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [roundOneOfSix, semifinals, final] });
    expect(finalWeek.games).toHaveLength(1);
    expect(finalWeek.champion?.name).toBe('Seed 1');
    expect(finalWeek.nextRound).toBeUndefined();
  });

  it('handles a 4-team bracket with no byes', () => {
    const playoffWeek = buildPlayoffWeek({
      week: 15,
      format: fourTeams,
      seededTeams: seeded(8),
      playoffWeeks: [weekOf(15, [simpleGame(1, 100, 4, 90), simpleGame(2, 80, 3, 85), simpleGame(5, 70, 8, 60)])],
    });
    expect(playoffWeek.roundCount).toBe(2);
    expect(playoffWeek.byes).toEqual([]);
    expect(playoffWeek.games).toHaveLength(2);
  });

  it('handles an 8-team bracket', () => {
    const playoffWeek = buildPlayoffWeek({
      week: 15,
      format: eightTeams,
      seededTeams: seeded(12),
      playoffWeeks: [weekOf(15, [simpleGame(1, 100, 8, 90), simpleGame(4, 80, 5, 85), simpleGame(3, 100, 6, 90), simpleGame(2, 80, 7, 70), simpleGame(9, 1, 12, 2)])],
    });
    expect(playoffWeek.roundCount).toBe(3);
    expect(playoffWeek.byes).toEqual([]);
    expect(playoffWeek.games.map((entry) => entry.number)).toEqual([1, 2, 3, 4]);
  });

  it('handles a 7-team bracket where only the top seed has a bye', () => {
    const sevenTeams = playoffFormatFor({ regularSeasonLength: REGULAR_SEASON, playoffTeamCount: 7 });
    const playoffWeek = buildPlayoffWeek({
      week: 15,
      format: sevenTeams,
      seededTeams: seeded(10),
      playoffWeeks: [weekOf(15, [simpleGame(2, 100, 7, 90), simpleGame(3, 80, 6, 85), simpleGame(4, 100, 5, 90), simpleGame(8, 70, 9, 60)])],
    });
    expect(playoffWeek.roundCount).toBe(3);
    expect(playoffWeek.byes.map((team) => team.seed)).toEqual([1]);
    expect(playoffWeek.games).toHaveLength(3);
  });

  it('sends the higher seed through on a tie, and calls it no upset', () => {
    const playoffWeek = buildPlayoffWeek({ week: 15, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [weekOf(15, [simpleGame(6, 100, 3, 100), simpleGame(4, 120, 5, 90)])] });
    const [tie] = playoffWeek.games;
    expect(tie!.tiedOnPoints).toBe(true);
    expect(tie!.advanced.name).toBe('Seed 3');
    expect(tie!.upset).toBe(false);
    expect(tie!.hero).toBeUndefined();
  });

  it('throws when an earlier playoff week is missing', () => {
    expect(() => buildPlayoffWeek({ week: 16, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [weekOf(16, [])] })).toThrow(/Week 15 of the playoffs is missing/);
  });

  it('throws when this week has no winners-bracket game', () => {
    expect(() => buildPlayoffWeek({ week: 15, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [weekOf(15, [simpleGame(7, 1, 8, 2)])] })).toThrow(/no winners-bracket game/);
  });
});

const mainLineup = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB/WR/TE', 'RB/WR/TE', 'D/ST'];
const secondLineup = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'RB/WR/TE', 'K', 'D/ST'];
const FLEX = 'RB/WR/TE';

function lineupTeam(seed: number, lineupSlots: string[], players: NormalizedPlayer[]): NormalizedTeam {
  const starters = players.filter((entry) => entry.slot !== 'Bench' && entry.slot !== 'IR');
  return { teamId: idOfSeed(seed), name: `Team ${idOfSeed(seed)}`, score: starters.reduce((sum, entry) => sum + entry.points, 0), players, lineupSlots };
}

function fullLineup(prefix: string, lineupSlots: string[], points: number, projected: number | undefined): NormalizedPlayer[] {
  return lineupSlots.map((slot, i) => player(`${prefix} ${slot} ${i}`, points, slot, slot === FLEX ? ['RB', 'WR', FLEX] : [slot], projected));
}

describe.each([
  ['Main (2 FLEX, no K)', mainLineup],
  ['second (K, 1 FLEX)', secondLineup],
])('buildPlayoffWeek difference-makers in the %s lineup', (_label, lineupSlots) => {
  const weekWith = (winnerPlayers: NormalizedPlayer[], loserPlayers: NormalizedPlayer[]) => {
    const winner = lineupTeam(6, lineupSlots, winnerPlayers);
    const loser = lineupTeam(3, lineupSlots, loserPlayers);
    return buildPlayoffWeek({ week: 15, format: sixTeams, seededTeams: seeded(10), playoffWeeks: [weekOf(15, [game(loser, winner), simpleGame(4, 120, 5, 90)])] }).games[0]!;
  };

  it('finds the hero, the bust, the costly bench and the biggest boom', () => {
    const winnerPlayers = [player('Puka Nacua', 27.3, 'WR', ['WR', FLEX], 14.1), ...fullLineup('Winner', lineupSlots.slice(1), 10, 10)];
    const loserPlayers = [
      player('Jalen Hurts', 9.1, 'QB', ['QB'], 22.4),
      player('Zack Moss', 4.2, FLEX, ['RB', FLEX], 9),
      ...fullLineup('Loser', lineupSlots.filter((slot) => slot !== 'QB').slice(1), 13, 10),
      player('Rico Dowdle', 17, 'Bench', ['RB', FLEX], 8),
    ];
    const entry = weekWith(winnerPlayers, loserPlayers);
    const margin = entry.advanced.score - entry.eliminated.score;

    expect(entry.upset).toBe(true);
    expect(margin).toBeGreaterThan(0);
    expect(margin).toBeLessThan(13);
    expect(entry.hero).toMatchObject({ player: 'Puka Nacua', points: 27.3 });
    expect(entry.bust).toMatchObject({ player: 'Jalen Hurts', projected: 22.4 });
    expect(entry.costlyBench).toMatchObject({ team: 'Seed 3', swap: { benched: 'Rico Dowdle', started: 'Zack Moss' } });
    expect(entry.costlyBench!.optimalScore).toBeGreaterThan(entry.advanced.score);
    expect(entry.biggestBoom).toMatchObject({ player: 'Puka Nacua' });
    expect(entry.advanced.projected).toBeCloseTo(14.1 + (lineupSlots.length - 1) * 10);
  });

  it('leaves every difference-maker out of a blowout with no projections', () => {
    const entry = weekWith(fullLineup('Winner', lineupSlots, 20, undefined), fullLineup('Loser', lineupSlots, 2, undefined));

    expect(entry.hero).toBeUndefined();
    expect(entry.bust).toBeUndefined();
    expect(entry.costlyBench).toBeUndefined();
    expect(entry.biggestBoom).toBeUndefined();
    expect(entry.advanced.projected).toBeUndefined();
  });
});
