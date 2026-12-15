import { describe, it, expect } from 'vitest';
import {
  describePlayoffStatus,
  describePointsCutLine,
  describeRace,
  isPrimerWeek,
  playoffFormatFor,
  buildPlayoffPicture,
  recordText,
  type PlayoffFormat,
  type PlayoffPicture,
  type PrimerTeam,
  type RaceStatus,
} from '../../src/scoring/playoffs.js';
import type { ScheduledMatchup, Standings, StandingsTeam } from '../../src/espn/client.js';
import type { PlayoffRules } from '../../src/config.js';

function team(teamId: number, name: string, wins: number, losses: number, pointsFor: number, seed?: number, ties = 0): StandingsTeam {
  return { teamId, name, wins, losses, ties, pointsFor, seed };
}

function matchup(week: number, homeTeamId: number, awayTeamId: number): ScheduledMatchup {
  return { week, homeTeamId, awayTeamId };
}

function roundRobin(teamIds: number[], firstWeek: number, weeks: number): ScheduledMatchup[] {
  const rotating = teamIds.slice(1);
  const matchups: ScheduledMatchup[] = [];
  for (let round = 0; round < weeks; round++) {
    const order = [teamIds[0]!, ...rotating];
    for (let i = 0; i < order.length / 2; i++) matchups.push(matchup(firstWeek + round, order[i]!, order[order.length - 1 - i]!));
    rotating.unshift(rotating.pop()!);
  }
  return matchups;
}

const RECORD_WITH_POINTS_FOR: PlayoffRules = { seeding: 'record', tiebreaker: 'pointsFor' };

function format(regularSeasonLength: number, playoffTeamCount: number, rules?: PlayoffRules): PlayoffFormat {
  return playoffFormatFor({ regularSeasonLength, playoffTeamCount }, rules);
}

const statusesOf = (picture: PlayoffPicture) => Object.fromEntries(picture.teams.map((entry) => [entry.name, describePlayoffStatus(entry, picture)]));

describe('playoffFormatFor', () => {
  it.each([
    [6, 2],
    [4, 0],
    [8, 0],
    [3, 1],
    [10, 6],
    [2, 0],
    [0, 0],
  ])('gives %i playoff teams %i byes', (playoffTeamCount, byeCount) => {
    expect(format(14, playoffTeamCount).byeCount).toBe(byeCount);
  });
});

describe('isPrimerWeek', () => {
  it.each([
    [11, false],
    [12, true],
    [14, true],
    [15, false],
  ])('in a 14-week season, Week %i is %s', (week, expected) => {
    expect(isPrimerWeek(week, format(14, 6))).toBe(expected);
  });

  it('follows the league’s own season length', () => {
    expect(isPrimerWeek(12, format(15, 6))).toBe(false);
    expect(isPrimerWeek(13, format(15, 6))).toBe(true);
    expect(isPrimerWeek(15, format(15, 6))).toBe(true);
  });

  it('is never a primer week in a league without playoffs', () => {
    expect(isPrimerWeek(14, format(14, 0))).toBe(false);
  });
});

describe('buildPlayoffPicture: 4 teams, top 2 make it, 1 week left', () => {
  const teams = [team(1, 'Alpha', 3, 0, 400, 1), team(2, 'Bravo', 2, 1, 350, 2), team(3, 'Charlie', 1, 2, 300, 3), team(4, 'Delta', 0, 3, 250, 4)];
  const standings: Standings = { teams, remainingMatchups: [matchup(4, 1, 4), matchup(4, 2, 3)] };

  it('clinches, eliminates, and leaves a tie at the line to the tiebreaker', () => {
    const picture = buildPlayoffPicture(standings, format(4, 2, RECORD_WITH_POINTS_FOR), 3);
    expect(statusesOf(picture)).toEqual({
      Alpha: 'clinched a playoff spot',
      Bravo: 'clinches a playoff spot by winning out',
      Charlie: 'can only get in on the points-for tiebreaker',
      Delta: 'eliminated',
    });
  });

  it('says "a tiebreaker" when the league breaks ties another way', () => {
    const picture = buildPlayoffPicture(standings, format(4, 2, { seeding: 'record', tiebreaker: 'headToHead' }), 3);
    expect(statusesOf(picture).Charlie).toBe('can only get in on a tiebreaker');
  });
});

