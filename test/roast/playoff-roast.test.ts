import { describe, it, expect, vi, type Mocked } from 'vitest';
import { generatePlayoffRoast, parsePlayoffRoast, playoffFactSheet } from '../../src/roast/playoff-roast.js';
import type { RoastDependencies } from '../../src/roast/roast.js';
import { PLAYOFF_ROAST_PROMPT, type Agents } from '../../src/roast/agents.js';
import { championship, roundOne } from '../playoff-week.fixture.js';

describe('playoffFactSheet', () => {
  const sheet = playoffFactSheet(roundOne, 2026);

  it('numbers each game with seeds, the result and who is out', () => {
    expect(sheet).toContain('Fantasy football playoffs, 2026 season: Round 1 (Week 15)');
    expect(sheet).toContain('Game 1: (6) Saquon Deez beat (3) Hurts Donut 121.0–118.4, by 2.6. Hurts Donut is eliminated. UPSET: the lower seed won.');
    expect(sheet).toContain('Game 2: (4) Burrow Me a Win beat (5) Jamarr the Merrier 132.7–101.3, by 31.4. Jamarr the Merrier is eliminated.');
    expect(sheet).not.toMatch(/Game 2:.*UPSET/);
  });

  it('gives projections and every difference-maker, without repeating a hero as the boom', () => {
    expect(sheet).toContain('- Projections: Saquon Deez was projected for 108.2 and scored 12.8 over; Hurts Donut was projected for 115.9 and scored 2.5 over.');
    expect(sheet).toContain('- Hero: Puka Nacua scored 27.3 for Saquon Deez, more than the 2.6 margin on his own (projected 14.1, 13.2 over).');
    expect(sheet).toContain('- Bust: Jalen Hurts scored 9.1 for Hurts Donut (projected 22.4, 13.3 under), a bigger shortfall than the margin.');
    expect(sheet).toContain('- The bench cost Hurts Donut the game: their best lineup would have scored 127.6, enough to win. Worst start/sit: started Zack Moss (4.2) over Rico Dowdle (17.0) at Flex.');
    expect(sheet.match(/Biggest boom/g)).toHaveLength(1);
    expect(sheet).toContain("- Biggest boom: Ja'Marr Chase scored 34.6 for Burrow Me a Win (projected 16.5, 18.1 over).");
  });

  it('lists the byes and the next round', () => {
    expect(sheet).toContain('On a bye this round: (1) Purdy Little Liars, (2) Mahomes Alone.');
    expect(sheet).toContain('Next round (Semifinals):');
    expect(sheet).toContain('- (1) Purdy Little Liars (10-4) vs (6) Saquon Deez (7-7), projected 124.5–112.0');
  });

  it('names the champion after the final, with no projection lines when ESPN had none', () => {
    const finalSheet = playoffFactSheet(championship, 2026);
    expect(finalSheet).toContain('Fantasy football playoffs, 2026 season: Championship (Week 17)');
    expect(finalSheet).toContain('Champion: (1) Purdy Little Liars won the 2026 league title.');
    expect(finalSheet).not.toContain('Projections');
    expect(finalSheet).not.toContain('Next round');
  });
});

describe('parsePlayoffRoast', () => {
  it('splits the intro from one quip per game', () => {
    const roast = parsePlayoffRoast('Chaos in Round 1.\nWhat a week.\n\nGame 1: Puka did it alone.\nGame 2: Jamarr is no longer merry.', 2);
    expect(roast.intro).toBe('Chaos in Round 1.\nWhat a week.');
    expect(roast.quipByGame).toEqual(new Map([[1, 'Puka did it alone.'], [2, 'Jamarr is no longer merry.']]));
  });

  it('keeps quips that come out of order, and leaves a missing quip out', () => {
    const roast = parsePlayoffRoast('Intro.\ngame 3: Third.\nGame 1: First.', 3);
    expect(roast.quipByGame).toEqual(new Map([[3, 'Third.'], [1, 'First.']]));
    expect(roast.quipByGame.has(2)).toBe(false);
  });

  it('drops quips for games that do not exist', () => {
    expect(parsePlayoffRoast('Intro.\nGame 4: Ghost game.', 2).quipByGame.size).toBe(0);
  });

  it('treats a reply with no quips as all intro', () => {
    expect(parsePlayoffRoast('Just one paragraph of roast.', 2)).toEqual({ intro: 'Just one paragraph of roast.', quipByGame: new Map() });
  });
});

