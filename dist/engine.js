/* Love Letter 2019 — deterministic state transitions, no UI dependencies. */
import { decide } from './strategy.js';
import {
  newNotebook, forgetSeat, seeHand, guardMiss, compared, observeDraw, observePlayed,
  replaceFromDeck, chancellorDraw, chancellorReturn, swapBeliefs, learnedView,
} from './observation.js';
export { projectState } from './observation.js';

export const CARD_COUNTS = Object.freeze([2, 6, 2, 2, 2, 2, 2, 1, 1, 1]);
export const CARDS = Object.freeze([
  { rank: 0, name: 'Espionne', count: 2, description: 'Un jeton bonus si vous êtes le seul joueur encore en lice à avoir joué ou défaussé une Espionne.' },
  { rank: 1, name: 'Garde', count: 6, description: 'Devinez la carte d’un autre joueur, sauf le Garde. Une bonne réponse l’élimine.' },
  { rank: 2, name: 'Prêtre', count: 2, description: 'Regardez secrètement la carte d’un autre joueur.' },
  { rank: 3, name: 'Baron', count: 2, description: 'Comparez secrètement vos cartes. La plus faible est éliminée ; une égalité ne fait rien.' },
  { rank: 4, name: 'Servante', count: 2, description: 'Elle vous protège des autres joueurs. Au début de votre prochain tour, elle rejoint la défausse.' },
  { rank: 5, name: 'Prince', count: 2, description: 'Un joueur, vous compris, défausse sa carte puis en pioche une autre.' },
  { rank: 6, name: 'Chancelier', count: 2, description: 'Piochez deux cartes, gardez-en une et remettez les autres sous la pioche dans l’ordre de votre choix.' },
  { rank: 7, name: 'Roi', count: 1, description: 'Échangez votre carte avec celle d’un autre joueur.' },
  { rank: 8, name: 'Comtesse', count: 1, description: 'Vous devez jouer la Comtesse si votre autre carte est le Roi ou un Prince.' },
  { rank: 9, name: 'Princesse', count: 1, description: 'Si vous jouez ou défaussez la Princesse, vous êtes immédiatement éliminé de la manche.' },
].map(Object.freeze));

