import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_COUNTS, CARDS, createGame, drawCard, playCard, resolveChancellor,
  nextRound, legalCardIndexes, validTargets, botAction, botView,
} from '../dist/engine.js';

const names = ['Alice', 'Basile', 'Chloé', 'Diane', 'Émile', 'Flore'];
const newGame = (n = 3) => createGame(names.slice(0, n).map(name => ({ name, bot: true })), { startingPlayer: 0 });
function scenario(hands = [[1, 4], [2], [3]], deck = [5, 6, 0]) {
  const state = newGame(hands.length);
  state.phase = 'play';
  state.current = 0;
  state.deck = [...deck];
  state.reserve = 8;
  state.publicRemoved = [];
  hands.forEach((hand, i) => {
    state.players[i].hand = [...hand];
    state.players[i].discard = [];
    state.players[i].alive = true;
    state.players[i].protected = false;
    state.players[i].spy = false;
    state.players[i].score = 0;
    state.players[i].knownHands = {};
  });
  return state;
}
function assertAtomicError(state, action) {
  const before = JSON.stringify(state);
  assert.throws(action);
  assert.equal(JSON.stringify(state), before, 'Rejected action changed state');
}
function assertConserved(state) {
  const cards = [...state.deck, ...state.publicRemoved, ...state.players.flatMap(p => [...p.hand, ...p.discard])];
  if (state.reserve !== null) cards.push(state.reserve);
  assert.equal(cards.length, 21, 'Every physical card must remain accounted for');
  for (let rank = 0; rank < 10; rank++) assert.equal(cards.filter(c => c === rank).length, CARD_COUNTS[rank], `Wrong count for rank ${rank}`);
  for (const [i, p] of state.players.entries()) {
    assert.equal(p.spy, p.discard.includes(0));
    assert.ok(p.tableCards.every(rank => rank === 0 || rank === 4));
    const lostSpy = state.history.some(({action}) => action.type === 'baron' && action.loser === i && action.revealed === 0);
    assert.equal(p.tableCards.filter(rank => rank === 0).length, p.discard.filter(rank => rank === 0).length - Number(lostSpy));
    assert.equal(p.tableCards.filter(rank => rank === 4).length, p.protected ? 1 : 0);
    assert.ok(Number.isInteger(p.score) && p.score >= 0);
    if (!p.alive) {
      assert.equal(p.hand.length, 0);
      assert.equal(p.protected, false);
    } else if (i === state.current && state.phase === 'play') assert.equal(p.hand.length, 2);
    else if (i === state.current && state.phase === 'chancellor') assert.ok(p.hand.length === 2 || p.hand.length === 3);
    else assert.equal(p.hand.length, 1);
  }
}