describe('generatePlayoffRoast', () => {
  const dependenciesReplying = (reply: string) =>
    ({ agents: {} as Agents, legacy: vi.fn<RoastDependencies['legacy']>(async () => reply), log: vi.fn<RoastDependencies['log']>() }) as Mocked<RoastDependencies>;

  it('makes one call with the playoff prompt and sheet, ignoring the pipeline', async () => {
    const dependencies = dependenciesReplying('Intro.\nGame 1: Puka scored 27.3.\nGame 2: Down by 31.');
    const roast = await generatePlayoffRoast(roundOne, 2026, { apiKey: 'key', model: 'model', pipeline: 'on' }, dependencies);

    expect(dependencies.legacy).toHaveBeenCalledTimes(1);
    expect(dependencies.legacy).toHaveBeenCalledWith(playoffFactSheet(roundOne, 2026), PLAYOFF_ROAST_PROMPT);
    expect(dependencies.agents).toEqual({});
    expect(roast.quipByGame).toEqual(new Map([[1, 'Puka scored 27.3.'], [2, 'Down by 31.']]));
    expect(dependencies.log).toHaveBeenCalledWith(expect.stringContaining('ROAST_PIPELINE is ignored'));
  });

  it('asks again when the opening has a number not on the sheet, and keeps the corrected reply', async () => {
    const dependencies = dependenciesReplying('The 2024 season is over.\nGame 1: Upset.');
    dependencies.legacy.mockResolvedValueOnce('The 2024 season is over.\nGame 1: Upset.').mockResolvedValueOnce('The 2026 season rolls on.\nGame 1: Upset again.');
    const roast = await generatePlayoffRoast(roundOne, 2026, { apiKey: 'key', model: 'model', pipeline: 'off' }, dependencies);

    expect(dependencies.legacy).toHaveBeenCalledTimes(2);
    expect(dependencies.legacy.mock.calls[1]![0]).toContain("numbers that aren't on this fact sheet (2024)");
    expect(roast.intro).toBe('The 2026 season rolls on.');
    expect(roast.quipByGame.get(1)).toBe('Upset again.');
  });

  it('drops the opening when the second reply still has a number not on the sheet', async () => {
    const dependencies = dependenciesReplying('Scored 999 points.\nGame 1: Upset.');
    const roast = await generatePlayoffRoast(roundOne, 2026, { apiKey: 'key', model: 'model', pipeline: 'off' }, dependencies);

    expect(dependencies.legacy).toHaveBeenCalledTimes(2);
    expect(roast.intro).toBe('');
    expect(roast.quipByGame.get(1)).toBe('Upset.');
    expect(dependencies.log).toHaveBeenCalledWith(expect.stringContaining('dropped the opening'));
  });

  it('drops a quip with a number that is not on the fact sheet', async () => {
    const dependencies = dependenciesReplying('Intro.\nGame 1: Puka scored 45.\nGame 2: Fine.');
    const roast = await generatePlayoffRoast(roundOne, 2026, { apiKey: 'key', model: 'model', pipeline: 'off' }, dependencies);

    expect(roast.quipByGame).toEqual(new Map([[2, 'Fine.']]));
    expect(dependencies.log).toHaveBeenCalledWith(expect.stringContaining('dropped the Game 1 quip'));
    expect(dependencies.log).not.toHaveBeenCalledWith(expect.stringContaining('ROAST_PIPELINE'));
  });
});
