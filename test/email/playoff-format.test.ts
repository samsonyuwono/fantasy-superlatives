import { describe, it, expect } from 'vitest';
import { formatPlayoffEmailBody, formatPlayoffSubject } from '../../src/email/playoff-format.js';
import { championship, roundOne } from '../playoff-week.fixture.js';

describe('formatPlayoffSubject', () => {
  it('names the round, or the championship in the final week', () => {
    expect(formatPlayoffSubject(roundOne, 'Main League')).toBe('🏈 Main League — Playoffs Round 1 Recap');
    expect(formatPlayoffSubject({ ...roundOne, round: 2 }, 'Main League')).toBe('🏈 Main League — Playoffs Semifinals Recap');
    expect(formatPlayoffSubject(championship, 'Main League')).toBe('🏈 Main League — Championship Recap');
  });
});

describe('formatPlayoffEmailBody', () => {
  it('lays out the results, difference-makers, quips, byes and preview', () => {
    const roast = { intro: 'Chaos in Round 1.', quipByGame: new Map([[1, 'Season over, lineup still unset.']]) };
    expect(formatPlayoffEmailBody(roundOne, roast, 2026)).toBe(
      [
        'Chaos in Round 1.',
        '',
        '━━━━━━━━━━━━━━━━━━━━━━',
        '🏆 ROUND 1 RESULTS',
        '━━━━━━━━━━━━━━━━━━━━━━',
        '🚨 UPSET: (6) Saquon Deez 121.0 def. (3) Hurts Donut 118.4, by 2.6',
        '   Projected: Saquon Deez 108.2 (+12.8) · Hurts Donut 115.9 (+2.5)',
        '   🦸 Hero: Puka Nacua (27.3) outscored the 2.6 margin on his own, 13.2 over projection',
        '   📉 Bust: Jalen Hurts scored 9.1, 13.3 under his 22.4 projection, more than the margin',
        '   🪑 Bench cost it: Hurts Donut started Zack Moss (4.2) over Rico Dowdle (17.0) at Flex; their best lineup would have won 127.6–121.0',
        '   💬 Season over, lineup still unset.',
        '',
        '✅ (4) Burrow Me a Win 132.7 def. (5) Jamarr the Merrier 101.3, by 31.4',
        '   Projected: Burrow Me a Win 119.0 (+13.7) · Jamarr the Merrier 117.5 (−16.2)',
        "   🚀 Biggest boom: Ja'Marr Chase scored 34.6, 18.1 over projection",
        '',
        '😴 Byes: (1) Purdy Little Liars, (2) Mahomes Alone',
        '',
        '━━━━━━━━━━━━━━━━━━━━━━',
        '🔮 SEMIFINALS PREVIEW',
        '━━━━━━━━━━━━━━━━━━━━━━',
        '(1) Purdy Little Liars 10-4 vs (6) Saquon Deez 7-7 · projected 124.5–112.0',
        '(2) Mahomes Alone 9-5 vs (4) Burrow Me a Win 8-6 · projected 118.3–121.7',
      ].join('\n'),
    );
  });

  it('crowns the champion in the final week, with no preview or empty intro', () => {
    const body = formatPlayoffEmailBody(championship, { intro: '', quipByGame: new Map() }, 2026);
    expect(body.startsWith('━━')).toBe(true);
    expect(body).toContain('🏆 CHAMPIONSHIP\n');
    expect(body).toContain('👑 2026 CHAMPION: Purdy Little Liars');
    expect(body).not.toContain('PREVIEW');
    expect(body).not.toContain('Projected');
  });

  it('shows a tie going to the higher seed, and a bench line without a swap', () => {
    const [upset] = roundOne.games;
    const tiedWeek = {
      ...roundOne,
      games: [{ ...upset!, advanced: { ...upset!.eliminated, score: 110 }, eliminated: { ...upset!.advanced, score: 110 }, margin: 0, tiedOnPoints: true, upset: false, hero: undefined, bust: undefined, costlyBench: { team: 'Saquon Deez', optimalScore: 115 } }],
      nextRound: [],
    };
    const body = formatPlayoffEmailBody(tiedWeek, { intro: '', quipByGame: new Map() }, 2026);
    expect(body).toContain('🤝 (3) Hurts Donut 110.0 tied (6) Saquon Deez 110.0; Hurts Donut goes through as the higher seed');
    expect(body).toContain("🪑 Bench cost it: Saquon Deez's best lineup would have won 115.0–110.0");
    expect(body).not.toContain('PREVIEW');
  });
});