describe('buildPlayoffPicture: a three-way tie is never a clinch', () => {
  const teams = [team(1, 'Alpha', 3, 0, 600, 1), team(2, 'Bravo', 2, 1, 500, 2), team(3, 'Charlie', 2, 1, 520, 3), team(4, 'Delta', 0, 3, 250, 4)];
  const standings: Standings = { teams, remainingMatchups: [matchup(4, 1, 2), matchup(4, 3, 4)] };
  const picture = buildPlayoffPicture(standings, format(4, 2, RECORD_WITH_POINTS_FOR), 3);

  it('needs Alpha to win, because a loss can leave three teams level for two spots', () => {
    expect(statusesOf(picture).Alpha).toBe('clinches a playoff spot by winning out');
  });

  it('names the result each bubble team needs, and their points-for gap', () => {
    expect(statusesOf(picture)).toMatchObject({
      Bravo: 'in if they win out with Charlie losing to Delta (Week 4); points for vs Charlie: −20.0',
      Charlie: 'in if they win out with Bravo losing to Alpha (Week 4); points for vs Bravo: +20.0',
      Delta: 'eliminated',
    });
  });
});

describe('buildPlayoffPicture: 12 teams, top 6 make it, 2 byes, 2 weeks left', () => {
  const records: [number, number][] = [[11, 1], [10, 2], [8, 4], [7, 5], [7, 5], [6, 6], [6, 6], [5, 7], [5, 7], [4, 8], [2, 10], [1, 11]];
  const teams = records.map(([wins, losses], i) => team(i + 1, `Team ${i + 1}`, wins, losses, 1500 - i * 10, i + 1));
  const standings: Standings = { teams, remainingMatchups: roundRobin(teams.map((entry) => entry.teamId), 13, 2) };
  const picture = buildPlayoffPicture(standings, format(14, 6, RECORD_WITH_POINTS_FOR), 12);
  const statuses = statusesOf(picture);

  it('marks the byes and the dead teams', () => {
    expect(picture.byeCount).toBe(2);
    expect(statuses['Team 1']).toBe('clinched a first-round bye');
    expect(statuses['Team 12']).toBe('eliminated');
    expect(statuses['Team 11']).toBe('eliminated');
  });

  it('never clinches more teams than there are spots', () => {
    const clinchedPlayoff = picture.teams.filter((entry) => entry.playoffRace?.kind === 'clinched');
    const clinchedBye = picture.teams.filter((entry) => entry.byeRace?.kind === 'clinched');
    expect(clinchedPlayoff.length).toBeLessThanOrEqual(6);
    expect(clinchedBye.length).toBeLessThanOrEqual(2);
  });

  it('describes the race', () => {
    expect(describeRace(picture)).toBe('2 weeks left · top 6 make it · top 2 get byes');
  });
});

describe('buildPlayoffPicture: 10 teams, top 4 make it, no byes', () => {
  const records: [number, number][] = [[10, 3], [9, 4], [8, 5], [7, 6], [7, 6], [6, 7], [6, 7], [5, 8], [4, 9], [3, 10]];
  const teams = records.map(([wins, losses], i) => team(i + 1, `Team ${i + 1}`, wins, losses, 1400 - i * 10, i + 1));
  const standings: Standings = { teams, remainingMatchups: roundRobin(teams.map((entry) => entry.teamId), 14, 1) };
  const picture = buildPlayoffPicture(standings, format(14, 4, RECORD_WITH_POINTS_FOR), 13);

  it('has no bye race', () => {
    expect(picture.byeCount).toBe(0);
    expect(picture.teams.every((entry) => entry.byeRace === undefined)).toBe(true);
    expect(describeRace(picture)).toBe('1 week left · top 4 make it');
  });

  it('eliminates teams that can’t reach the line', () => {
    expect(statusesOf(picture)['Team 10']).toBe('eliminated');
  });
});

