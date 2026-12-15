import { describe, it, expect, vi } from 'vitest';
import { teamName, projectedPointsFrom, shouldSetCookies, lineupSlotsFromCounts, mapInBatches, withRetry, leagueFetcher, checkLeagueAccess, httpStatus, EspnAccessError, espnPlayoffSettings } from '../../src/espn/client.js';

const calls = vi.hoisted(() => ({
  boxscores: [] as number[],
  teams: [] as number[],
  leagueInfo: 'ok' as 'ok' | 401 | 503 | 'network' | 'unreadable' | 'empty',
}));
vi.mock('espn-fantasy-football-api/node', () => ({
  default: {
    Client: class {
      setCookies() {}
      async getLeagueInfo() {
        if (typeof calls.leagueInfo === 'number') {
          const status = calls.leagueInfo;
          throw Object.assign(new Error(`Request failed with status code ${status}`), { response: { status } });
        }
        if (calls.leagueInfo === 'network') {
          throw Object.assign(new Error('getaddrinfo ENOTFOUND lm-api-reads.fantasy.espn.com'), { isAxiosError: true });
        }
        if (calls.leagueInfo === 'unreadable') {
          throw new TypeError("Cannot read properties of undefined (reading 'currentMatchupPeriod')");
        }
        if (calls.leagueInfo === 'empty') return {};
        return { rosterSettings: { lineupPositionCount: { QB: 1 } }, scheduleSettings: { numberOfRegularSeasonMatchups: 14, numberOfPlayoffTeams: 6 } };
      }
      async getTeamsAtWeek({ scoringPeriodId }: { scoringPeriodId: number }) {
        calls.teams.push(scoringPeriodId);
        return [
          { id: 1, name: 'Alpha', wins: 7, losses: 4, ties: 1, regularSeasonPointsFor: 1300.5, playoffSeed: 2 },
          { id: 2, name: 'Bravo' },
        ];
      }
      async getBoxscoreForWeek({ scoringPeriodId }: { scoringPeriodId: number }) {
        calls.boxscores.push(scoringPeriodId);
        return [
          {
            homeTeamId: 1,
            awayTeamId: 2,
            homeScore: 10,
            awayScore: 20,
            homeProjectedScore: 112.5,
            awayProjectedScore: 0,
            homeRoster: [
              {
                fullName: 'Josh Allen',
                totalPoints: 10,
                projectedPointBreakdown: { passingYards: 10.5, passingTouchdowns: 8, usesPoints: true },
                rosteredPosition: 'QB',
                eligiblePositions: ['QB'],
              },
            ],
            awayRoster: [{ fullName: 'Backup', totalPoints: 0, rosteredPosition: 'Bench', eligiblePositions: ['QB'] }],
          },
        ];
      }
    },
  },
}));

describe('teamName', () => {
  it('collapses internal runs of whitespace to a single space', () => {
    expect(teamName({ name: 'Tea  Baggers' })).toBe('Tea Baggers');
  });

  it('trims leading/trailing whitespace', () => {
    expect(teamName({ name: '  Supreme Leader  ' })).toBe('Supreme Leader');
  });

  it('falls back to the abbreviation when the name is empty', () => {
    expect(teamName({ name: '   ', abbreviation: 'TB' })).toBe('TB');
  });

  it('falls back to Team <id> when nothing else is available', () => {
    expect(teamName({ id: 7 })).toBe('Team 7');
  });
});

describe('shouldSetCookies', () => {
  it('is true when both espnS2 and swid are present', () => {
    expect(shouldSetCookies({ leagueId: 1, seasonYear: 2026, espnS2: 'a', swid: 'b' })).toBe(true);
  });

  it('is false for a public league with no cookies', () => {
    expect(shouldSetCookies({ leagueId: 1, seasonYear: 2026 })).toBe(false);
  });

  it('is false when only one of the pair is present', () => {
    expect(shouldSetCookies({ leagueId: 1, seasonYear: 2026, espnS2: 'a' })).toBe(false);
  });
});

