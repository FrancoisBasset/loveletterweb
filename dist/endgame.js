// Final-turn deals contain at most five opposing hands and one reserve
// (plus the three unseen cards removed in a duel). Enumerate these cards using
// only the current seat's notebook and the public discard piles.
import { CARD_COUNTS } from './engine.js';

const TARGETED = new Set([1, 2, 3, 5, 7]);
const GUESSABLE = [0, 2, 3, 4, 5, 6, 7, 8, 9];
const races = new Map();

// For an unfinished match, estimate each player's chance in a race where
// future favors go to equally strong seats. Current-round Spy awards, ties and
// match winners are scored exactly before applying that approximation.
function raceTable(count, goal) {
  const key = count + '/' + goal;
  if (races.has(key)) return races.get(key);
  const strides = Array.from({ length: count }, (_, seat) => goal ** seat);
  const values = new Float64Array(goal ** count).fill(NaN);
  function chance(code) {
    if (!Number.isNaN(values[code])) return values[code];
    let sum = 0;
    for (let seat = 0; seat < count; seat++) {
      const score = Math.floor(code / strides[seat]) % goal;
      sum += score === goal - 1 ? Number(seat === 0) : chance(code + strides[seat]);
    }
    return values[code] = sum / count;
  }
  const table = { strides, chance };
  races.set(key, table);
  return table;
}

export function scoring(view) {
  const { actor, players, targetScore } = view;
  const n = players.length;
  const table = raceTable(n, targetScore);
  const cache = new Map();
  return function matchChance(winners, spy) {
    const key = winners * (n + 1) + spy + 1;
    if (cache.has(key)) return cache.get(key);
    let finishers = 0, actorWins = false, code = 0;
    for (let i = 0; i < n; i++) {
      const score = players[i].score + Number(Boolean(winners & (1 << i))) + Number(i === spy);
      if (score >= targetScore) {
        finishers++;
        if (i === actor) actorWins = true;
      }
      code += score * table.strides[(i - actor + n) % n];
    }
    const value = finishers ? Number(actorWins) / finishers : table.chance(code);
    cache.set(key, value);
    return value;
  };
}

export function options(view, model) {
  const choices = [];
  for (const index of view.legal) {
    const card = view.hand[index];
    if (card === 9 || (index > 0 && card === view.hand[0])) continue;
    const targets = TARGETED.has(card)
      ? view.players.filter(p => p.alive && (p.id === view.actor ? card === 5 : !p.protected)).map(p => p.id)
      : [];
    for (const target of targets.length ? targets : [undefined]) {
      const guesses = card === 1 && target !== undefined
        ? GUESSABLE.filter(rank => model.hands[target][rank] > 0) : [];
      const declarations = card === 1 && target !== undefined && !guesses.length ? GUESSABLE : guesses;
      for (const guess of declarations.length ? declarations : [undefined]) {
        const action = { index };
        if (target !== undefined) action.target = target;
        if (guess !== undefined) action.guess = guess;
        choices.push({ action, card, kept: view.hand[1 - index], equity: 0, secondary: 0, hits: 0 });
      }
    }
  }
  return choices;
}

function scoreChoice(choice, view, hands, reserve, weight, matchChance) {
  const { card, kept, action } = choice;
  const { actor, players } = view;
  const target = action.target;
  let own = kept;
  let other = target === actor ? kept : hands[target];
  let newSpy = card === 0 ? actor : -1;
  if (target !== undefined) {
    if (card === 1 && other === action.guess) {
      other = -1;
      choice.hits += weight;
    } else if (card === 3) {
      if (own < other) own = -1;
      else if (own > other) other = -1;
    } else if (card === 5) {
      if (other === 0) newSpy = target;
      other = other === 9 ? -1 : reserve;
      if (target === actor) own = other;
    } else if (card === 7) {
      own = other;
      other = kept;
    }
  }
  let high = -1, winners = 0, spy = -1, spies = 0;
  for (const player of players) {
    const id = player.id;
    const rank = id === actor ? own : id === target ? other : hands[id];
    if (rank < 0) continue;
    if (rank > high) { high = rank; winners = 0; }
    if (rank === high) winners |= 1 << id;
    if (player.spy || id === newSpy) { spies++; spy = id; }
  }
  if (spies !== 1) spy = -1;
  choice.equity += weight * matchChance(winners, spy);
  const ownFavors = Number(Boolean(winners & (1 << actor))) + Number(spy === actor);
  choice.secondary += weight * (ownFavors + 0.1 * Number(own >= 0));
}

export function finalPlay(view, model, rng) {
  const { players, actor, targetScore } = view;
  if (!Number.isInteger(targetScore) || targetScore < 1 || targetScore > 6) return null;
  const counts = [...CARD_COUNTS];
  for (const player of players) for (const rank of player.discard) counts[rank]--;
  for (const rank of view.hand) counts[rank]--;

  const hands = players.map(() => -1);
  const unknown = [];
  for (const player of players) {
    if (!player.alive || player.id === actor) continue;
    const rank = view.knownHands[player.id];
    if (Number.isInteger(rank)) { counts[rank]--; hands[player.id] = rank; }
    else unknown.push(player.id);
  }
  const reservePool = players.length === 2 ? 4 : 1;
  // Old or hand-built fixtures can omit seen discards; use the standard policy
  // if these counts do not describe an actual final turn of this edition.
  if (counts.some(n => n < 0) || counts.reduce((a, b) => a + b, 0) !== unknown.length + reservePool) return null;
  const choices = options(view, model);
  if (!choices.length) return null;
  if (choices.length === 1) return choices[0].action;

  const pairs = view.equalHands || [];
  const matchChance = scoring(view);
  let total = 0;
  function deal(seatIndex, weight) {
    if (seatIndex < unknown.length) {
      const seat = unknown[seatIndex];
      for (let rank = 0; rank < counts.length; rank++) {
        const prior = model.seatWeights?.[seat]?.[rank] ?? 1;
        if (!counts[rank] || !prior || !model.hands[seat][rank]) continue;
        const branch = weight * counts[rank] * prior;
        counts[rank]--;
        hands[seat] = rank;
        deal(seatIndex + 1, branch);
        counts[rank]++;
      }
      return;
    }
    if (pairs.some(group => group.some(id => hands[id] !== hands[group[0]]))) return;
    total += weight;
    for (const choice of choices) {
      if (choice.card === 5) {
        for (let rank = 0; rank < counts.length; rank++) {
          if (counts[rank]) scoreChoice(choice, view, hands, rank, weight * counts[rank] / reservePool, matchChance);
        }
      } else {
        scoreChoice(choice, view, hands, -1, weight, matchChance);
      }
    }
  }
  deal(0, 1);
  if (!total) return null;
  const canHit = choices.some(choice => choice.hits > 0);
  const allowed = choices.filter(choice => choice.action.guess === undefined || !canHit || choice.hits > 0);
  const best = Math.max(...allowed.map(choice => choice.equity));
  const tolerance = 1e-10 * total;
  const tied = allowed.filter(choice => choice.equity >= best - tolerance);
  // When the match odds are identical, prefer earning the favor and staying
  // alive. Favor a credible Guard call among otherwise identical outcomes.
  const secondary = choice => choice.secondary + 0.01 * choice.hits;
  const next = Math.max(...tied.map(secondary));
  const finalists = tied.filter(choice => secondary(choice) >= next - tolerance);
  return finalists[Math.floor(rng() * finalists.length)].action;
}