test('2019 deck has exactly 21 cards and correct ranks/counts', () => {
  assert.deepEqual(CARD_COUNTS, [2, 6, 2, 2, 2, 2, 2, 1, 1, 1]);
  assert.equal(CARDS.length, 10);
});
for (let n = 2; n <= 6; n++) {
  test(`setup for ${n} players includes proper reserve, removals and token target`, () => {
    const s = newGame(n);
    assert.equal(s.targetScore, ({ 2: 6, 3: 5, 4: 4, 5: 3, 6: 3 })[n]);
    assert.equal(s.publicRemoved.length, n === 2 ? 3 : 0);
    assert.equal(s.deck.length, 21 - 1 - n - (n === 2 ? 3 : 0));
    assert.equal(s.phase, 'draw');
    assert.equal(s.round, 1);
    assertConserved(s);
  });
}
test('setup rejects unsupported counts and invalid starting player', () => {
  assert.throws(() => createGame([{ name: 'solo' }]));
  assert.throws(() => createGame(Array(7).fill({ name: 'too many' })));
  assert.throws(() => createGame(Array(2).fill({ name: 'a' }), { startingPlayer: 2 }));
});
test('drawing expires own protection and invalidates old observations', () => {
  const s = newGame();
  s.players[0].protected = true;
  s.players[1].knownHands[0] = s.players[0].hand[0];
  const first = s.deck[0];
  drawCard(s);
  assert.equal(s.players[0].protected, false);
  assert.equal(s.players[1].knownHands[0], undefined);
  assert.equal(s.players[0].hand[1], first);
  assert.equal(s.phase, 'play');
  assertAtomicError(s, () => drawCard(s));
});
test('Guard correctly eliminates, discards victim and skips their turn', () => {
  const s = scenario([[1, 4], [2], [3]]);
  playCard(s, { index: 0, target: 1, guess: 2 });
  assert.equal(s.players[1].alive, false);
  assert.deepEqual(s.players[1].discard, [2]);
  assert.deepEqual(s.players[1].hand, []);
  assert.equal(s.current, 2);
});
test('Guard incorrect guess leaves victim alive', () => {
  const s = scenario();
  playCard(s, { index: 0, target: 1, guess: 9 });
  assert.equal(s.players[1].alive, true);
  assert.equal(s.lastEvent.correct, false);
});
test('Guard may guess Spy', () => {
  const s = scenario([[1, 4], [0], [3]]);
  playCard(s, { index: 0, target: 1, guess: 0 });
  assert.equal(s.players[1].alive, false);
});
for (const guess of [1, -1, 10, undefined, 2.5, '2']) {
  test(`Guard rejects illegal guess ${String(guess)} atomically`, () => {
    const s = scenario();
    assertAtomicError(s, () => playCard(s, { index: 0, target: 1, guess }));
  });
}
test('Priest reveal is private and updates observer knowledge', () => {
  const s = scenario([[2, 4], [9], [3]]);
  playCard(s, { index: 0, target: 1 });
  assert.deepEqual(s.privateInfo, { viewer: 0, kind: 'priest', target: 1, card: 9 });
  assert.equal(s.players[0].knownHands[1], 9);
  assert.equal(s.players[2].knownHands[1], undefined);
  assert.equal(JSON.stringify(s.lastEvent).includes('Princesse'), false);
});
test('Baron eliminates lower opponent', () => {
  const s = scenario([[3, 8], [2], [4]]);
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.players[1].alive, false);
  assert.equal(s.players[0].alive, true);
});
test('Baron can eliminate acting player', () => {
  const s = scenario([[3, 0], [8], [4]]);
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.players[0].alive, false);
  assert.deepEqual(s.players[0].discard, [3, 0]);
  assert.equal(s.current, 1);
});
test('Baron leaves the publicly revealed loser on the discard pile, including a Spy, and keeps earlier table effects', () => {
  for (const lost of [0,2,4]) {
    const s = scenario([[8],[3,5],[lost]]);
    s.current = 1;
    Object.assign(s.players[2], { spy:true, discard:[0], tableCards:[0] });
    playCard(s, {index:0, target:2});
    assert.equal(s.lastDiscardCard, lost);
    assert.equal(s.lastPlayedCard, 3);
    assert.deepEqual(s.players[2].discard, [0,lost]);
    assert.deepEqual(s.players[2].tableCards, [0]);
    assert.equal(s.players[2].alive, false);
  }
});