describe('buildPlayoffPicture: 8 teams, top 6 make it', () => {
  const records: [number, number][] = [[10, 2], [9, 3], [7, 5], [6, 6], [6, 6], [5, 7], [3, 9], [2, 10]];
  const teams = records.map(([wins, losses], i) => team(i + 1, `Team ${i + 1}`, wins, losses, 1300 - i * 10, i + 1));
  const standings: Standings = { teams, remainingMatchups: roundRobin(teams.map((entry) => entry.teamId), 13, 2) };

  it('lets only two teams miss out', () => {
    const picture = buildPlayoffPicture(standings, format(14, 6, RECORD_WITH_POINTS_FOR), 12);
    expect(picture.playoffTeamCount).toBe(6);
    expect(statusesOf(picture)['Team 1']).toBe('clinched a first-round bye');
    expect(statusesOf(picture)['Team 8']).toBe('eliminated');
  });
});

describe('buildPlayoffPicture: ties in records', () => {
  it('counts a tie as half a win and as a game played', () => {
    const teams = [team(1, 'Alpha', 6, 5, 900), team(2, 'Bravo', 5, 5, 950, undefined, 1), team(3, 'Charlie', 5, 6, 990)];
    const picture = buildPlayoffPicture({ teams, remainingMatchups: [] }, format(11, 1), 11);
    expect(picture.teams.map((entry) => entry.name)).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(recordText(picture.teams[1]!)).toBe('5-5-1');
    expect(recordText(picture.teams[0]!)).toBe('6-5');
  });
});

describe('buildPlayoffPicture: seeding the primer can’t work out', () => {
  const teams = [team(1, 'Alpha', 8, 4, 1400, 1), team(2, 'Bravo', 7, 5, 1300, 2), team(3, 'Charlie', 6, 6, 1250, 3), team(4, 'Delta', 5, 7, 1200, 4)];
  const standings: Standings = { teams, remainingMatchups: [matchup(13, 1, 2), matchup(13, 3, 4), matchup(14, 1, 3), matchup(14, 2, 4)] };

  it('gives a points-seeded league standings and the cut line, with no win scenarios', () => {
    const picture = buildPlayoffPicture(standings, format(14, 2, { seeding: 'points' }), 12);
    expect(Object.values(statusesOf(picture)).every((status) => status === undefined)).toBe(true);
    expect(describePointsCutLine(picture)).toBe('Bravo holds the last playoff spot by 50.0 points for over Charlie.');
  });

  it('gives a league without playoff rules standings only', () => {
    const picture = buildPlayoffPicture(standings, format(14, 2), 12);
    expect(picture.seeding).toBe('unknown');
    expect(Object.values(statusesOf(picture)).every((status) => status === undefined)).toBe(true);
    expect(describePointsCutLine(picture)).toBeUndefined();
  });
});

describe('buildPlayoffPicture: the final week', () => {
  it('gives the final seeds, with nothing left to play', () => {
    const teams = [team(1, 'Alpha', 10, 4, 1500, 1), team(2, 'Bravo', 9, 5, 1400, 2), team(3, 'Charlie', 8, 6, 1300, 3), team(4, 'Delta', 3, 11, 1000, 4)];
    const picture = buildPlayoffPicture({ teams, remainingMatchups: [] }, format(14, 3, RECORD_WITH_POINTS_FOR), 14);
    expect(picture.weeksLeft).toBe(0);
    expect(statusesOf(picture)).toEqual({ Alpha: 'first-round bye', Bravo: 'in the playoffs', Charlie: 'in the playoffs', Delta: 'out' });
    expect(describeRace(picture)).toBe('top 3 make it · top 1 get byes');
  });
});

