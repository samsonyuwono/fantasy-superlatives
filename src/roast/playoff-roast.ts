import { slotLabel } from '../scoring/awards.js';
import { overOrUnder, roundName, seededName, type PlayerPerformance, type PlayoffGame, type PlayoffSide, type PlayoffWeek, type PreviewGame } from '../scoring/bracket.js';
import { recordText } from '../scoring/playoffs.js';
import { PLAYOFF_ROAST_PROMPT } from './agents.js';
import { numbersNotInSheet } from './factcheck.js';
import { claudeDependencies, formatPoints, type RoastDependencies, type RoastOptions } from './roast.js';

function projectionFact(side: PlayoffSide): string | undefined {
  if (side.projected === undefined) return undefined;
  return `${side.name} was projected for ${formatPoints(side.projected)} and scored ${overOrUnder(side.score, side.projected)}`;
}

function againstProjection(performance: PlayerPerformance): string {
  if (performance.projected === undefined) return '';
  return ` (projected ${formatPoints(performance.projected)}, ${overOrUnder(performance.points, performance.projected)})`;
}

function gameFacts(game: PlayoffGame): string[] {
  const { advanced, eliminated } = game;
  const headline = game.tiedOnPoints
    ? `Game ${game.number}: ${seededName(advanced)} and ${seededName(eliminated)} tied at ${formatPoints(advanced.score)}; ${advanced.name} goes through as the higher seed and ${eliminated.name} is eliminated.`
    : `Game ${game.number}: ${seededName(advanced)} beat ${seededName(eliminated)} ${formatPoints(advanced.score)}–${formatPoints(eliminated.score)}, by ${formatPoints(game.margin)}. ${eliminated.name} is eliminated.${game.upset ? ' UPSET: the lower seed won.' : ''}`;
  const facts = [headline];
  const projections = [projectionFact(advanced), projectionFact(eliminated)].filter((fact): fact is string => fact !== undefined);
  if (projections.length > 0) facts.push(`- Projections: ${projections.join('; ')}.`);
  if (game.hero) facts.push(`- Hero: ${game.hero.player} scored ${formatPoints(game.hero.points)} for ${game.hero.team}, more than the ${formatPoints(game.margin)} margin on his own${againstProjection(game.hero)}.`);
  if (game.bust) facts.push(`- Bust: ${game.bust.player} scored ${formatPoints(game.bust.points)} for ${game.bust.team}${againstProjection(game.bust)}, a bigger shortfall than the margin.`);
  if (game.costlyBench) {
    const { swap } = game.costlyBench;
    const swapText = swap ? ` Worst start/sit: started ${swap.started} (${formatPoints(swap.startedPoints)}) over ${swap.benched} (${formatPoints(swap.benchedPoints)}) at ${slotLabel(swap.slot)}.` : '';
    facts.push(`- The bench cost ${game.costlyBench.team} the game: their best lineup would have scored ${formatPoints(game.costlyBench.optimalScore)}, enough to win.${swapText}`);
  }
  const boom = game.biggestBoom;
  if (boom && boom.player !== game.hero?.player) facts.push(`- Biggest boom: ${boom.player} scored ${formatPoints(boom.points)} for ${boom.team}${againstProjection(boom)}.`);
  return facts;
}

function previewFact({ higherSeed, lowerSeed }: PreviewGame): string {
  const projection =
    higherSeed.projected !== undefined && lowerSeed.projected !== undefined
      ? `, projected ${formatPoints(higherSeed.projected)}–${formatPoints(lowerSeed.projected)}`
      : '';
  return `- ${seededName(higherSeed)} (${recordText(higherSeed)}) vs ${seededName(lowerSeed)} (${recordText(lowerSeed)})${projection}`;
}

/**
 * The playoff fact sheet: each winners-bracket game, numbered so the roast can quip about each one,
 * with its projections and difference-makers, then the byes and the next round or the champion.
 */
