import type { PlayoffWeek, SeededTeam } from '../src/scoring/bracket.js';

const team = (seed: number, name: string, wins: number, losses: number): SeededTeam => ({
  teamId: seed,
  name,
  wins,
  losses,
  ties: 0,
  pointsFor: 1500 - seed * 20,
  seed,
});

export const purdy = team(1, 'Purdy Little Liars', 10, 4);
export const mahomes = team(2, 'Mahomes Alone', 9, 5);
export const saquon = team(6, 'Saquon Deez', 7, 7);
export const burrow = team(4, 'Burrow Me a Win', 8, 6);

export const roundOne: PlayoffWeek = {
  week: 15,
  round: 1,
  roundCount: 3,
  games: [
    {
      number: 1,
      advanced: { teamId: 6, name: 'Saquon Deez', seed: 6, score: 121, projected: 108.2 },
      eliminated: { teamId: 3, name: 'Hurts Donut', seed: 3, score: 118.4, projected: 115.9 },
      margin: 2.6,
      tiedOnPoints: false,
      upset: true,
      hero: { player: 'Puka Nacua', team: 'Saquon Deez', points: 27.3, projected: 14.1 },
      bust: { player: 'Jalen Hurts', team: 'Hurts Donut', points: 9.1, projected: 22.4 },
      costlyBench: {
        team: 'Hurts Donut',
        optimalScore: 127.6,
        swap: { team: 'Hurts Donut', teamId: 3, benched: 'Rico Dowdle', benchedPoints: 17, started: 'Zack Moss', startedPoints: 4.2, slot: 'RB/WR/TE', regret: 12.8 },
      },
      biggestBoom: { player: 'Puka Nacua', team: 'Saquon Deez', points: 27.3, projected: 14.1 },
    },
    {
      number: 2,
      advanced: { teamId: 4, name: 'Burrow Me a Win', seed: 4, score: 132.7, projected: 119 },
      eliminated: { teamId: 5, name: 'Jamarr the Merrier', seed: 5, score: 101.3, projected: 117.5 },
      margin: 31.4,
      tiedOnPoints: false,
      upset: false,
      biggestBoom: { player: "Ja'Marr Chase", team: 'Burrow Me a Win', points: 34.6, projected: 16.5 },
    },
  ],
  byes: [purdy, mahomes],
  nextRound: [
    { higherSeed: { ...purdy, projected: 124.5 }, lowerSeed: { ...saquon, projected: 112 } },
    { higherSeed: { ...mahomes, projected: 118.3 }, lowerSeed: { ...burrow, projected: 121.7 } },
  ],
};

export const championship: PlayoffWeek = {
  week: 17,
  round: 3,
  roundCount: 3,
  games: [
    {
      number: 1,
      advanced: { teamId: 1, name: 'Purdy Little Liars', seed: 1, score: 141.2 },
      eliminated: { teamId: 4, name: 'Burrow Me a Win', seed: 4, score: 133.9 },
      margin: 7.3,
      tiedOnPoints: false,
      upset: false,
    },
  ],
  byes: [],
  champion: purdy,
};
