// node scripts/benchmark.mjs --blocks 96 --tables 2,4,6 --seed 243128563
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { createGame, botView, drawCard, playCard, resolveChancellor, nextRound } from '../dist/engine.js';
import { decide } from '../dist/strategy.js';
import { legacyDecide } from '../tests/legacy-strategy.mjs';

const { values } = parseArgs({ options: {
  blocks: { type: 'string', default: '96' }, tables: { type: 'string', default: '2,4,6' },
  seed: { type: 'string', default: '243128563' }, difficulty: { type: 'string', default: 'hard' },
} });
const blocks = Number(values.blocks);
const rootSeed = Number(values.seed);
const tables = values.tables.split(',').map(Number);
if (!Number.isSafeInteger(blocks) || blocks < 1 || !Number.isSafeInteger(rootSeed) || rootSeed < 0 || rootSeed > 0xffffffff || tables.some(n => !Number.isInteger(n) || n < 2 || n > 6) || !['easy', 'normal', 'hard'].includes(values.difficulty)) {
  throw new Error('Choisir une graine uint32, un nombre de blocs positif, des tables de 2 à 6 et une difficulté easy, normal ou hard.');
}

function mix(seed, discriminator) {
  let x = (seed ^ Math.imul(discriminator + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ x >>> 16, 0x85ebca6b);
  x = Math.imul(x ^ x >>> 13, 0xc2b2ae35);
  return (x ^ x >>> 16) >>> 0;
}
function rngFor(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let x = seed;
    x = Math.imul(x ^ x >>> 15, x | 1);
    x ^= x + Math.imul(x ^ x >>> 7, x | 61);
    return ((x ^ x >>> 14) >>> 0) / 0x100000000;
  };
}

// The original strategy only remembered hands directly shown by Priest, Baron or King.
// Its engine forgot a target even on a plain draw. Filter the current observations
// with the original validity rules so the reference gets exactly its old memory.
function oldKnowledgeMask(n) {
  const tracked = Array.from({ length: n }, () => new Set());
  const forget = seat => tracked.forEach(seats => seats.delete(seat));
  return {
    reset() { tracked.forEach(seats => seats.clear()); },
    draw: forget,
    afterPlay(state, actor, rank, target) {
      if (rank === 2 && Number.isInteger(target)) tracked[actor].add(target);
      if (rank === 3 && Number.isInteger(target)) {
        tracked[actor].add(target);
        tracked[target].add(actor);
      }
      if (rank === 5 && Number.isInteger(target)) forget(target);
      if (rank === 6 && state.phase === 'chancellor') forget(actor);
      if (rank === 7 && Number.isInteger(target)) {
        forget(actor);
        forget(target);
        tracked[actor].add(target);
        tracked[target].add(actor);
      }
      state.players.forEach((p, i) => {
        if (!p.alive) { tracked[i].clear(); forget(i); }
      });
    },
    filter(view) {
      return {
        actor: view.actor, phase: view.phase, deckCount: view.deckCount, hand: view.hand,
        players: view.players, removed: view.removed, legal: view.legal,
        knownHands: Object.fromEntries(Object.entries(view.knownHands).filter(([seat]) => tracked[view.actor].has(Number(seat)))),
      };
    },
  };
}

