import test from 'node:test';
import assert from 'node:assert/strict';
import { botView, createGame, drawCard, nextRound, playCard, projectState } from '../dist/engine.js';
import { decide } from '../dist/strategy.js';
import { blindGuardRisks } from '../dist/guard-habits.js';

const seats = [{ name: 'Ada', bot: true }, { name: 'Camille', bot: true }];

test('a public Guard miss carries over to another deal, independently of exact hand knowledge', () => {
  const state = createGame(seats, { seed: 234, startingPlayer: 0 });
  state.players[0].hand = [1];
  state.players[1].hand = [3];
  state.deck = [9, 2];
  drawCard(state);
  playCard(state, { index: 0, target: 1, guess: 8 });
  const firstView = botView(state);
  assert.equal(firstView.guardHabits[0][8], 1);
  firstView.guardHabits[0][8] = 100;
  assert.equal(botView(state).guardHabits[0][8], 1);
  drawCard(state);
  playCard(state, { index: 0, target: 0 }); // Baron loses against the Princess.
  const resumed = JSON.parse(JSON.stringify(state));
  nextRound(resumed);
  // The winner starts, so let the other seat observe the fresh deal.
  resumed.current = 1;
  const view = botView(resumed);
  assert.deepEqual(view.guardHabits, { 0: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0] });
  assert.deepEqual(view.knownHands, {});
  assert.deepEqual(view.excluded, {});
  const risks = blindGuardRisks(view.guardHabits[0]);
  assert.ok(risks[8] > risks[7]);
  assert.equal(risks[1], 0);
  assert.deepEqual(botView(createGame(seats)).guardHabits, {});
  assert.ok(!JSON.stringify(projectState(resumed, 1)).includes('missedGuardCalls'));
});

test('a successful Guard or an illegal call does not establish a blind-guess habit', () => {
  const state = createGame(seats, { seed: 234, startingPlayer: 0 });
  state.players[0].hand = [1];
  state.players[1].hand = [3];
  drawCard(state);
  assert.throws(() => playCard(state, { index: 0, target: 1, guess: 1 }));
  playCard(state, { index: 0, target: 1, guess: 3 });
  assert.equal(state.players[0].missedGuardCalls, undefined);
});

test('hard can play the Priest and keep an unguessable Guard against a habitual Priest caller', () => {
  const state = createGame(seats, { seed: 14, startingPlayer: 0 });
  drawCard(state);
  const view = botView(state);
  assert.deepEqual(view.hand, [1, 2]);
  const choose = guardHabits => decide({ ...view, guardHabits }, 'hard', () => 0.23);
  assert.equal(choose({}).index, 0);
  const calls = Array(10).fill(0);
  calls[2] = 8;
  assert.deepEqual(choose({ 1: calls }), { index: 1, target: 1 });
});
