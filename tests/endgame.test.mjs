import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_COUNTS } from '../dist/engine.js';
import { beliefs } from '../dist/strategy.js';
import { finalPlay } from '../dist/endgame.js';

// Scenario hands are used to construct the public discards, then discarded.
// The final-turn solver receives only the explicitly marked private sightings.
function position(hand, otherHands, reserve, { known = {}, spies = [], scores = [], removed = [] } = {}) {
  const ranks = [null, ...otherHands];
  const counts = [...CARD_COUNTS];
  for (const rank of [...hand, ...otherHands.filter(Number.isInteger), reserve, ...removed]) counts[rank]--;
  assert.ok(counts.every(count => count >= 0));
  const players = ranks.map((rank, id) => ({
    id, alive: id === 0 || rank !== null, protected: false,
    score: scores[id] ?? 0, spy: spies.includes(id), discard: [],
  }));
  // Gather all other public cards. Keep discarded Spies with an eligible
  // surviving Spy or a player already eliminated from the round.
  const owner = players.find(p => p.spy || !p.alive) ?? players[0];
  counts.forEach((count, rank) => owner.discard.push(...Array(count).fill(rank)));
  return { actor: 0, phase: 'play', deckCount: 0, hand, legal: [0, 1], players, knownHands: known,
    targetScore: ({ 2: 6, 3: 5, 4: 4, 5: 3, 6: 3 })[players.length] };
}

function decide(view) { return finalPlay(view, beliefs(view), () => 0.4); }

test('a final Guard stops a match-winning Spy even when this concedes the round to a different rival', () => {
  const view = position([1, 6], [2, 9, null], 4, { known: { 1: 2, 2: 9 }, scores: [0, 3, 0, 0], spies: [1] });
  assert.deepEqual(decide(view), { index: 0, target: 1, guess: 2 });
});

test('a sole match win is better than sharing it with a surviving rival', () => {
  const view = position([1, 4], [4, 2, null], 7, { known: { 1: 4, 2: 2 }, scores: [3, 3, 0, 0] });
  assert.deepEqual(decide(view), { index: 0, target: 1, guess: 4 });
});

test('a Prince draws from the reserve left after assigning opponents their known cards', () => {
  const view = position([5, 2], [8, 7, null], 9, { known: { 1: 8, 2: 7 }, scores: [3, 0, 0, 0] });
  assert.deepEqual(decide(view), { index: 0, target: 0 });
});

test('hands made equal by a Baron constrain the final Guard even when no rank was privately revealed', () => {
  const view = position([1, 6], [2, 2, 9, null], 4, { scores: [0, 2, 0, 0, 0], spies: [1] });
  view.equalHands = [[1, 2]];
  assert.deepEqual(decide(view), { index: 0, target: 1, guess: 2 });
});

test('the duel reserve stays uncertain among all four unseen cards', () => {
  const view = position([5, 4], [6], 7, { known: { 1: 6 }, spies: [0], removed: [1, 1, 1] });
  // Trading our four has a one-in-four chance to beat six. Trading their six
  // leaves our four winning against three out of the four possible replacements.
  assert.deepEqual(decide(view), { index: 0, target: 1 });
});

test('a final Guard needs no declaration when every opponent is protected', () => {
  const view = position([1, 9], [7, null], 2, { known: { 1: 7 } });
  view.players[1].protected = true;
  assert.deepEqual(decide(view), { index: 0 });
});
