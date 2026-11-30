import { describe, it, expect } from 'vitest';
import { accountsToUpdate, parseLeaguesJson, parseLeagueSecretsJson, resolveEspnConfig } from '../src/config.js';

const VALID_LEAGUE = {
  id: 'main',
  displayName: 'Main League',
  leagueId: 123456,
  seasonYear: 2026,
  seasonWeek1Tuesday: '2026-09-15',
  recipientEmails: ['owner@example.com'],
};

describe('parseLeaguesJson', () => {
  it('parses a valid single-league file', () => {
    const leagues = parseLeaguesJson(JSON.stringify({ leagues: [VALID_LEAGUE] }));
    expect(leagues).toEqual([VALID_LEAGUE]);
  });

  it('accepts an empty leagues array', () => {
    expect(parseLeaguesJson(JSON.stringify({ leagues: [] }))).toEqual([]);
  });

  it('throws naming the league id when a required field is missing', () => {
    const missingDisplayName = { ...VALID_LEAGUE, displayName: undefined };
    expect(() => parseLeaguesJson(JSON.stringify({ leagues: [missingDisplayName] }))).toThrowError(/League "main"/);
  });

  it('throws on duplicate ids', () => {
    expect(() => parseLeaguesJson(JSON.stringify({ leagues: [VALID_LEAGUE, VALID_LEAGUE] }))).toThrowError(
      /Duplicate league id/,
    );
  });

  it('throws on malformed JSON', () => {
    expect(() => parseLeaguesJson('{not json')).toThrowError(/not valid JSON/);
  });

  it('throws when the top-level "leagues" array is missing', () => {
    expect(() => parseLeaguesJson(JSON.stringify({}))).toThrowError(/"leagues" array/);
  });
});

describe('parseLeagueSecretsJson', () => {
  it('parses a valid secrets object', () => {
    const secrets = parseLeagueSecretsJson(JSON.stringify({ main: { espnS2: 'a', swid: 'b' } }));
    expect(secrets).toEqual({ main: { espnS2: 'a', swid: 'b' } });
  });

  it('throws a clear error on malformed JSON', () => {
    expect(() => parseLeagueSecretsJson('{not json')).toThrowError(/not valid JSON/);
  });

  it('throws when an entry is missing espnS2/swid', () => {
    expect(() => parseLeagueSecretsJson(JSON.stringify({ main: { espnS2: 'a' } }))).toThrowError(/"main"/);
  });
});

describe('resolveEspnConfig', () => {
  it('merges a present secret entry into the EspnConfig', () => {
    const espnConfig = resolveEspnConfig(VALID_LEAGUE, { main: { espnS2: 'a', swid: 'b' } });
    expect(espnConfig).toEqual({ leagueId: 123456, seasonYear: 2026, espnS2: 'a', swid: 'b' });
  });

  it('throws naming the league when auth is required but no secret entry exists', () => {
    expect(() => resolveEspnConfig(VALID_LEAGUE, {})).toThrowError(/League "main"/);
  });

  it('succeeds with no cookies when requiresAuth is false and no secret entry exists', () => {
    const publicLeague = { ...VALID_LEAGUE, requiresAuth: false };
    const espnConfig = resolveEspnConfig(publicLeague, {});
    expect(espnConfig).toEqual({ leagueId: 123456, seasonYear: 2026 });
  });
});

describe('accountsToUpdate', () => {
  const secrets = {
    main: { espnS2: 'mine-new', swid: '{ME}' },
    second: { espnS2: 'mine-old', swid: '{me}' },
    friend: { espnS2: 'theirs', swid: '{THEM}' },
  };

  it('groups entries by SWID, even when their espnS2 values differ', () => {
    expect(accountsToUpdate(['main'], secrets)).toEqual([['main', 'second']]);
  });

  it('keeps a different account in its own group', () => {
    expect(accountsToUpdate(['friend'], secrets)).toEqual([['friend']]);
  });

  it('lists each account once when several of its leagues fail', () => {
    expect(accountsToUpdate(['second', 'main', 'friend'], secrets)).toEqual([['main', 'second'], ['friend']]);
  });

  it('skips ids with no secret entry', () => {
    expect(accountsToUpdate(['new'], secrets)).toEqual([]);
  });
});

describe('parseLeaguesJson playoffs rules', () => {
  const withPlayoffs = (playoffs: unknown) => JSON.stringify({ leagues: [{ ...VALID_LEAGUE, playoffs }] });

  it('leaves playoffs undefined when the field is absent', () => {
    expect(parseLeaguesJson(JSON.stringify({ leagues: [VALID_LEAGUE] }))[0]!.playoffs).toBeUndefined();
  });

  it('parses seeding and tiebreaker', () => {
    expect(parseLeaguesJson(withPlayoffs({ seeding: 'record', tiebreaker: 'pointsFor' }))[0]!.playoffs).toEqual({ seeding: 'record', tiebreaker: 'pointsFor' });
  });

  it('allows the tiebreaker to be left out', () => {
    expect(parseLeaguesJson(withPlayoffs({ seeding: 'points' }))[0]!.playoffs).toEqual({ seeding: 'points' });
  });

  it('throws naming the league on an unknown seeding', () => {
    expect(() => parseLeaguesJson(withPlayoffs({ seeding: 'divisions' }))).toThrow('League "main": "playoffs.seeding" must be one of record, points');
  });

  it('throws naming the league on an unknown tiebreaker', () => {
    expect(() => parseLeaguesJson(withPlayoffs({ seeding: 'record', tiebreaker: 'coinFlip' }))).toThrow('"playoffs.tiebreaker" must be one of pointsFor, headToHead');
  });

  it('throws when playoffs is not an object', () => {
    expect(() => parseLeaguesJson(withPlayoffs('record'))).toThrow('"playoffs" must be an object');
  });
});
