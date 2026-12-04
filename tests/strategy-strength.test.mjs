import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_COUNTS, botView, createGame } from '../dist/engine.js';
import { decide } from '../dist/strategy.js';

function duel(hand, theirs, deck, reserve, phase = 'play') {
  const state = createGame(['Alice', 'Benoît', 'Camille'].map(name => ({name})), {seed: 2, startingPlayer: 0});
  state.phase = phase;
  state.deck = deck;
  state.reserve = reserve;
  const [ours, rival, out] = state.players;
  ours.hand = hand;
  rival.hand = [theirs];
  out.hand = [];
  out.alive = false;
  ours.knownHands = {1:theirs};
  if (phase === 'chancellor') ours.discard = [6];
  const remaining = [...CARD_COUNTS];
  for (const card of [...hand, theirs, ...deck, reserve, ...ours.discard]) remaining[card]--;
  assert.ok(remaining.every(count => count >= 0));
  out.discard = remaining.flatMap((count,rank) => Array(count).fill(rank));
  return state;
}

test('even Easy remembers an exact Guard call learned at this table', () => {
  const state = duel([1,1],9,[4],5);
  for (const roll of [0,0.5,0.999]) {
    const action = decide(botView(state),'easy',() => roll);
    assert.equal(action.target,1);
    assert.equal(action.guess,9);
  }
});

test('Hard uses protection to force a Prince onto its owner’s Princess on the last reply', () => {
  const state = duel([4,7],9,[5],1);
  // Three-seat table, two survivors. We know the Princess from the Priest
  // and the top Prince from an earlier Chancellor return. After a King trade
  // that same Prince would eliminate us.
  state.players[0].memory.deck = {0:5};
  for (const roll of [0,0.5,0.999]) assert.deepEqual(decide(botView(state),'hard',() => roll),{index:0});
});

test('the last Chancellor can keep the Spy to deny the final opponent a second favor', () => {
  const state = duel([0,1],2,[],8,'chancellor');
  const view = botView(state);
  for (const roll of [0,0.5,0.999]) assert.deepEqual(decide(view,'hard',() => roll),{keep:0,order:[1]});
  assert.equal(decide(view,'normal',() => 0).keep,1);
});

test('the last reply forecast gives the same choice when unseen rival and reserve switch places', () => {
  const state = duel([4,7],9,[5],1);
  state.players[0].knownHands = {};
  const view = botView(state);
  [state.reserve,state.players[1].hand[0]] = [state.players[1].hand[0],state.reserve];
  assert.deepEqual(botView(state),view);
  assert.deepEqual(decide(botView(state),'hard',() => 0.321),decide(view,'hard',() => 0.321));
});