describe('lineupSlotsFromCounts', () => {
  it('expands slot counts into one entry per starting slot', () => {
    expect(lineupSlotsFromCounts({ QB: 1, RB: 2, 'RB/WR/TE': 2, 'D/ST': 1 })).toEqual([
      'QB',
      'RB',
      'RB',
      'RB/WR/TE',
      'RB/WR/TE',
      'D/ST',
    ]);
  });

  it('drops bench, IR, and unused (zero-count) slots', () => {
    expect(lineupSlotsFromCounts({ QB: 1, K: 0, Bench: 7, IR: 1 })).toEqual(['QB']);
  });

  it('returns undefined when there are no settings to read', () => {
    expect(lineupSlotsFromCounts(undefined)).toBeUndefined();
    expect(lineupSlotsFromCounts({ Bench: 7 })).toBeUndefined();
  });
});

describe('withRetry', () => {
  it('tries once more after a failure', async () => {
    let attempts = 0;
    const result = await withRetry(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('ESPN hiccup');
      return 'ok';
    }, 0);
    expect(result).toBe('ok');
    expect(attempts).toBe(2);
  });

  it('gives up after the second failure', async () => {
    let attempts = 0;
    const failing = () => {
      attempts += 1;
      return Promise.reject(new Error(`fail ${attempts}`));
    };
    await expect(withRetry(failing, 0)).rejects.toThrow('fail 2');
    expect(attempts).toBe(2);
  });
});

describe('mapInBatches', () => {
  it('keeps the input order and never runs more than the batch size at once', async () => {
    let running = 0;
    let maxRunning = 0;
    const result = await mapInBatches([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      return item * 10;
    });
    expect(result).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(maxRunning).toBe(3);
  });
});

describe('leagueFetcher', () => {
  it('fetches team names for this week but not for earlier weeks', async () => {
    calls.boxscores.length = 0;
    calls.teams.length = 0;
    const fetcher = leagueFetcher({ leagueId: 1, seasonYear: 2026 });

    const current = await fetcher.week(4);
    const earlier = await fetcher.weeksWithoutNames([1, 2, 3]);

    expect(calls.boxscores.sort()).toEqual([1, 2, 3, 4]);
    expect(calls.teams).toEqual([4]);
    expect(current.matchups[0]!.home.name).toBe('Alpha');
    expect(earlier.map((earlierWeek) => earlierWeek.week)).toEqual([1, 2, 3]);
    expect(earlier[0]!.matchups[0]!.home.name).toBe('Team 1');
    expect(earlier[0]!.matchups[0]!.home.lineupSlots).toEqual(['QB']);
  });

  it('carries each player\'s projection and the team projected score, treating a 0 team projection as none', async () => {
    const { matchups } = await leagueFetcher({ leagueId: 1, seasonYear: 2026 }).week(4);

    expect(matchups[0]!.home.projectedScore).toBe(112.5);
    expect(matchups[0]!.home.players[0]!.projectedPoints).toBe(18.5);
    expect(matchups[0]!.away.projectedScore).toBeUndefined();
    expect(matchups[0]!.away.players[0]!.projectedPoints).toBeUndefined();
  });
});

describe('projectedPointsFrom', () => {
  it('adds up the numeric stats in the breakdown', () => {
    expect(projectedPointsFrom({ rushingYards: 6.2, receivingYards: 4, usesPoints: true })).toBeCloseTo(10.2);
  });

  it('is undefined when ESPN sent no projection', () => {
    expect(projectedPointsFrom(undefined)).toBeUndefined();
    expect(projectedPointsFrom({ usesPoints: true })).toBeUndefined();
  });

  it('keeps a projection of zero', () => {
    expect(projectedPointsFrom({ rushingYards: 0 })).toBe(0);
  });
});

describe('leagueFetcher playoffs', () => {
  it('reads the playoff format from the shared league settings request', async () => {
    calls.leagueInfo = 'ok';
    await expect(leagueFetcher({ leagueId: 1, seasonYear: 2026 }).playoffSettings()).resolves.toEqual({ regularSeasonLength: 14, playoffTeamCount: 6 });
  });

  it('rejects the playoff format when the settings request failed', async () => {
    calls.leagueInfo = 503;
    try {
      await expect(leagueFetcher({ leagueId: 1, seasonYear: 2026 }).playoffSettings()).rejects.toThrow('503');
    } finally {
      calls.leagueInfo = 'ok';
    }
  });

  it('returns records and seeds after this week, and the matchups still to play', async () => {
    calls.boxscores.length = 0;
    calls.teams.length = 0;
    const standings = await leagueFetcher({ leagueId: 1, seasonYear: 2026 }).standings(12, 14);

    expect(calls.teams).toEqual([12]);
    expect(calls.boxscores.sort()).toEqual([13, 14]);
    expect(standings.teams).toEqual([
      { teamId: 1, name: 'Alpha', wins: 7, losses: 4, ties: 1, pointsFor: 1300.5, seed: 2 },
      { teamId: 2, name: 'Bravo', wins: 0, losses: 0, ties: 0, pointsFor: 0, seed: undefined },
    ]);
    expect(standings.remainingMatchups).toEqual([
      { week: 13, homeTeamId: 1, awayTeamId: 2 },
      { week: 14, homeTeamId: 1, awayTeamId: 2 },
    ]);
  });

  it('fetches no schedule in the final week', async () => {
    calls.boxscores.length = 0;
    const standings = await leagueFetcher({ leagueId: 1, seasonYear: 2026 }).standings(14, 14);
    expect(calls.boxscores).toEqual([]);
    expect(standings.remainingMatchups).toEqual([]);
  });
});