test('Baron ties eliminate nobody and share secret comparison', () => {
  const s = scenario([[3, 2], [2], [4]]);
  playCard(s, { index: 0, target: 1 });
  assert.ok(s.players.every(p => p.alive));
  assert.equal(s.players[0].knownHands[1], 2);
  assert.equal(s.players[1].knownHands[0], 2);
  assert.equal(s.players[2].knownHands[0], undefined);
});
test('Handmaid lasts until start of owner’s next turn', () => {
  const s = scenario([[4, 8], [0], [0]], [2, 1, 5, 6]);
  playCard(s, { index: 0 });
  assert.equal(s.players[0].protected, true);
  drawCard(s);
  playCard(s, { index: 0 });
  drawCard(s);
  playCard(s, { index: 0 });
  assert.equal(s.current, 0);
  assert.equal(s.players[0].protected, false);
  drawCard(s);
  assert.equal(s.players[0].protected, false);
});
for (const rank of [1, 2, 3, 7]) {
  test(`${CARDS[rank].name} has no effect when all opponents protected`, () => {
    const s = scenario([[rank, 4], [2], [3]]);
    s.players[1].protected = true;
    s.players[2].protected = true;
    assert.deepEqual(validTargets(s, rank), []);
    playCard(s, { index: 0 });
    assert.deepEqual(s.players.map(p => p.hand), [[4], [2], [3]]);
    assert.equal(s.lastEvent.type, 'noTarget');
  });
  test(`${CARDS[rank].name} cannot target self`, () => {
    const s = scenario([[rank, 4], [2], [3]]);
    assertAtomicError(s, () => playCard(s, { index: 0, target: 0, guess: 2 }));
  });
}
test('Protected and eliminated targets are rejected', () => {
  const s = scenario([[2, 4], [3], [5]]);
  s.players[1].protected = true;
  s.players[2].alive = false;
  s.players[2].hand = [];
  assert.deepEqual(validTargets(s, 2), []);
  assertAtomicError(s, () => playCard(s, { index: 0, target: 1 }));
  assertAtomicError(s, () => playCard(s, { index: 0, target: 2 }));
});
test('Prince can target self and draws replacement', () => {
  const s = scenario([[5, 1], [3], [4]], [6, 0]);
  playCard(s, { index: 0, target: 0 });
  assert.deepEqual(s.players[0].hand, [6]);
  assert.deepEqual(s.players[0].discard, [5, 1]);
});
test('Prince must target self when all opponents protected', () => {
  const s = scenario([[5, 9], [3], [4]]);
  s.players[1].protected = true;
  s.players[2].protected = true;
  assert.deepEqual(validTargets(s, 5), [0]);
  assertAtomicError(s, () => playCard(s, { index: 0, target: 1 }));
  playCard(s, { index: 0, target: 0 });
  assert.equal(s.players[0].alive, false);
});
test('Prince uses facedown reserve when draw pile empty', () => {
  const s = scenario([[5, 4], [3], [2]], []);
  s.reserve = 7;
  playCard(s, { index: 0, target: 1 });
  assert.deepEqual(s.players[1].hand, [7]);
  assert.equal(s.reserve, null);
  assert.equal(s.phase, 'roundEnd');
  assert.deepEqual(s.roundResult.winners, [1]);
});
test('Prince discarding Princess immediately eliminates without drawing', () => {
  const s = scenario([[5, 4], [9], [2]], [6, 3]);
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.players[1].alive, false);
  assert.deepEqual(s.players[1].hand, []);
  assert.deepEqual(s.deck, [6, 3]);
});
test('Prince discarding Princess does not consume reserve', () => {
  const s = scenario([[5, 4], [9], [2]], []);
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.reserve, 8);
  assert.equal(s.players[1].alive, false);
});
test('Prince discards cards without their play effect', () => {
  const s = scenario([[5, 4], [4], [2]], [6, 3]);
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.players[1].protected, false);
  assert.deepEqual(s.players[1].hand, [6]);
});
test('Prince discarding Spy qualifies target for later Spy bonus', () => {
  const s = scenario([[5, 4], [0], [2]], [6, 3]);
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.players[1].spy, true);
});
test('Chancellor lets player keep any card and order bottom returns', () => {
  const s = scenario([[6, 4], [2], [3]], [8, 1, 5, 0]);
  playCard(s, { index: 0 });
  assert.equal(s.phase, 'chancellor');
  assert.deepEqual(s.players[0].hand, [4, 8, 1]);
  assert.deepEqual(s.deck, [5, 0]);
  resolveChancellor(s, { keep: 1, order: [2, 0] });
  assert.deepEqual(s.players[0].hand, [8]);
  assert.deepEqual(s.deck, [5, 0, 1, 4]);
  assert.equal(s.phase, 'draw');
  assert.equal(s.current, 1);
});
test('Chancellor with one remaining card returns exactly one', () => {
  const s = scenario([[6, 4], [2], [3]], [9]);
  playCard(s, { index: 0 });
  assert.deepEqual(s.players[0].hand, [4, 9]);
  resolveChancellor(s, { keep: 1 });
  assert.deepEqual(s.deck, [4]);
  assert.equal(s.phase, 'draw');
});
test('Chancellor with empty deck has no effect, then ends round', () => {
  const s = scenario([[6, 4], [2], [3]], []);
  playCard(s, { index: 0 });
  assert.equal(s.phase, 'roundEnd');
  assert.deepEqual(s.players[0].hand, [4]);
});
test('Empty deck during Chancellor resolution does not prematurely end round', () => {
  const s = scenario([[6, 4], [2], [3]], [8, 1]);
  playCard(s, { index: 0 });
  assert.equal(s.deck.length, 0);
  assert.equal(s.phase, 'chancellor');
  assert.equal(s.roundResult, null);
  resolveChancellor(s, { keep: 1, order: [0, 2] });
  assert.equal(s.phase, 'draw');
  assert.deepEqual(s.deck, [4, 1]);
});
test('Chancellor return is not a discard, including Princess and Spy', () => {
  const s = scenario([[6, 0], [2], [3]], [9, 8]);
  playCard(s, { index: 0 });
  resolveChancellor(s, { keep: 2, order: [0, 1] });
  assert.equal(s.players[0].alive, true);
  assert.equal(s.players[0].spy, false);
  assert.deepEqual(s.players[0].discard, [6]);
});
test('Countess rule does not apply to temporary Chancellor hand', () => {
  const s = scenario([[6, 5], [2], [3]], [8, 7]);
  playCard(s, { index: 0 });
  resolveChancellor(s, { keep: 0 });
  assert.deepEqual(s.players[0].hand, [5]);
  assert.deepEqual(s.deck, [8, 7]);
});
test('Chancellor rejects duplicate, missing and invalid return indices atomically', () => {
  const s = scenario([[6, 4], [2], [3]], [9, 8]);
  playCard(s, { index: 0 });
  for (const action of [{ keep: -1 }, { keep: 3 }, { keep: 0, order: [1, 1] }, { keep: 0, order: [1] }, { keep: 0, order: [0, 2] }]) {
    assertAtomicError(s, () => resolveChancellor(s, action));
  }
});
test('King swaps hands privately and updates only valid learned knowledge', () => {
  const s = scenario([[7, 3], [9], [2]]);
  s.players[2].knownHands = { 0: 3, 1: 9 };
  playCard(s, { index: 0, target: 1 });
  assert.deepEqual(s.players.map(p => p.hand), [[9], [3], [2]]);
  assert.equal(s.players[0].knownHands[1], 3);
  assert.equal(s.players[1].knownHands[0], 9);
  assert.deepEqual(s.players[2].knownHands, {});
});
for (const other of [5, 7]) {
  for (const hand of [[8, other], [other, 8]]) {
    test(`Countess forced with ${other}, hand ${hand.join(',')}`, () => {
      const s = scenario([hand, [2], [3]]);
      assert.deepEqual(legalCardIndexes(s), [hand.indexOf(8)]);
      assertAtomicError(s, () => playCard(s, { index: hand.indexOf(other), target: 1 }));
      playCard(s, { index: hand.indexOf(8) });
      assert.deepEqual(s.players[0].hand, [other]);
      assert.equal(JSON.stringify(s.lastEvent).includes('forced'), false);
    });
  }
}
test('Countess not forced with Chancellor or Princess and can be played voluntarily', () => {
  for (const other of [6, 9, 1]) {
    const s = scenario([[8, other], [2], [3]]);
    assert.deepEqual(legalCardIndexes(s), [0, 1]);
    playCard(s, { index: 0 });
    assert.deepEqual(s.players[0].hand, [other]);
  }
});
test('Playing Princess eliminates actor and discards remaining card without effect', () => {
  const s = scenario([[9, 4], [2], [3]]);
  playCard(s, { index: 0 });
  assert.equal(s.players[0].alive, false);
  assert.equal(s.players[0].protected, false);
  assert.deepEqual(s.players[0].discard, [9, 4]);
});
test('Sole survivor wins immediately even with cards left', () => {
  const s = scenario([[1, 4], [2]], [3, 5]);
  playCard(s, { index: 0, target: 1, guess: 2 });
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.roundResult.reason, 'lastPlayer');
  assert.deepEqual(s.roundResult.winners, [0]);
  assert.equal(s.players[0].score, 1);
});
test('Final draw must be played and fully resolved before scoring', () => {
  const s = scenario([[1], [9], [4]], [5]);
  s.phase = 'draw';
  drawCard(s);
  assert.equal(s.phase, 'play');
  assert.equal(s.roundResult, null);
  playCard(s, { index: 0, target: 1, guess: 9 });
  assert.equal(s.players[1].alive, false);
  assert.deepEqual(s.roundResult.winners, [0]);
});
test('Highest tied hands each win; discarded sums never break ties', () => {
  const s = scenario([[0, 4], [4], [2]], []);
  s.players[0].discard = [1];
  s.players[1].discard = [9, 8, 7];
  playCard(s, { index: 0 });
  assert.deepEqual(s.roundResult.winners, [0, 1]);
  assert.equal(s.players[0].score, 2); // win plus unique Spy
  assert.equal(s.players[1].score, 1);
});
test('Single surviving Spy user gets a bonus without winning round', () => {
  const s = scenario([[0, 1], [8], [2]], []);
  playCard(s, { index: 0 });
  assert.deepEqual(s.roundResult.winners, [1]);
  assert.equal(s.roundResult.spyWinner, 0);
  assert.deepEqual(s.players.map(p => p.score), [1, 1, 0]);
});
test('Two Spies by one player still award only one bonus', () => {
  const s = scenario([[0, 1], [8], [2]], []);
  s.players[0].discard = [0];
  s.players[0].spy = true;
  s.players[0].tableCards = [0];
  playCard(s, { index: 0 });
  assert.equal(s.players[0].score, 1);
  assert.deepEqual(s.players[0].tableCards, [0, 0]);
});
test('Two surviving Spy users award no Spy bonus', () => {
  const s = scenario([[0, 1], [8], [2]], []);
  s.players[1].discard = [0];
  s.players[1].spy = true;
  playCard(s, { index: 0 });
  assert.equal(s.roundResult.spyWinner, null);
  assert.deepEqual(s.players.map(p => p.score), [0, 1, 0]);
});
test('Eliminated Spy user does not block surviving Spy user bonus', () => {
  const s = scenario([[1, 4], [2], [8]], []);
  s.players[0].discard = [0]; s.players[0].spy = true;
  s.players[1].discard = [0]; s.players[1].spy = true;
  playCard(s, { index: 0, target: 1, guess: 2 });
  assert.equal(s.roundResult.spyWinner, 0);
  assert.equal(s.players[1].score, 0);
});
test('An eliminated player never earns Spy bonus', () => {
  const s = scenario([[9, 0], [8], [2]], []);
  playCard(s, { index: 0 });
  assert.equal(s.players[0].spy, true);
  assert.equal(s.roundResult.spyWinner, null);
});
test('Spy token can win game simultaneously with another round winner', () => {
  const s = scenario([[0, 1], [8], [2]], []);
  s.players[0].score = 4; s.players[1].score = 4;
  playCard(s, { index: 0 });
  assert.equal(s.phase, 'gameEnd');
  assert.deepEqual(s.gameWinners, [0, 1]);
  assertAtomicError(s, () => nextRound(s));
});
test('Round score can cross target by gaining win plus Spy bonus', () => {
  const s = scenario([[0, 9], [8], [2]], []);
  s.players[0].score = 4;
  playCard(s, { index: 0 });
  assert.equal(s.players[0].score, 6);
  assert.equal(s.phase, 'gameEnd');
  assert.deepEqual(s.gameWinners, [0]);
});
test('Next round resets hands, discarded cards, eliminations, protection and Spy status', () => {
  const s = scenario([[1, 4], [2]], [0, 3]);
  s.players[0].spy = true; s.players[0].discard = [0];
  s.players[0].tableCards = [0, 4];
  s.players[0].protected = true;
  playCard(s, { index: 0, target: 1, guess: 2 });
  const scores = s.players.map(p => p.score);
  nextRound(s);
  assert.equal(s.round, 2);
  assert.equal(s.current, 0);
  assert.equal(s.publicRemoved.length, 3);
  assert.deepEqual(s.players.map(p => p.score), scores);
  for (const p of s.players) {
    assert.equal(p.alive, true); assert.equal(p.protected, false); assert.equal(p.spy, false);
    assert.deepEqual(p.discard, []); assert.deepEqual(p.knownHands, {});
    assert.deepEqual(p.tableCards, []);
  }
  assert.equal(s.privateInfo, null);
  assert.equal(s.pending, null);
  assertConserved(s);
});
test('Next starter is randomly drawn only among round winners, never Spy-only winner', () => {
  for (let repeat = 0; repeat < 30; repeat++) {
    const s = scenario([[0, 1], [4], [4]], []);
    playCard(s, { index: 0 });
    nextRound(s);
    assert.ok([1, 2].includes(s.current));
  }
});
test('Out-of-phase and malformed play attempts are atomic', () => {
  const s = newGame();
  assertAtomicError(s, () => playCard(s, { index: 0 }));
  assertAtomicError(s, () => nextRound(s));
  assertAtomicError(s, () => resolveChancellor(s, { keep: 0 }));
  drawCard(s);
  for (const index of [-1, 2, undefined, '0', 1.5]) assertAtomicError(s, () => playCard(s, { index }));
});
test('AI visibility contains no hidden deck, reserve or other hands', () => {
  const s = scenario([[1, 4], [9], [8]], [7, 6]);
  s.players[0].knownHands[1] = 9;
  const view = botView(s);
  assert.equal(view.reserve, undefined);
  assert.equal(view.deck, undefined);
  assert.equal(view.deckCount, 2);
  assert.ok(view.players.every(p => p.hand === undefined && p.knownHands === undefined));
  assert.deepEqual(view.hand, [1, 4]);
  assert.deepEqual(view.knownHands, { 1: 9 });
  const before = structuredClone(view);
  s.players[1].hand = [0]; s.players[2].hand = [5]; s.deck = [0, 3]; s.reserve = 1;
  assert.deepEqual(botView(s), before, 'Changing hidden information must not change the AI observation');
});
test('AI uses legitimately learned Priest information for Guard', () => {
  const s = scenario([[1, 4], [9], [8]]);
  s.players[0].knownHands[1] = 9;
  botAction(s);
  assert.equal(s.players[1].alive, false);
  assert.equal(s.lastEvent.guess, 9);
});
test('Two-player removed cards stay hidden from AI decisions', () => {
  const s = newGame(2);
  assert.equal(s.publicRemoved.length, 3);
  const before = botView(s);
  assert.deepEqual(before.removed, []);
  s.publicRemoved = [9, 8, 7];
  assert.deepEqual(botView(s), before, 'Changing hidden removals must not change the AI observation');
});
test('AI refuses to act for a human player', () => {
  const s = newGame();
  s.players[0].bot = false;
  assertAtomicError(s, () => botAction(s));
});
test('Last played card tracks actual chronological play through draws and forced discards', () => {
  const s = scenario([[5, 4], [9], [2]], [1, 0, 6]);
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.lastPlayedCard, 5, 'Victim’s forced Princess discard is not the played card');
  drawCard(s);
  assert.equal(s.lastPlayedCard, 5);
  playCard(s, { index: 0, target: 0 });
  assert.equal(s.lastPlayedCard, 2);
});
test('Last played card persists through Chancellor resolution and resets for new round', () => {
  const s = scenario([[6, 4], [2], [3]], [1]);
  playCard(s, { index: 0 });
  assert.equal(s.lastPlayedCard, 6);
  resolveChancellor(s, { keep: 0 });
  assert.equal(s.lastPlayedCard, 6);
  drawCard(s);
  playCard(s, { index: 0, target: 0 });
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.lastPlayedCard, 2);
  nextRound(s);
  assert.equal(s.lastPlayedCard, null);
});
for (const rank of [0, 4]) {
  test(`Playing ${CARDS[rank].name} preserves the visible discard pile`, () => {
    const s = scenario([[rank, 8], [2], [3]]);
    s.lastDiscardCard = 7;
    playCard(s, { index: 0 });
    assert.equal(s.lastPlayedCard, rank);
    assert.equal(s.lastDiscardCard, 7);
    assert.deepEqual(s.players[0].discard, [rank], 'Effect card still counts exactly once in rule state');
    assert.deepEqual(s.players[0].tableCards, [rank]);
    assert.equal(s.players[0][rank === 0 ? 'spy' : 'protected'], true);
  });
}
for (const rank of [4, 9]) {
  test(`Prince forced ${CARDS[rank].name} discard becomes the pile top`, () => {
    const s = scenario([[5, 2], [rank], [3]]);
    playCard(s, { index: 0, target: 1 });
    assert.equal(s.lastPlayedCard, 5);
    assert.equal(s.lastDiscardCard, rank);
    assert.deepEqual(s.players[1].discard, [rank]);
    assert.deepEqual(s.players[1].tableCards, [], 'A forced Handmaid discard is not placed or activated');
  });
}
for (const target of [0, 1]) {
  test(`Prince forced active Spy leaves Prince on pile after effect placement, target ${target}`, () => {
    const s = scenario(target === 0 ? [[5, 0], [2], [3]] : [[5, 2], [0], [3]]);
    playCard(s, { index: 0, target });
    assert.equal(s.lastPlayedCard, 5);
    assert.equal(s.lastDiscardCard, 5);
    assert.equal(s.players[target].spy, true);
    assert.equal(s.players[target].alive, true);
    assert.deepEqual(s.players[0].discard, target === 0 ? [5, 0] : [5]);
    if (target !== 0) assert.deepEqual(s.players[target].discard, [0]);
  });
}
test('Prince forced contested Spy is placed with its owner and reveals Prince on the pile', () => {
  const s = scenario([[5, 2], [0], [3]]);
  s.players[2].spy = true;
  s.players[2].discard = [0];
  s.players[2].tableCards = [0];
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.lastPlayedCard, 5);
  assert.equal(s.lastDiscardCard, 5);
  assert.deepEqual(s.players[0].discard, [5]);
  assert.deepEqual(s.players[1].discard, [0]);
  assert.deepEqual(s.players[1].tableCards, [0]);
  assert.deepEqual(s.players[2].tableCards, [0]);
});