const TARGET_SCORES = { 2: 6, 3: 5, 4: 4, 5: 3, 6: 3 };
const TARGETED = new Set([1, 2, 3, 5, 7]);
function fail(message) { throw new Error(message); }
function randomInt(max) {
  if (globalThis.crypto?.getRandomValues) {
    const limit = Math.floor(0x100000000 / max) * max;
    const buf = new Uint32Array(1);
    do { globalThis.crypto.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % max;
  }
  return Math.floor(Math.random() * max);
}
// Benchmarks get independent random streams per round for deals and tie breaks.
// No seed comes from an online client. Production shuffles use the platform CSPRNG.
function randomFor(seed, round, stream) {
  if (!Number.isInteger(seed)) return randomInt;
  let value = (seed ^ Math.imul(round + 1, 0x85ebca6b) ^ Math.imul(stream, 0xc2b2ae35)) >>> 0;
  return max => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = Math.imul(value ^ value >>> 15, 1 | value);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return Math.floor(((t ^ t >>> 14) >>> 0) / 0x100000000 * max);
  };
}
function shuffledDeck(integer = randomInt) {
  const deck = CARD_COUNTS.flatMap((count, rank) => Array(count).fill(rank));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = integer(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
function assertPhase(state, phase) {
  if (state.phase !== phase) fail('Cette action n’est pas disponible maintenant.');
}
function discard(state, player, card, destination) {
  state.players[player].discard.push(card);
  if (card === 0) {
    state.players[player].spy = true;
    if (destination !== 'pile') state.players[player].tableCards.push(card);
  }
  if (destination === 'pile') state.lastDiscardCard = card;
}
function expireHandmaid(state, player) {
  if (!player.protected) return;
  player.protected = false;
  const position = player.tableCards.indexOf(4);
  if (position < 0) return;
  player.tableCards.splice(position, 1);
  // Playing the card already recorded it once in the owner's discard history.
  state.lastDiscardCard = 4;
}
function eliminate(state, player, destination, alreadyDiscarded) {
  const p = state.players[player];
  for (const card of p.hand) discard(state, player, card, destination);
  forgetSeat(state.players, player, alreadyDiscarded ?? p.hand[0]);
  p.hand = [];
  p.alive = false;
  p.protected = false;
  p.knownHands = {};
}
function event(state, type, text, data = {}) {
  state.eventSerial = (state.eventSerial ?? 0) + 1;
  state.lastEvent = { id: state.eventSerial, type, actor: state.current, text, ...data };
  const secret = ['priest', 'baron', 'king', 'chancellor', 'chancellorResolved'].includes(type)
    ? state.privateInfo : null;
  (state.history ??= []).push({ action: state.lastEvent, secret });
  // Preserve the resolved action when round scoring replaces lastEvent.
  if (Number.isInteger(data.card) && type !== 'chancellorResolved') state.lastAction = { ...state.lastEvent };
  else if (['draw', 'roundStart', 'chancellorResolved'].includes(type)) state.lastAction = null;
}
function setupRound(state, startingPlayer) {
  state.round++;
  state.deck = shuffledDeck(randomFor(state.seed, state.round, 0));
  state.history = [];
  state.reserve = state.deck.shift();
  state.publicRemoved = state.players.length === 2 ? state.deck.splice(0, 3) : [];
  state.players.forEach(p => {
    p.hand = [state.deck.shift()];
    p.discard = [];
    p.tableCards = [];
    p.alive = true;
    p.protected = false;
    p.spy = false;
    p.knownHands = {};
    p.memory = newNotebook();
  });
  state.current = startingPlayer;
  state.phase = 'draw';
  state.pending = null;
  state.privateInfo = null;
  state.lastPlayedCard = null;
  state.lastDiscardCard = null;
  state.roundResult = null;
  state.gameWinners = [];
  event(state, 'roundStart', `${state.players[startingPlayer].name} commence la manche ${state.round}.`);
}

export function createGame(players, opts = {}) {
  if (!Array.isArray(players) || players.length < 2 || players.length > 6) fail('Une partie nécessite de 2 à 6 joueurs.');
  const startingPlayer = opts.startingPlayer ?? randomFor(opts.seed, 0, 1)(players.length);
  if (!Number.isInteger(startingPlayer) || startingPlayer < 0 || startingPlayer >= players.length) fail('Premier joueur invalide.');
  const state = {
    version: 2,
    ...(Number.isInteger(opts.seed) ? { seed: opts.seed >>> 0 } : {}),
    players: players.map((p, id) => ({
      id, name: String(p.name || `Joueur ${id + 1}`).trim().slice(0, 32) || `Joueur ${id + 1}`,
      bot: Boolean(p.bot),
      difficulty: ['easy', 'normal', 'hard'].includes(p.difficulty) ? p.difficulty : 'normal',
      hand: [], discard: [], tableCards: [], alive: true, protected: false,
      spy: false, score: 0, knownHands: {},
    })),
    current: startingPlayer, deck: [], reserve: null, publicRemoved: [], round: 0,
    targetScore: TARGET_SCORES[players.length], phase: 'draw', lastEvent: null,
    privateInfo: null, pending: null, lastPlayedCard: null, lastDiscardCard: null, roundResult: null, gameWinners: [],
  };
  setupRound(state, startingPlayer);
  return state;
}

function finishRound(state, reason) {
  const survivors = state.players.map((p, i) => p.alive ? i : -1).filter(i => i >= 0);
  const highest = Math.max(...survivors.map(i => state.players[i].hand[0]));
  const winners = reason === 'lastPlayer' ? survivors : survivors.filter(i => state.players[i].hand[0] === highest);
  const spies = survivors.filter(i => state.players[i].spy);
  const spyWinner = spies.length === 1 ? spies[0] : null;
  const amounts = new Map(winners.map(i => [i, 1]));
  if (spyWinner !== null) amounts.set(spyWinner, (amounts.get(spyWinner) || 0) + 1);
  for (const [i, amount] of amounts) state.players[i].score += amount;
  state.roundResult = {
    winners, spyWinner, reason,
    hands: survivors.map(player => ({ player, card: state.players[player].hand[0] })),
    tokens: [...amounts].map(([player, amount]) => ({ player, amount })),
  };
  state.gameWinners = state.players.map((p, i) => p.score >= state.targetScore ? i : -1).filter(i => i >= 0);
  state.phase = state.gameWinners.length ? 'gameEnd' : 'roundEnd';
  state.pending = null;
  const names = winners.map(i => state.players[i].name).join(' et ');
  event(state, 'roundEnd', `${names} ${winners.length > 1 ? 'remportent' : 'remporte'} la manche.${spyWinner !== null ? ` Bonus Espionne : ${state.players[spyWinner].name}.` : ''}`, { winners, spyWinner });
}
function endTurn(state) {
  state.pending = null;
  const remaining = state.players.filter(p => p.alive).length;
  if (remaining === 1) return finishRound(state, 'lastPlayer');
  if (state.deck.length === 0) return finishRound(state, 'deckEmpty');
  do { state.current = (state.current + 1) % state.players.length; } while (!state.players[state.current].alive);
  expireHandmaid(state, state.players[state.current]);
  state.phase = 'draw';
}

export function drawCard(state) {
  assertPhase(state, 'draw');
  if (!state.deck.length) fail('La pioche est vide.');
  const p = state.players[state.current];
  if (!p.alive || p.hand.length !== 1) fail('Main invalide pour piocher.');
  expireHandmaid(state, p);
  observeDraw(state.players, state.current);
  p.hand.push(state.deck.shift());
  state.privateInfo = null;
  state.phase = 'play';
  event(state, 'draw', `${p.name} choisit une carte à jouer.`);
  return state;
}

export function legalCardIndexes(state) {
  if (state.phase !== 'play') return [];
  const hand = state.players[state.current].hand;
  if (hand.includes(8) && hand.some(rank => rank === 5 || rank === 7)) return [hand.indexOf(8)];
  return hand.map((_, i) => i);
}

export function validTargets(state, rank) {
  if (!TARGETED.has(rank)) return [];
  return state.players.map((p, i) => p.alive && (i === state.current ? rank === 5 : !p.protected) ? i : -1).filter(i => i >= 0);
}

export function playCard(state, { index, target, guess } = {}) {
  assertPhase(state, 'play');
  const actor = state.current;
  const p = state.players[actor];
  if (!Number.isInteger(index) || !legalCardIndexes(state).includes(index)) fail('Cette carte ne peut pas être jouée.');
  const rank = p.hand[index];
  const targets = validTargets(state, rank);
  if (TARGETED.has(rank) && targets.length && !targets.includes(target)) fail('Choisissez un joueur disponible.');
  if (TARGETED.has(rank) && !targets.length && target != null) fail('Aucun joueur ne peut être visé.');
  if (rank === 1 && targets.length && (!Number.isInteger(guess) || guess < 0 || guess > 9 || guess === 1)) fail('Devinez un personnage autre que le Garde.');
  // All input validation precedes mutations so a rejected action is atomic.
  state.privateInfo = null;
  observePlayed(state.players, actor, rank);
  p.hand.splice(index, 1);
  discard(state, actor, rank);
  // Only a played Handmaid goes in front of the owner and grants protection.
  if (rank === 4) p.tableCards.push(rank);
  state.lastPlayedCard = rank;
  // Active effect cards are placed in front of their owner, not on the table pile.
  // Their logical discard accounting still drives conservation and Spy scoring.
  if (rank !== 0 && rank !== 4) state.lastDiscardCard = rank;
  const recipient = targets.length ? state.players[target] : null;
  if (TARGETED.has(rank) && !recipient) {
    event(state, 'noTarget', `${CARDS[rank].name} : aucun adversaire disponible.`, { card: rank });
    endTurn(state);
    return state;
  }
  switch (rank) {
    case 0:
      event(state, 'spy', `${p.name} joue l’Espionne.`, { card: rank });
      break;
    case 1: {
      const correct = recipient.hand[0] === guess;
      if (correct) eliminate(state, target);
      else {
        guardMiss(state.players, target, guess);
        p.missedGuardCalls ??= Array(10).fill(0);
        p.missedGuardCalls[guess]++;
      }
      event(state, 'guard', `${p.name} annonce « ${CARDS[guess].name} ». ${correct ? `Le Garde élimine ${recipient.name}.` : `${recipient.name} reste en lice.`}`, { card: rank, target, guess, correct });
      break;
    }
    case 2:
      seeHand(p, recipient, recipient.hand[0]);
      state.privateInfo = { viewer: actor, kind: 'priest', target, card: recipient.hand[0] };
      event(state, 'priest', `${p.name} regarde la carte de ${recipient.name}.`, { card: rank, target });
      break;
    case 3: {
      const own = p.hand[0], other = recipient.hand[0];
      seeHand(p, recipient, other);
      seeHand(recipient, p, own);
      state.privateInfo = { viewer: actor, kind: 'baron', target, card: other, ownCard: own };
      const loser = own < other ? actor : own > other ? target : null;
      const revealed = loser === null ? null : state.players[loser].hand[0];
      compared(state.players, actor, target, loser, revealed, CARD_COUNTS);
      if (loser !== null) eliminate(state, loser, 'pile');
      event(state, 'baron', loser === null ? 'Égalité. Les deux joueurs gardent leur carte.' : `Le Baron élimine ${state.players[loser].name}, qui a la carte la plus faible.`, { card: rank, target, loser, revealed });
      break;
    }
    case 4:
      p.protected = true;
      event(state, 'handmaid', `${p.name} est protégé jusqu’à son prochain tour.`, { card: rank });
      break;
    case 5: {
      const discarded = recipient.hand[0];
      recipient.hand = [];
      discard(state, target, discarded);
      state.lastDiscardCard = discarded;
      if (discarded === 9) {
        eliminate(state, target, undefined, discarded);
        event(state, 'prince', `${recipient.name} défausse la Princesse et quitte la manche.`, { card: rank, target, discarded, eliminated: true });
      } else {
        if (state.deck.length) {
          replaceFromDeck(state.players, target, discarded);
          recipient.hand = [state.deck.shift()];
        } else {
          forgetSeat(state.players, target, discarded);
          recipient.hand = [state.reserve];
          state.reserve = null;
        }
        // Every discarded Spy continues from the pile to its owner's table.
        // The Prince is then exposed again without changing logical discards.
        if (discarded === 0) {
          state.lastDiscardCard = rank;
        }
        event(state, 'prince', `${recipient.name} défausse ${CARDS[discarded].name} et pioche une nouvelle carte.`, { card: rank, target, discarded, eliminated: false });
      }
      break;
    }
    case 6: {
      const count = Math.min(2, state.deck.length);
      if (count) {
        chancellorDraw(state.players, actor, count, CARD_COUNTS);
        const drawn = state.deck.splice(0, count);
        p.hand.push(...drawn);
        state.privateInfo = { viewer: actor, kind: 'chancellorDraw', cards: drawn };
        state.phase = 'chancellor';
        state.pending = { type: 'chancellor', player: actor };
        event(state, 'chancellor', `${p.name} choisit la carte à conserver.`, { card: rank });
        return state;
      }
      event(state, 'chancellor', 'La pioche est vide : le Chancelier est sans effet.', { card: rank });
      break;
    }
    case 7: {
      const own = p.hand[0], other = recipient.hand[0];
      swapBeliefs(state.players, actor, target);
      p.hand = [other];
      recipient.hand = [own];
      seeHand(p, recipient, own);
      seeHand(recipient, p, other);
      state.privateInfo = { viewer: actor, kind: 'king', target, card: other, ownCard: own };
      event(state, 'king', `${p.name} échange sa carte avec ${recipient.name}.`, { card: rank, target });
      break;
    }
    case 8:
      event(state, 'countess', `${p.name} joue la Comtesse.`, { card: rank });
      break;
    case 9:
      eliminate(state, actor);
      event(state, 'princess', `${p.name} joue la Princesse et est éliminé.`, { card: rank });
      break;
  }
  endTurn(state);
  return state;
}

export function resolveChancellor(state, { keep, order } = {}) {
  assertPhase(state, 'chancellor');
  const actor = state.current;
  const p = state.players[actor];
  if (!Number.isInteger(keep) || keep < 0 || keep >= p.hand.length) fail('Choisissez une carte à conserver.');
  const remaining = p.hand.map((_, i) => i).filter(i => i !== keep);
  const actualOrder = order ?? remaining;
  if (!Array.isArray(actualOrder) || actualOrder.length !== remaining.length || new Set(actualOrder).size !== remaining.length || actualOrder.some(i => !remaining.includes(i))) fail('L’ordre des cartes à remettre est invalide.');
  const hand = p.hand;
  const returned = actualOrder.map(i => hand[i]);
  chancellorReturn(p, state.deck.length, returned);
  state.deck.push(...returned);
  p.hand = [hand[keep]];
  state.privateInfo = { viewer: actor, kind: 'chancellor', card: hand[keep], order: returned };
  event(state, 'chancellorResolved', `${p.name} a conservé une carte et remis ${remaining.length === 1 ? 'une carte' : 'deux cartes'} sous la pioche.`, { card: 6 });
  endTurn(state);
  return state;
}

export function nextRound(state) {
  assertPhase(state, 'roundEnd');
  const winners = state.roundResult.winners;
  const starter = winners[randomFor(state.seed, state.round, 1)(winners.length)];
  setupRound(state, starter);
  return state;
}

// This is the AI's entire information boundary. No opponent hands, deck order,
// or reserved card is passed into its decision logic.
export function botView(state) {
  const actor = state.current;
  return {
    actor, phase: state.phase, deckCount: state.deck.length,
    hand: [...state.players[actor].hand],
    targetScore: state.targetScore,
    movements: (state.history || []).filter(({ action }) => Number.isInteger(action.card) && action.type !== 'chancellorResolved')
      .map(({ action }) => ({ type: action.type, actor: action.actor, target: action.target })),
    ...learnedView(state.players[actor], state.players, CARD_COUNTS),
    guardHabits: Object.fromEntries(state.players
      .filter(p => p.id !== actor && p.missedGuardCalls)
      .map(p => [p.id, [...p.missedGuardCalls]])),
    players: state.players.map(({ name, alive, protected: protectedCard, spy, score, discard: discards }, id) => ({
      id, name, alive, protected: protectedCard, spy, score, discard: [...discards],
    })),
    // This table uses the face-down two-player variant; bots cannot inspect it.
    removed: [],
    legal: legalCardIndexes(state),
  };
}

export function botAction(state, rng = Math.random) {
  if (state.phase === 'gameEnd') return state;
  if (state.phase === 'roundEnd') return nextRound(state);
  const player = state.players[state.current];
  if (!player.bot) fail('Ce joueur n’est pas un adversaire automatique.');
  if (state.phase === 'draw') return drawCard(state);
  const decision = decide(botView(state), player.difficulty ?? 'normal', rng);
  if (state.phase === 'chancellor') return resolveChancellor(state, decision);
  if (state.phase === 'play') return playCard(state, decision);
  fail('État de partie inconnu.');
}