describe('espnPlayoffSettings', () => {
  it('reads the regular-season length and playoff team count', () => {
    expect(espnPlayoffSettings({ numberOfRegularSeasonMatchups: 15, numberOfPlayoffTeams: 4 })).toEqual({ regularSeasonLength: 15, playoffTeamCount: 4 });
  });

  it('is undefined when either setting is missing', () => {
    expect(espnPlayoffSettings(undefined)).toBeUndefined();
    expect(espnPlayoffSettings({ numberOfRegularSeasonMatchups: 14 })).toBeUndefined();
    expect(espnPlayoffSettings({ numberOfPlayoffTeams: 6 })).toBeUndefined();
  });
});

describe('httpStatus', () => {
  it('reads the status from an axios-style error', () => {
    expect(httpStatus(Object.assign(new Error('x'), { response: { status: 401 } }))).toBe(401);
  });

  it('returns undefined when there is no response status', () => {
    expect(httpStatus(new Error('network down'))).toBeUndefined();
    expect(httpStatus({ response: { status: '401' } })).toBeUndefined();
    expect(httpStatus(null)).toBeUndefined();
  });
});

describe('checkLeagueAccess', () => {
  const config = { leagueId: 123, seasonYear: 2026, espnS2: 's2', swid: '{swid}' };
  const failure = async () => {
    try {
      await checkLeagueAccess(config);
    } catch (error) {
      return error;
    } finally {
      calls.leagueInfo = 'ok';
    }
    throw new Error('expected checkLeagueAccess to reject');
  };

  it('resolves when ESPN returns the league settings', async () => {
    calls.leagueInfo = 'ok';
    await expect(checkLeagueAccess(config)).resolves.toBeUndefined();
  });

  it('marks a 401 as an auth failure, with a cookie hint', async () => {
    calls.leagueInfo = 401;
    const error = await failure();
    expect(error).toBeInstanceOf(EspnAccessError);
    expect(error).toMatchObject({ failure: 'rejected', status: 401, isAuthFailure: true });
    expect(String(error)).toMatch(/league 123.*401.*cookies may have expired/);
  });

  it('does not blame the cookies for a server error', async () => {
    calls.leagueInfo = 503;
    const error = await failure();
    expect(error).toMatchObject({ failure: 'rejected', status: 503, isAuthFailure: false });
    expect(String(error)).not.toContain('cookies');
  });

  it('says ESPN could not be reached for a network error, not that it rejected the request', async () => {
    calls.leagueInfo = 'network';
    const error = await failure();
    expect(error).toMatchObject({ failure: 'unreachable', status: undefined });
    expect(String(error)).toMatch(/Could not reach ESPN for league 123 \(season 2026\): getaddrinfo ENOTFOUND/);
  });

  it('says the response could not be read when the library throws while parsing it', async () => {
    calls.leagueInfo = 'unreadable';
    const error = await failure();
    expect(error).toMatchObject({ failure: 'unreadable', status: undefined });
    expect(String(error)).toMatch(/ESPN sent a response for league 123 .* that could not be read: Cannot read properties/);
    expect(String(error)).not.toContain('rejected');
  });

  it('rejects without a status when ESPN returns no settings', async () => {
    calls.leagueInfo = 'empty';
    const error = await failure();
    expect(error).toMatchObject({ failure: 'unreadable', status: undefined, isAuthFailure: false });
    expect(String(error)).toMatch(/no settings for league 123/);
  });
});