describe('buildPlayoffPicture: seed order', () => {
  it('uses ESPN’s seeds, even when they disagree with points for', () => {
    const teams = [team(1, 'Alpha', 6, 6, 1500, 2), team(2, 'Bravo', 6, 6, 1400, 1)];
    const picture = buildPlayoffPicture({ teams, remainingMatchups: [] }, format(12, 1), 12);
    expect(picture.teams.map((entry) => entry.name)).toEqual(['Bravo', 'Alpha']);
  });

  it('falls back to record, then points for, when ESPN sends no seeds', () => {
    const teams = [team(1, 'Alpha', 5, 7, 1500), team(2, 'Bravo', 6, 6, 1400), team(3, 'Charlie', 6, 6, 1450)];
    const picture = buildPlayoffPicture({ teams, remainingMatchups: [] }, format(12, 1), 12);
    expect(picture.teams.map((entry) => entry.name)).toEqual(['Charlie', 'Bravo', 'Alpha']);
  });
});

describe('buildPlayoffPicture: refuses data that doesn’t line up', () => {
  const teams = [team(1, 'Alpha', 7, 5, 1400, 1), team(2, 'Bravo', 6, 6, 1300, 2)];

  it('throws when ESPN’s records are a week behind', () => {
    const stale = [team(1, 'Alpha', 7, 4, 1400, 1), team(2, 'Bravo', 6, 5, 1300, 2)];
    expect(() => buildPlayoffPicture({ teams: stale, remainingMatchups: [matchup(13, 1, 2), matchup(14, 1, 2)] }, format(14, 1, RECORD_WITH_POINTS_FOR), 12)).toThrow(
      "ESPN's standings don't match Week 12 yet: Alpha shows 11 games played, not 12.",
    );
  });

  it('throws when the schedule has a team that isn’t in the standings', () => {
    expect(() => buildPlayoffPicture({ teams, remainingMatchups: [matchup(13, 1, 9), matchup(14, 1, 2)] }, format(14, 1, RECORD_WITH_POINTS_FOR), 12)).toThrow(
      "isn't in the standings",
    );
  });

  it('throws when the schedule is missing a week', () => {
    expect(() => buildPlayoffPicture({ teams, remainingMatchups: [matchup(13, 1, 2)] }, format(14, 1, RECORD_WITH_POINTS_FOR), 12)).toThrow(
      "doesn't give Alpha 2 games",
    );
  });
});

describe('buildPlayoffPicture: ESPN’s largest league', () => {
  it('works out 20 teams with 2 weeks left (about a million outcomes) in time', () => {
    const teams = Array.from({ length: 20 }, (_, i) => team(i + 1, `Team ${i + 1}`, 12 - Math.floor(i / 2), Math.floor(i / 2), 2000 - i * 10, i + 1));
    const standings: Standings = { teams, remainingMatchups: roundRobin(teams.map((entry) => entry.teamId), 13, 2) };
    const started = Date.now();
    const picture = buildPlayoffPicture(standings, format(14, 8, RECORD_WITH_POINTS_FOR), 12);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(picture.teams).toHaveLength(20);
    expect(statusesOf(picture)['Team 20']).toBe('eliminated');
  });
});

