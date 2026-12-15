import { playoffFormatFor, buildPlayoffPicture, type PlayoffPicture } from '../src/scoring/playoffs.js';

export const fourTeamRace: PlayoffPicture = buildPlayoffPicture(
  {
    teams: [
      { teamId: 1, name: 'Alpha', wins: 3, losses: 0, ties: 0, pointsFor: 600, seed: 1 },
      { teamId: 2, name: 'Bravo', wins: 2, losses: 1, ties: 0, pointsFor: 500, seed: 2 },
      { teamId: 3, name: 'Charlie', wins: 2, losses: 1, ties: 0, pointsFor: 520.4, seed: 3 },
      { teamId: 4, name: 'Delta', wins: 0, losses: 3, ties: 0, pointsFor: 250, seed: 4 },
    ],
    remainingMatchups: [
      { week: 4, homeTeamId: 1, awayTeamId: 2 },
      { week: 4, homeTeamId: 3, awayTeamId: 4 },
    ],
  },
  playoffFormatFor({ regularSeasonLength: 4, playoffTeamCount: 2 }, { seeding: 'record', tiebreaker: 'pointsFor' }),
  3,
);
