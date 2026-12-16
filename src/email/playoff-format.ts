import { slotLabel } from '../scoring/awards.js';
import { overOrUnder, roundName, seededName, type PlayerPerformance, type PlayoffGame, type PlayoffWeek, type PreviewGame } from '../scoring/bracket.js';
import { recordText, signedPoints } from '../scoring/playoffs.js';
import type { PlayoffRoast } from '../roast/playoff-roast.js';
import { DIVIDER, oneDecimal } from './format.js';

/** The playoff email subject: the round, or the championship in the final week. */
export function formatPlayoffSubject(playoffWeek: PlayoffWeek, leagueName: string): string {
  const round = roundName(playoffWeek.round, playoffWeek.roundCount);
  return playoffWeek.champion ? `🏈 ${leagueName} — Championship Recap` : `🏈 ${leagueName} — Playoffs ${round} Recap`;
}

function overOrUnderProjection(performance: PlayerPerformance): string {
  return performance.projected === undefined ? '' : `, ${overOrUnder(performance.points, performance.projected)} projection`;
}

function resultHeadline(game: PlayoffGame): string {
  const { advanced, eliminated } = game;
  if (game.tiedOnPoints) {
    return `🤝 ${seededName(advanced)} ${oneDecimal(advanced.score)} tied ${seededName(eliminated)} ${oneDecimal(eliminated.score)}; ${advanced.name} goes through as the higher seed`;
  }
  const result = `${seededName(advanced)} ${oneDecimal(advanced.score)} def. ${seededName(eliminated)} ${oneDecimal(eliminated.score)}, by ${oneDecimal(game.margin)}`;
  return game.upset ? `🚨 UPSET: ${result}` : `✅ ${result}`;
}

function projectionLine({ advanced, eliminated }: PlayoffGame): string | undefined {
  const sides = [advanced, eliminated].filter((side) => side.projected !== undefined);
  if (sides.length === 0) return undefined;
  return `Projected: ${sides.map((side) => `${side.name} ${oneDecimal(side.projected!)} (${signedPoints(side.score - side.projected!)})`).join(' · ')}`;
}

function differenceMakerLines(game: PlayoffGame): string[] {
  const lines: string[] = [];
  const { hero, bust, costlyBench, biggestBoom } = game;
  if (hero) lines.push(`🦸 Hero: ${hero.player} (${oneDecimal(hero.points)}) outscored the ${oneDecimal(game.margin)} margin on his own${overOrUnderProjection(hero)}`);
  if (bust?.projected !== undefined) {
    lines.push(`📉 Bust: ${bust.player} scored ${oneDecimal(bust.points)}, ${oneDecimal(bust.projected - bust.points)} under his ${oneDecimal(bust.projected)} projection, more than the margin`);
  }
  if (costlyBench) {
    const bestLineup = `best lineup would have won ${oneDecimal(costlyBench.optimalScore)}–${oneDecimal(game.advanced.score)}`;
    const { swap } = costlyBench;
    lines.push(
      swap
        ? `🪑 Bench cost it: ${costlyBench.team} started ${swap.started} (${oneDecimal(swap.startedPoints)}) over ${swap.benched} (${oneDecimal(swap.benchedPoints)}) at ${slotLabel(swap.slot)}; their ${bestLineup}`
        : `🪑 Bench cost it: ${costlyBench.team}'s ${bestLineup}`,
    );
  }
  if (biggestBoom && biggestBoom.player !== hero?.player) lines.push(`🚀 Biggest boom: ${biggestBoom.player} scored ${oneDecimal(biggestBoom.points)}${overOrUnderProjection(biggestBoom)}`);
  return lines;
}

function gameBlock(game: PlayoffGame, quip: string | undefined): string[] {
  const details = [projectionLine(game), ...differenceMakerLines(game), quip && `💬 ${quip}`].filter((line): line is string => Boolean(line));
  return [resultHeadline(game), ...details.map((line) => `   ${line}`)];
}

function previewLine({ higherSeed, lowerSeed }: PreviewGame): string {
  const projection =
    higherSeed.projected !== undefined && lowerSeed.projected !== undefined
      ? ` · projected ${oneDecimal(higherSeed.projected)}–${oneDecimal(lowerSeed.projected)}`
      : '';
  return `${seededName(higherSeed)} ${recordText(higherSeed)} vs ${seededName(lowerSeed)} ${recordText(lowerSeed)}${projection}`;
}

/**
 * The playoff email: the roast, then each winners-bracket game with its projections, the players who
 * decided it and its quip, then the byes, and the next round's preview or the champion. Plain text
 * so it pastes straight into WhatsApp.
 */
export function formatPlayoffEmailBody(playoffWeek: PlayoffWeek, roast: PlayoffRoast, seasonYear: number): string {
  const lines: string[] = [];
  if (roast.intro) lines.push(roast.intro, '');

  const round = roundName(playoffWeek.round, playoffWeek.roundCount);
  lines.push(DIVIDER, playoffWeek.champion ? '🏆 CHAMPIONSHIP' : `🏆 ${round.toUpperCase()} RESULTS`, DIVIDER);
  playoffWeek.games.forEach((game, i) => {
    if (i > 0) lines.push('');
    lines.push(...gameBlock(game, roast.quipByGame.get(game.number)));
  });
  if (playoffWeek.byes.length > 0) lines.push('', `😴 Byes: ${playoffWeek.byes.map(seededName).join(', ')}`);

  if (playoffWeek.champion) {
    lines.push('', DIVIDER, `👑 ${seasonYear} CHAMPION: ${playoffWeek.champion.name}`, DIVIDER);
  } else if (playoffWeek.nextRound && playoffWeek.nextRound.length > 0) {
    const nextRound = roundName(playoffWeek.round + 1, playoffWeek.roundCount);
    lines.push('', DIVIDER, `🔮 ${nextRound.toUpperCase()} PREVIEW`, DIVIDER, ...playoffWeek.nextRound.map(previewLine));
  }

  return lines.join('\n');
}