describe('describePlayoffStatus wording', () => {
  const picture: PlayoffPicture = { weeksLeft: 2, playoffTeamCount: 6, byeCount: 2, seeding: 'record', tiebreaker: 'pointsFor', seedOrderIsCertain: true, teams: [] };
  const bubbleTeam = (playoff: RaceStatus, bye?: RaceStatus): PrimerTeam => ({ ...team(7, 'Isha boii', 6, 6, 1300), seed: 7, playoffRace: playoff, byeRace: bye });
  const result = (winner: string, loser: string, week: number) => ({ winner, loser, week });

  it('names the results that are enough when the team wins out', () => {
    const help = { resultsNeededIfWinningOut: [result('JoJaJa', 'Indomie Gang', 13), result('Cokerface', 'The Champ', 14)], resultsAreEnough: true };
    expect(describePlayoffStatus(bubbleTeam({ kind: 'alive', canGetInWithoutTiebreaker: true, fewestWinsToGetInWithHelp: 2, help }), picture)).toBe(
      'in if they win out with Indomie Gang losing to JoJaJa (Week 13) and The Champ losing to Cokerface (Week 14)',
    );
  });

  it('says more help is needed when the must-have results aren’t enough on their own', () => {
    const help = { resultsNeededIfWinningOut: [result('JoJaJa', 'Indomie Gang', 13)], resultsAreEnough: false };
    expect(describePlayoffStatus(bubbleTeam({ kind: 'alive', canGetInWithoutTiebreaker: true, fewestWinsToGetInWithHelp: 2, help }), picture)).toBe(
      'needs to win out and more help, including Indomie Gang losing to JoJaJa (Week 13)',
    );
  });

  it('lists at most three teams', () => {
    const resultsNeededIfWinningOut = [13, 13, 14, 14, 14].map((week, i) => result(`Winner ${i + 1}`, `Loser ${i + 1}`, week));
    const help = { resultsNeededIfWinningOut, resultsAreEnough: true };
    expect(describePlayoffStatus(bubbleTeam({ kind: 'alive', canGetInWithoutTiebreaker: true, fewestWinsToGetInWithHelp: 2, help }), picture)).toBe(
      'in if they win out with Loser 1 losing to Winner 1 (Week 13), Loser 2 losing to Winner 2 (Week 13), Loser 3 losing to Winner 3 (Week 14) and 2 more teams losing',
    );
  });

  it('groups a team’s results, and says "losing out" when it needs to lose every game', () => {
    const help = {
      resultsNeededIfWinningOut: [result('Burrow', 'Ken Walker', 13), result('Hailee', 'Ken Walker', 14), result('Summer', 'DanielSan', 14)],
      resultsAreEnough: false,
    };
    expect(describePlayoffStatus(bubbleTeam({ kind: 'alive', canGetInWithoutTiebreaker: true, fewestWinsToGetInWithHelp: 2, help }), picture)).toBe(
      'needs to win out and more help, including Ken Walker losing out and DanielSan losing to Summer (Week 14)',
    );
  });

  it('gives the wins needed when no single result is a must', () => {
    const help = { resultsNeededIfWinningOut: [], resultsAreEnough: false };
    expect(describePlayoffStatus(bubbleTeam({ kind: 'alive', canGetInWithoutTiebreaker: true, fewestWinsToGetInWithHelp: 1, help }), picture)).toBe(
      'needs 1 more win and help, with no single result a must',
    );
    expect(describePlayoffStatus(bubbleTeam({ kind: 'alive', canGetInWithoutTiebreaker: true, fewestWinsToGetInWithHelp: 2, help }), picture)).toBe(
      'needs to win out and help, with no single result a must',
    );
  });

  it('leaves out a bye the team could only get on a tiebreaker', () => {
    const tiebreakerOnlyBye: RaceStatus = { kind: 'alive', canGetInWithoutTiebreaker: false };
    expect(describePlayoffStatus(bubbleTeam({ kind: 'alive', winsToClinch: 2, canGetInWithoutTiebreaker: true }, tiebreakerOnlyBye), picture)).toBe(
      'clinches a playoff spot by winning out',
    );
  });

  it('keeps a bye the team can still win outright', () => {
    const byeOnWins: RaceStatus = { kind: 'alive', canGetInWithoutTiebreaker: true };
    expect(describePlayoffStatus(bubbleTeam({ kind: 'clinched' }, byeOnWins), picture)).toBe('clinched a playoff spot; still alive for a bye');
  });
});

describe('buildPlayoffPicture: bye race', () => {
  it('marks a bye reachable only on the tiebreaker as not winnable on wins', () => {
    const records: [string, number, number][] = [['Alpha', 9, 2], ['Bravo', 8, 3], ['Charlie', 5, 6], ['Delta', 4, 7], ['Echo', 3, 8], ['Foxtrot', 2, 9]];
    const teams = records.map(([name, wins, losses], i) => team(i + 1, name, wins, losses, 1400 - i * 10, i + 1));
    const remainingMatchups = roundRobin(teams.map((entry) => entry.teamId), 12, 3);
    const picture = buildPlayoffPicture({ teams, remainingMatchups }, format(14, 6, RECORD_WITH_POINTS_FOR), 11);
    expect(picture.byeCount).toBe(2);
    const charlie = picture.teams.find((entry) => entry.name === 'Charlie')!;
    expect(charlie.byeRace).toEqual({ kind: 'alive', canGetInWithoutTiebreaker: false });
    expect(describePlayoffStatus(charlie, picture)).not.toContain('bye');
  });
});

