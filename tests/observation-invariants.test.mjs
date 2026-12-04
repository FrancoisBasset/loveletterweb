import assert from 'node:assert/strict';
import test from 'node:test';
import { botAction, botView, CARD_COUNTS, createGame, drawCard, nextRound, playCard, resolveChancellor } from '../dist/engine.js';
import { learnedView, seeHand } from '../dist/observation.js';

function choices(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

test('every seat’s certainties, exclusions and tracked deck positions stay true through complete matches', () => {
  for (let size = 2; size <= 6; size++) {
    for (let deal = 1; deal <= 12; deal++) {
      const state = createGame(Array.from({ length: size }, (_, i) => ({
        name: 'Siège ' + (i + 1), bot: true, difficulty: ['easy', 'hard', 'normal'][i % 3],
      })), { seed: deal * 37, startingPlayer: deal % size });
      const rng = choices(991 + deal);
      let step = 0;
      while (state.phase !== 'gameEnd') {
        for (const observer of state.players.filter(p => p.alive)) {
          // Only a single-card hand participates in a tie after the draw is resolved.
          const waiting = state.players[state.current].hand.length > 1 && state.current !== observer.id;
          const info = waiting ? learnedView(observer) : learnedView(observer, state.players, CARD_COUNTS);
          const context = 'table ' + size + ', distribution ' + deal + ', tour ' + step + ', observateur ' + observer.id;
          for (const [seat, rank] of Object.entries(info.knownHands)) {
            if (state.players[seat].hand.length === 1) assert.equal(rank, state.players[seat].hand[0], context);
          }
          for (const [seat, ranks] of Object.entries(info.excluded)) {
            if (state.players[seat].hand.length === 1) assert.ok(!ranks.includes(state.players[seat].hand[0]), context);
          }
          for (const group of info.equalHands) {
            const ranks = group.map(seat => state.players[seat].hand).filter(hand => hand.length === 1).map(hand => hand[0]);
            assert.ok(new Set(ranks).size <= 1, context);
          }
          for (const [position, rank] of Object.entries(info.knownDeck)) assert.equal(rank, state.deck[Number(position)], context);
        }
        if (state.phase === 'roundEnd') nextRound(state);
        else botAction(state, rng);
        assert.ok(++step < 10000);
      }
    }
  }
});

function position(hands, deck) {
  const state = createGame(hands.map(() => ({ bot: true })), { seed: 1, startingPlayer: 0 });
  state.phase = 'play';
  hands.forEach((hand, i) => { state.players[i].hand = hand; });
  state.deck = deck;
  return state;
}

test('a later Guard miss and a private Priest reading follow two hands tied by the Baron', () => {
  const s = position([[3,5],[5],[1],[2]], [8,4,0,9,6]);
  playCard(s, { index: 0, target: 1 });
  drawCard(s); playCard(s, { index: 1 }); // A singleton Countess cannot be one of the tied cards.
  drawCard(s); playCard(s, { index: 0, target: 1, guess: 6 });
  drawCard(s);
  const witness = botView(s);
  assert.deepEqual(witness.equalHands, [[0,1]]);
  assert.ok(witness.excluded[0].includes(6));
  assert.ok(witness.excluded[1].includes(6));
  // One of the two Priests is already in this observer’s own hand.
  assert.ok(witness.excluded[0].includes(2));
  playCard(s, { index: 0, target: 0 });
  const reader = learnedView(s.players[3]);
  assert.equal(reader.knownHands[0], 5);
  assert.equal(reader.knownHands[1], 5);
  assert.equal(learnedView(s.players[2]).knownHands[1], undefined);
});

test('public Prince discard identifies a tied hand only while the link is still valid', () => {
  for (const keptOldCard of [true, false]) {
    const s = position([[3,2],[2],[5],[0]], [keptOldCard ? 8 : 4,1,6,9,7]);
    playCard(s, { index: 0, target: 1 });
    drawCard(s);
    if (keptOldCard) playCard(s, { index: 1 });
    else playCard(s, { index: 0, target: 2 }); // The two Priests could now be different ranks.
    drawCard(s); playCard(s, { index: 0, target: 0 });
    const info = learnedView(s.players[3]);
    assert.deepEqual(info.equalHands, []);
    assert.equal(info.knownHands[1], keptOldCard ? 2 : undefined);
    assert.equal(info.knownHands[0], undefined);
  }
});

test('a public King swap moves a tie and privately identifies its other member to the recipient', () => {
  const s = position([[3,2],[2],[7],[0]], [8,1,6,9,4]);
  playCard(s, { index: 0, target: 1 });
  drawCard(s); playCard(s, { index: 1 });
  drawCard(s); playCard(s, { index: 0, target: 0 });
  assert.deepEqual(learnedView(s.players[3]).equalHands, [[2,1]]);
  assert.equal(learnedView(s.players[2]).knownHands[1], 2);
  assert.equal(learnedView(s.players[3]).knownHands[1], undefined);
});

test('a Chancellor choice has only previously seen candidates; its private outcome stays private', () => {
  const s = position([[6,9],[1],[3],[5]], [0,4,8,2]);
  const witness = s.players[2];
  seeHand(witness, s.players[0], 9);
  witness.memory.deck = { 0: 0, 1: 4, 3: 2 };
  playCard(s, { index: 0 });
  const options = [0,4,9];
  const info = learnedView(witness);
  assert.equal(info.knownHands[0], undefined);
  assert.deepEqual(info.excluded[0], CARD_COUNTS.flatMap((_, r) => options.includes(r) ? [] : [r]));
  assert.deepEqual(info.knownDeck, { 1: 2 });
  const alternate = structuredClone(s);
  resolveChancellor(s, { keep: 0 });
  resolveChancellor(alternate, { keep: 1 });
  assert.deepEqual(learnedView(s.players[2]), learnedView(alternate.players[2]));
  assert.equal(learnedView(s.players[1]).excluded[0], undefined);
});

test('a known Princess remains a candidate after unseen Chancellor draws, with other ranks still possible', () => {
  const s = position([[6,9],[1],[3],[5]], [0,4,8,2]);
  seeHand(s.players[2], s.players[0], 9);
  playCard(s, { index: 0 });
  const info = learnedView(s.players[2]);
  assert.equal(info.knownHands[0], undefined);
  assert.ok(info.weights[0][9] > info.weights[0][4]);
  assert.ok(info.weights[0][4] > 0);
});
