import { describe, it, expect, vi } from 'vitest';
import { cookieFixesFor, playoffFormatAfterRegularSeason, playoffPictureFor, summarize, type RecapResult } from '../../src/jobs/recap.js';
import type { LeagueFetcher, Standings } from '../../src/espn/client.js';
import type { LeagueConfig } from '../../src/config.js';

describe('summarize', () => {
  it('reports no failures and exit code 0 when everything sent or skipped', () => {
    const results: RecapResult[] = [
      { leagueId: 'a', status: 'sent' },
      { leagueId: 'b', status: 'skipped' },
    ];
    expect(summarize(results)).toEqual({ failed: [], exitCode: 0 });
  });

  it('collects failed results and exit code 1 when any league fails', () => {
    const failure: RecapResult = { leagueId: 'b', status: 'failed', error: new Error('boom') };
    const results: RecapResult[] = [{ leagueId: 'a', status: 'sent' }, failure];
    expect(summarize(results)).toEqual({ failed: [failure], exitCode: 1 });
  });
});

describe('cookieFixesFor', () => {
  const secrets = {
    main: { espnS2: 'a', swid: '{ME}' },
    second: { espnS2: 'b', swid: '{ME}' },
  };
  const httpError = (status: number) =>
    Object.assign(new Error(`Request failed with status code ${status}`), { response: { status } });

  it('lists every entry on the account when ESPN rejects the cookies', () => {
    expect(cookieFixesFor('main', httpError(401), secrets)).toEqual({ accounts: [['main', 'second']], missing: [] });
    expect(cookieFixesFor('second', httpError(403), secrets)).toEqual({ accounts: [['main', 'second']], missing: [] });
  });

  it('gives no cookie fixes for other failures', () => {
    expect(cookieFixesFor('main', httpError(503), secrets)).toBeUndefined();
    expect(cookieFixesFor('main', new Error('No matchups returned for Week 5'), secrets)).toBeUndefined();
  });

  it('gives no cookie fixes for a league without a secret entry', () => {
    expect(cookieFixesFor('public', httpError(401), secrets)).toBeUndefined();
  });
});

describe('playoffPictureFor', () => {
  const league: LeagueConfig = {
    id: 'main',
    displayName: 'Main League',
    leagueId: 1,
    seasonYear: 2026,
    seasonWeek1Tuesday: '2026-09-15',
    recipientEmails: ['owner@example.com'],
    playoffs: { seeding: 'record', tiebreaker: 'pointsFor' },
  };
  const standings: Standings = {
    teams: [
      { teamId: 1, name: 'Alpha', wins: 8, losses: 4, ties: 0, pointsFor: 1400, seed: 1 },
      { teamId: 2, name: 'Bravo', wins: 4, losses: 8, ties: 0, pointsFor: 1200, seed: 2 },
    ],
    remainingMatchups: [
      { week: 13, homeTeamId: 1, awayTeamId: 2 },
      { week: 14, homeTeamId: 1, awayTeamId: 2 },
    ],
  };
  const fetcherWith = (playoffSettings: LeagueFetcher['playoffSettings']) => {
    const standingsCalls: number[] = [];
    const fetcher: LeagueFetcher = {
      week: async () => ({ matchups: [] }),
      weeksWithoutNames: async () => [],
      playoffSettings,
      standings: async (week) => {
        standingsCalls.push(week);
        return standings;
      },
    };
    return { fetcher, standingsCalls };
  };
  const fourteenWeeksOnePlayoffSpot = async () => ({ regularSeasonLength: 14, playoffTeamCount: 1 });

  it('skips weeks before the last three without fetching standings', async () => {
    const { fetcher, standingsCalls } = fetcherWith(fourteenWeeksOnePlayoffSpot);
    await expect(playoffPictureFor(fetcher, league, 11)).resolves.toBeUndefined();
    expect(standingsCalls).toEqual([]);
  });

  it('builds the picture in a primer week', async () => {
    const { fetcher, standingsCalls } = fetcherWith(fourteenWeeksOnePlayoffSpot);
    const picture = await playoffPictureFor(fetcher, league, 12);
    expect(standingsCalls).toEqual([12]);
    expect(picture?.teams.map((team) => team.name)).toEqual(['Alpha', 'Bravo']);
    expect(picture?.teams[0]!.playoffRace).toEqual({ kind: 'clinched' });
  });

  it('gives standings only without playoff rules', async () => {
    const { fetcher } = fetcherWith(fourteenWeeksOnePlayoffSpot);
    const picture = await playoffPictureFor(fetcher, { ...league, playoffs: undefined }, 12);
    expect(picture?.seeding).toBe('unknown');
    expect(picture?.teams[0]!.playoffRace).toBeUndefined();
  });

  it('skips the primer when ESPN sends no playoff settings', async () => {
    const { fetcher, standingsCalls } = fetcherWith(async () => undefined);
    await expect(playoffPictureFor(fetcher, league, 12)).resolves.toBeUndefined();
    expect(standingsCalls).toEqual([]);
  });

  it('throws when the settings request failed in a week that could have a primer, so the recap sends without it and alerts', async () => {
    const { fetcher } = fetcherWith(async () => {
      throw new Error('ESPN down');
    });
    await expect(playoffPictureFor(fetcher, league, 12)).rejects.toThrow('ESPN down');
  });

  it('ignores a failed settings request earlier in the season, when no primer was due', async () => {
    const { fetcher, standingsCalls } = fetcherWith(async () => {
      throw new Error('ESPN down');
    });
    await expect(playoffPictureFor(fetcher, league, 5)).resolves.toBeUndefined();
    expect(standingsCalls).toEqual([]);
  });

  it('only warns about missing settings in a week that could have a primer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { fetcher } = fetcherWith(async () => undefined);
      await playoffPictureFor(fetcher, league, 5);
      expect(warn).not.toHaveBeenCalled();
      await playoffPictureFor(fetcher, league, 12);
      expect(warn).toHaveBeenCalledWith("[Main League] ESPN sent no playoff settings, so there's no playoff primer.");
    } finally {
      warn.mockRestore();
    }
  });
});