describe('buildPlayoffPicture: no seeds from ESPN', () => {
  const finalWeek = (teams: StandingsTeam[], rules?: PlayoffRules) => buildPlayoffPicture({ teams, remainingMatchups: [] }, format(14, 2, rules), 14);

  it('ranks a points-seeded league by points for, not record', () => {
    const teams = [team(1, 'Alpha', 9, 5, 1300), team(2, 'Bravo', 8, 6, 1500), team(3, 'Charlie', 7, 7, 1400), team(4, 'Delta', 6, 8, 1100)];
    const picture = finalWeek(teams, { seeding: 'points' });
    expect(picture.teams.map((entry) => entry.name)).toEqual(['Bravo', 'Charlie', 'Alpha', 'Delta']);
    expect(statusesOf(picture)).toMatchObject({ Bravo: 'in the playoffs', Charlie: 'in the playoffs', Alpha: 'out' });
  });

  it('breaks record ties on points for when that is the league’s tiebreaker', () => {
    const teams = [team(1, 'Alpha', 9, 5, 1300), team(2, 'Bravo', 8, 6, 1200), team(3, 'Charlie', 8, 6, 1250), team(4, 'Delta', 6, 8, 1100)];
    const picture = finalWeek(teams, RECORD_WITH_POINTS_FOR);
    expect(statusesOf(picture)).toMatchObject({ Charlie: 'in the playoffs', Bravo: 'out' });
  });

  it('gives no final labels when a head-to-head tiebreak decides the last spot', () => {
    const teams = [team(1, 'Alpha', 9, 5, 1300), team(2, 'Bravo', 8, 6, 1200), team(3, 'Charlie', 8, 6, 1250), team(4, 'Delta', 6, 8, 1100)];
    const picture = finalWeek(teams, { seeding: 'record', tiebreaker: 'headToHead' });
    expect(picture.seedOrderIsCertain).toBe(false);
    expect(Object.values(statusesOf(picture)).every((status) => status === undefined)).toBe(true);
  });

  it('keeps final labels under a head-to-head tiebreaker when no tie sits on a line', () => {
    const teams = [team(1, 'Alpha', 10, 4, 1300), team(2, 'Bravo', 9, 5, 1200), team(3, 'Charlie', 7, 7, 1250), team(4, 'Delta', 7, 7, 1100)];
    const picture = finalWeek(teams, { seeding: 'record', tiebreaker: 'headToHead' });
    expect(picture.seedOrderIsCertain).toBe(true);
    expect(statusesOf(picture)).toMatchObject({ Bravo: 'in the playoffs', Charlie: 'out' });
  });

  it('gives no final labels without playoff rules', () => {
    const teams = [team(1, 'Alpha', 10, 4, 1300), team(2, 'Bravo', 9, 5, 1200), team(3, 'Charlie', 7, 7, 1250)];
    expect(Object.values(statusesOf(finalWeek(teams))).every((status) => status === undefined)).toBe(true);
  });

  it('trusts ESPN’s seeds for the final labels whatever the rules', () => {
    const teams = [team(1, 'Alpha', 9, 5, 1300, 2), team(2, 'Bravo', 9, 5, 1200, 1), team(3, 'Charlie', 9, 5, 1250, 3), team(4, 'Delta', 9, 5, 1400, 4)];
    const picture = buildPlayoffPicture({ teams, remainingMatchups: [] }, format(14, 3), 14);
    expect(picture.seedOrderIsCertain).toBe(true);
    expect(statusesOf(picture)).toEqual({ Bravo: 'first-round bye', Alpha: 'in the playoffs', Charlie: 'in the playoffs', Delta: 'out' });
  });
});