export function playoffFactSheet(playoffWeek: PlayoffWeek, seasonYear: number): string {
  const round = roundName(playoffWeek.round, playoffWeek.roundCount);
  const lines = [`Fantasy football playoffs, ${seasonYear} season: ${round} (Week ${playoffWeek.week}). Seeds are in brackets. The game numbers are fixed.`, ''];
  for (const game of playoffWeek.games) lines.push(...gameFacts(game), '');
  if (playoffWeek.byes.length > 0) lines.push(`On a bye this round: ${playoffWeek.byes.map(seededName).join(', ')}.`, '');
  if (playoffWeek.champion) lines.push(`Champion: ${seededName(playoffWeek.champion)} won the ${seasonYear} league title.`);
  else if (playoffWeek.nextRound && playoffWeek.nextRound.length > 0) {
    lines.push(`Next round (${roundName(playoffWeek.round + 1, playoffWeek.roundCount)}):`, ...playoffWeek.nextRound.map(previewFact));
  }
  return lines.join('\n').trim();
}

export interface PlayoffRoast {
  intro: string;
  quipByGame: Map<number, string>;
}

const QUIP_LINE = /^\s*Game\s+(\d+)\s*:\s*(.+?)\s*$/i;

/**
 * Split Claude's playoff reply into the opening paragraph and one quip per game number. Lines that
 * aren't a "Game N:" quip make up the intro, so a reply with no quips is all intro. Quips for game
 * numbers that don't exist are dropped.
 */
export function parsePlayoffRoast(text: string, gameCount: number): PlayoffRoast {
  const quipByGame = new Map<number, string>();
  const introLines: string[] = [];
  for (const line of text.split('\n')) {
    const match = QUIP_LINE.exec(line);
    const gameNumber = Number(match?.[1]);
    if (match && gameNumber >= 1 && gameNumber <= gameCount) quipByGame.set(gameNumber, match[2]!);
    else if (!match) introLines.push(line);
  }
  return { intro: introLines.join('\n').trim(), quipByGame };
}

function retrySheet(sheet: string, unknownNumbers: string[]): string {
  return [sheet, '', `Your previous reply used numbers that aren't on this fact sheet (${unknownNumbers.join(', ')}). Write it again using only numbers from the sheet.`].join('\n');
}

/**
 * The playoff roast: one Claude call writes an opening paragraph and a quip for each game, from the
 * playoff fact sheet. `ROAST_PIPELINE` doesn't apply, since the pipeline checks for the weekly award
 * names. Every number above the free limit must be on the sheet: an opening paragraph that breaks this
 * gets one more call with the numbers named, and is dropped if it still does; a quip that breaks it is
 * dropped, and its game shows without one. Each drop is logged. Throws if a Claude call fails; the
 * caller decides what to do.
 */
export async function generatePlayoffRoast(
  playoffWeek: PlayoffWeek,
  seasonYear: number,
  options: RoastOptions,
  dependencies: RoastDependencies = claudeDependencies(options),
): Promise<PlayoffRoast> {
  const log = (message: string) => dependencies.log(options.league ? `[${options.league}] ${message}` : message);
  if (options.pipeline !== 'off') log(`roast: ROAST_PIPELINE is ignored in playoff weeks, so using the single-call roast.`);

  const sheet = playoffFactSheet(playoffWeek, seasonYear);
  const write = async (prompt: string) => parsePlayoffRoast(await dependencies.legacy(prompt, PLAYOFF_ROAST_PROMPT), playoffWeek.games.length);
  let roast = await write(sheet);
  const introNumbers = numbersNotInSheet(roast.intro, sheet);
  if (introNumbers.length > 0) {
    log(`roast: the opening has numbers not on the fact sheet (${introNumbers.join(', ')}), so asking again.`);
    roast = await write(retrySheet(sheet, introNumbers));
    const retryNumbers = numbersNotInSheet(roast.intro, sheet);
    if (retryNumbers.length > 0) {
      log(`roast: dropped the opening, which still has numbers not on the fact sheet (${retryNumbers.join(', ')}).`);
      roast.intro = '';
    }
  }
  for (const [gameNumber, quip] of roast.quipByGame) {
    const unknownNumbers = numbersNotInSheet(quip, sheet);
    if (unknownNumbers.length === 0) continue;
    log(`roast: dropped the Game ${gameNumber} quip, which has numbers not on the fact sheet (${unknownNumbers.join(', ')}).`);
    roast.quipByGame.delete(gameNumber);
  }
  return roast;
}