function playGame(n, featured, startingPlayer, seed, times) {
  const players = Array.from({ length: n }, (_, i) => ({ name: `Joueur ${i + 1}`, bot: true }));
  const state = createGame(players, { seed, startingPlayer });
  // Separate from deals and from every other seat's choices. For each deal the
  // same physical seat starts with the same random stream across policy rotations.
  const rng = players.map((_, seat) => rngFor(mix(seed ^ 0xa0761d65, seat)));
  const knowledge = oldKnowledgeMask(n);
  for (let steps = 0; state.phase !== 'gameEnd'; steps++) {
    if (steps >= 15000) throw new Error(`Partie bloquée (graine ${seed}, siège ${featured}).`);
    const actor = state.current;
    if (state.phase === 'draw') {
      knowledge.draw(actor);
      drawCard(state);
    } else if (state.phase === 'roundEnd') {
      knowledge.reset();
      nextRound(state);
    } else {
      const featuredTurn = actor === featured;
      let view = botView(state);
      if (!featuredTurn) view = knowledge.filter(view);
      const start = performance.now();
      const choice = featuredTurn ? decide(view, values.difficulty, rng[actor]) : legacyDecide(view, rng[actor]);
      times[featuredTurn ? 'featured' : 'legacy'].push(performance.now() - start);
      if (state.phase === 'chancellor') {
        resolveChancellor(state, choice);
      } else if (state.phase === 'play') {
        const rank = view.hand[choice.index];
        playCard(state, choice);
        knowledge.afterPlay(state, actor, rank, choice.target);
      } else throw new Error(`Phase inconnue : ${state.phase}`);
    }
  }
  return state;
}

const round = (n, digits = 4) => Number(n.toFixed(digits));
function timing(samples) {
  const total = samples.reduce((a, b) => a + b, 0);
  samples.sort((a, b) => a - b);
  return { decisions: samples.length, meanMs: round(total / samples.length, 5), p95Ms: round(samples[Math.ceil(samples.length * 0.95) - 1], 5) };
}

// Resample whole deal blocks, not individual games from the same deal.
function bootstrapInterval(blockShares, rng) {
  const estimates = [];
  for (let k = 0; k < 2000; k++) {
    let total = 0;
    for (let i = 0; i < blockShares.length; i++) total += blockShares[Math.floor(rng() * blockShares.length)];
    estimates.push(total / blockShares.length);
  }
  estimates.sort((a, b) => a - b);
  return [round(estimates[49]), round(estimates[1949])];
}

function tournament(n) {
  const times = { featured: [], legacy: [] };
  const blockShares = [];
  const totals = { games: 0, rounds: 0, soloWins: 0, sharedWins: 0, legacyOnlyWins: 0, allTies: 0, featuredFavors: 0, legacyFavors: 0 };
  for (let block = 0; block < blocks; block++) {
    const seed = mix(mix(rootSeed, n), block);
    const startingPlayer = block % n;
    let blockShare = 0;
    for (let featured = 0; featured < n; featured++) {
      const state = playGame(n, featured, startingPlayer, seed, times);
      const winners = state.gameWinners;
      const won = winners.includes(featured);
      if (!winners.length) throw new Error('Partie terminée sans gagnant.');
      totals.games++;
      totals.rounds += state.round;
      if (winners.length > 1) totals.allTies++;
      if (won) {
        totals[winners.length === 1 ? 'soloWins' : 'sharedWins']++;
        blockShare += 1 / winners.length;
      } else totals.legacyOnlyWins++;
      totals.featuredFavors += state.players[featured].score;
      totals.legacyFavors += state.players.reduce((sum, p, i) => sum + (featured === i ? 0 : p.score), 0);
    }
    blockShares.push(blockShare / n);
  }
  const featuredWinShare = blockShares.reduce((a, b) => a + b, 0) / blocks;
  return {
    seats: n, blocks, ...totals, featuredWinShare: round(featuredWinShare),
    legacyWinSharePerSeat: round((1 - featuredWinShare) / (n - 1)),
    featuredWinShareCI95ByDeal: bootstrapInterval(blockShares, rngFor(mix(rootSeed ^ 0x92d68ca2, n))),
    favorsPerGame: { featured: round(totals.featuredFavors / totals.games), legacyPerSeat: round(totals.legacyFavors / (totals.games * (n - 1))) },
    decisionTime: { featured: timing(times.featured), legacy: timing(times.legacy) },
  };
}
for (const n of tables) {
  console.log(JSON.stringify({ difficulty: values.difficulty, rootSeed, node: process.version, ...tournament(n) }));
}