describe('playoffFormatAfterRegularSeason', () => {
  const league: LeagueConfig = {
    id: 'main',
    displayName: 'Main League',
    leagueId: 1,
    seasonYear: 2026,
    seasonWeek1Tuesday: '2026-09-15',
    recipientEmails: ['owner@example.com'],
    playoffs: { seeding: 'record', tiebreaker: 'pointsFor' },
  };
  const fetcherWith = (playoffSettings: LeagueFetcher['playoffSettings']): LeagueFetcher => ({
    week: async () => ({ matchups: [] }),
    weeksWithoutNames: async () => [],
    playoffSettings,
    standings: async () => ({ teams: [], remainingMatchups: [] }),
  });

  it('treats Week 14 of a 14-week season as a regular-season week', async () => {
    expect(await playoffFormatAfterRegularSeason(fetcherWith(async () => ({ regularSeasonLength: 14, playoffTeamCount: 6 })), league, 14)).toBeUndefined();
  });

  it('gives the playoff format for Week 14 of a 13-week season', async () => {
    const format = await playoffFormatAfterRegularSeason(fetcherWith(async () => ({ regularSeasonLength: 13, playoffTeamCount: 4 })), league, 14);
    expect(format?.regularSeasonLength).toBe(13);
  });

  it('treats Weeks 1–14 as regular season when ESPN sends no playoff settings', async () => {
    expect(await playoffFormatAfterRegularSeason(fetcherWith(async () => undefined), league, 14)).toBeUndefined();
  });

  it('warns and treats Weeks 1–14 as regular season when the settings request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const failing = fetcherWith(async () => {
        throw new Error('ESPN down');
      });
      expect(await playoffFormatAfterRegularSeason(failing, league, 14)).toBeUndefined();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('treating Week 14 as a regular-season week'), 'ESPN down');
    } finally {
      warn.mockRestore();
    }
  });

  it('throws when the settings request fails for a week past 14', async () => {
    const failing = fetcherWith(async () => {
      throw new Error('ESPN down');
    });
    await expect(playoffFormatAfterRegularSeason(failing, league, 15)).rejects.toThrow('ESPN down');
  });

  it('gives the playoff format for a week after the regular season', async () => {
    const format = await playoffFormatAfterRegularSeason(fetcherWith(async () => ({ regularSeasonLength: 14, playoffTeamCount: 6 })), league, 15);
    expect(format).toEqual({ regularSeasonLength: 14, playoffTeamCount: 6, byeCount: 2, rules: league.playoffs });
  });

  it('treats Week 15 of a 15-week season as a regular-season week', async () => {
    expect(await playoffFormatAfterRegularSeason(fetcherWith(async () => ({ regularSeasonLength: 15, playoffTeamCount: 4 })), league, 15)).toBeUndefined();
  });

  it('throws when ESPN sent no playoff settings for a week past 14', async () => {
    await expect(playoffFormatAfterRegularSeason(fetcherWith(async () => undefined), league, 15)).rejects.toThrow(/no playoff settings/);
  });
});