test('each Handmaid returns to the pile at its owner’s turn, preserving adjacent Spies and the discard count', () => {
  const s = scenario([[4, 8], [4], [1]], [0, 2, 3, 5, 6]);
  Object.assign(s.players[0], {spy:true, tableCards:[0], discard:[0]});
  playCard(s, { index: 0 });
  drawCard(s);
  playCard(s, { index: 0 });
  assert.deepEqual(s.players.map(p => p.tableCards), [[0, 4], [4], []]);
  drawCard(s);
  playCard(s, { index: 0 }); // Both opponents are still protected from the Guard.
  assert.equal(s.current, 0);
  assert.equal(s.players[0].protected, false);
  assert.equal(s.players[1].protected, true);
  assert.deepEqual(s.players.map(p => p.tableCards), [[0], [4], []]);
  assert.equal(s.lastDiscardCard, 4);
  assert.equal(s.lastPlayedCard, 1);
  assert.deepEqual(s.players[0].discard, [0, 4]);
  drawCard(s);
  playCard(s, { index: 0 }); // Countess, then the second owner's protection expires.
  assert.equal(s.current, 1);
  assert.deepEqual(s.players.map(p => p.tableCards), [[0], [], []]);
  assert.equal(s.players[1].protected, false);
  assert.equal(s.lastDiscardCard, 4);
  assert.deepEqual(s.players[1].discard, [4]);
});
test('Handmaid stays until a Chancellor has finished resolving the preceding turn', () => {
  const s = scenario([[6, 1], [3], [2]], [0, 5, 7, 8]);
  Object.assign(s.players[1], {protected:true, tableCards:[4], discard:[4]});
  playCard(s, {index:0});
  assert.equal(s.phase, 'chancellor');
  assert.equal(s.players[1].protected, true);
  assert.deepEqual(s.players[1].tableCards, [4]);
  resolveChancellor(s, {keep:0});
  assert.equal(s.phase, 'draw');
  assert.equal(s.current, 1);
  assert.deepEqual(s.players[1].tableCards, []);
  assert.equal(s.lastDiscardCard, 4);
});
test('An eliminated Spy does not stop Prince forced Spy effect placement', () => {
  const s = scenario([[5, 2], [0], [3]]);
  s.players[2].spy = true;
  s.players[2].discard = [0, 3];
  s.players[2].hand = [];
  s.players[2].alive = false;
  playCard(s, { index: 0, target: 1 });
  assert.equal(s.lastDiscardCard, 5);
  assert.equal(s.players[1].spy, true);
});
test('Visible discard is initially empty and resets between rounds', () => {
  assert.equal(newGame().lastDiscardCard, null);
  const s = scenario([[1, 4], [2]], [0, 3]);
  playCard(s, { index: 0, target: 1, guess: 2 });
  assert.equal(s.lastDiscardCard, 1);
  nextRound(s);
  assert.equal(s.lastDiscardCard, null);
});
for (let n = 2; n <= 6; n++) {
  test(`100 complete AI games with ${n} players preserve all cards and terminate legally`, () => {
    for (let game = 0; game < 100; game++) {
      const s = newGame(n);
      let steps = 0;
      while (s.phase !== 'gameEnd') {
        assertConserved(s);
        botAction(s);
        assert.ok(++steps < 15000, `Game ${game} did not terminate`);
      }
      assertConserved(s);
      assert.ok(s.gameWinners.length >= 1);
      for (const i of s.gameWinners) assert.ok(s.players[i].score >= s.targetScore);
      for (const p of s.players) if (p.score >= s.targetScore) assert.ok(s.gameWinners.includes(p.id));
    }
  });
}
