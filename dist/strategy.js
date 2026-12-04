// A decision takes one seat's observation. It never receives the authoritative game.
import { CARD_COUNTS } from './engine.js';
import { blindGuardRisks } from './guard-habits.js';
import { finalPlay } from './endgame.js';
import { penultimateDuel } from './duel.js';

const RANKS = Array.from({ length: 10 }, (_, rank) => rank);
const TARGETED = new Set([1, 2, 3, 5, 7]);
const GUESSABLE = RANKS.filter(rank => rank !== 1);
const RETENTION_PRIOR = [0.48, 0.50, 0.60, 0.68, 0.86, 1.03, 1.20, 1.35, 1.85, 2.30];
const avg = (distribution, value) => distribution.reduce((sum, chance, rank) => sum + chance * value(rank), 0);
const certain = rank => RANKS.map(r => Number(r === rank));
const total = xs => xs.reduce((a, b) => a + b, 0);
const normalize = xs => { const n = total(xs); return n ? xs.map(x => x / n) : xs.map(() => 0); };

function targets(view, rank) {
  if (!TARGETED.has(rank)) return [undefined];
  const ids = view.players.filter(p => p.alive && (p.id === view.actor ? rank === 5 : !p.protected)).map(p => p.id);
  return ids.length ? ids : [undefined];
}

// Each card is a physical copy. A DP over occupied seats assigns unknown hands
// without replacement, honoring every seat's constraints simultaneously.
// Unassigned copies belong to the hidden deck, reserve or face-down removals.
function dealMarginals(cards, seatWeights) {
  const seats = seatWeights.length;
  const masks = 1 << seats;
  const full = masks - 1;
  const suffix = Array.from({ length: cards.length + 1 }, () => new Float64Array(masks));
  suffix[cards.length][full] = 1;
  for (let i = cards.length - 1; i >= 0; i--) {
    const next = suffix[i + 1], row = suffix[i];
    for (let used = 0; used < masks; used++) {
      let sum = next[used];
      for (let s = 0; s < seats; s++) {
        const bit = 1 << s;
        if (!(used & bit)) sum += seatWeights[s][cards[i]] * next[used | bit];
      }
      row[used] = sum;
    }
  }
  const mass = suffix[0][0];
  const result = seatWeights.map(() => Array(10).fill(0));
  if (!mass) return result;
  let prefix = new Float64Array(masks);
  prefix[0] = 1;
  for (let i = 0; i < cards.length; i++) {
    const next = prefix.slice();
    for (let used = 0; used < full; used++) {
      if (!prefix[used]) continue;
      for (let s = 0; s < seats; s++) {
        const bit = 1 << s;
        if (used & bit) continue;
        const weight = prefix[used] * seatWeights[s][cards[i]];
        next[used | bit] += weight;
        result[s][cards[i]] += weight * suffix[i + 1][used | bit] / mass;
      }
    }
    prefix = next;
  }
  return result;
}

// Players tend to play lower cards and retain stronger ones. A fresh Prince
// replacement has no such selection bias. This prior changes weights only.
function retainedChoices(view) {
  const count = view.players.map(() => 0);
  for (const e of view.movements || []) {
    count[e.actor] = Math.min(3,count[e.actor] + 1);
    if (e.type === 'chancellor') count[e.actor] = 3;
    if (e.type === 'prince') count[e.target] = 0;
    if (e.type === 'king') [count[e.actor],count[e.target]] = [count[e.target],count[e.actor]];
  }
  return count;
}

export function beliefs(view) {
  const counts = [...CARD_COUNTS];
  for (const p of view.players) for (const rank of p.discard) counts[rank]--;
  for (const rank of view.hand) counts[rank]--;
  for (const rank of Object.values(view.knownDeck || {})) counts[rank]--;
  const hands = {}, uncertain = [];
  for (const p of view.players) {
    if (!p.alive || p.id === view.actor) continue;
    const rank = view.knownHands[p.id];
    if (Number.isInteger(rank)) {
      hands[p.id] = certain(rank);
      counts[rank]--;
    } else uncertain.push(p);
  }
  const cards = counts.flatMap((count, rank) => Array(Math.max(0, count)).fill(rank));
  const heldTurns = retainedChoices(view);
  const weights = uncertain.map(p => RANKS.map(rank => {
    if (view.excluded?.[p.id]?.includes(rank)) return 0;
    const preference = RETENTION_PRIOR[rank];
    const retention = Math.pow(preference, Math.min(1.7,heldTurns[p.id]*0.75));
    return (view.weights?.[p.id]?.[rank] ?? 1) * retention;
  }));
  const marginals = dealMarginals(cards, weights);
  uncertain.forEach((p, i) => {
    // Old hand-crafted scenarios/saves may be incomplete. Even there, never
    // guess a publicly exhausted or excluded rank if a possible one exists.
    hands[p.id] = total(marginals[i]) ? marginals[i] : normalize(counts.map((count,r) => Math.max(0,count) * weights[i][r]));
  });
  const unseen = counts.map((count, rank) => Math.max(0, count - uncertain.reduce((sum,p) => sum + hands[p.id][rank], 0)));
  const draw = normalize(unseen);
  const seatWeights = Object.fromEntries(uncertain.map((p, i) => [p.id, weights[i]]));
  return { hands, seatWeights, draw, drawAt: position => Number.isInteger(view.knownDeck?.[position]) ? certain(view.knownDeck[position]) : draw };
}

function informedTargets(view, model, rank) {
  const legal = targets(view, rank);
  if (rank !== 1 || legal[0] === undefined) return legal;
  const possible = legal.filter(seat => GUESSABLE.some(r => model.hands[seat][r] > 1e-10));
  // When all opponents certainly hold Guards, any announcement must miss.
  return possible.length ? possible : legal;
}

function randomBest(options, rng) {
  const top = Math.max(...options.map(o => o.value));
  const tied = options.filter(o => o.value >= top - 0.00000001);
  const { value, ...action } = tied[Math.floor(rng() * tied.length)];
  return action;
}

function easyPlay(view, rng) {
  const choices = [];
  for (const index of view.legal) {
    const rank = view.hand[index], kept = view.hand[1 - index];
    for (const target of targets(view,rank)) {
      const own = target === view.actor;
      let value = kept * 0.45 + rng() * 4;
      if (rank === 9 || (rank === 5 && own && kept === 9)) value -= 100;
      if (rank === 3 && kept <= 2 && target !== undefined) value -= 5;
      if (rank === 0 && !view.players[view.actor].spy) value += 2;
      if (rank === 5 && own) value += (3-kept) * 0.7;
      const action = { index, value };
      if (target !== undefined) action.target = target;
      if (rank === 1 && target !== undefined) {
        const seen = view.knownHands[target];
        if (Number.isInteger(seen) && seen !== 1) {
          action.guess = seen;
          action.value += 9;
        } else {
          action.guess = GUESSABLE[Math.floor(rng() * GUESSABLE.length)];
        }
      }
      choices.push(action);
    }
  }
  return randomBest(choices,rng);
}

function situation(view, model) {
  const me = view.players[view.actor];
  const rivals = view.players.filter(p => p.id !== view.actor && p.alive);
  const nextSeats = [];
  for (let offset=1; offset < view.players.length; offset++) {
    const id = (view.actor + offset) % view.players.length;
    if (view.players[id].alive) nextSeats.push(id);
  }
  const beforeMyTurn = nextSeats.slice(0,view.deckCount);
  const targetScore = view.targetScore ?? ({2:6,3:5,4:4,5:3,6:3})[view.players.length];
  const urgency = Object.fromEntries(rivals.map(p => [p.id, 1 + (p.score >= targetScore-1 ? 0.55 : 0.2*p.score/targetScore) + (p.spy ? 0.25 : 0)]));
  return { view, model, me, rivals, nextSeats, beforeMyTurn, urgency };
}

function chancellor(view, model, rng, hard) {
  const context = situation(view, model);
  const others = context.rivals.length;
  const finishSoon = view.deckCount < others + 1;
  const choices = view.hand.map((rank, keep) => {
    let value = rank;
    if (!finishSoon && hard) {
      if (rank === 0 && !context.me.spy) value += 4.1;
      if (rank === 1 && context.rivals.some(p => Number.isInteger(view.knownHands[p.id]) && view.knownHands[p.id] !== 1)) value += 4.7;
      if (rank === 9 && view.exposedTo?.length) value -= 1.4;
    }
    const rest = view.hand.map((_,i) => i).filter(i => i !== keep);
    // Positions are measured from the next draw, after putting the cards back.
    // Put the stronger card in our own projected slot if it will reach us.
    rest.sort((a,b) => view.hand[a]-view.hand[b]);
    if (hard && rest.length === 2 && view.deckCount % (others+1) === others) rest.reverse();
    return { keep, order:rest, value };
  });
  return randomBest(choices,rng);
}

// Compare the value of actual effects. In particular a King leaves the received
// card in our hand; retaining the original card's value would double count it.
function normalPlay(context, rng) {
  const {view, me, model, urgency, beforeMyTurn} = context;
  const choices = [];
  const strength = rank => rank * (view.deckCount < 3 ? 1.45 : 0.7);
  const drawValue = avg(model.drawAt(0), strength);
  for (const index of view.legal) {
    const rank = view.hand[index], kept = view.hand[1-index];
    for (const target of informedTargets(view,model,rank)) {
      const action = { index };
      let value = strength(kept);
      if (rank === 9) value -= 100;
      if (rank === 0 && !me.spy) value += 6;
      if (rank === 4) value += Math.min(beforeMyTurn.length,3) * 1.2;
      if (rank === 6 && view.deckCount) value += avg(model.drawAt(0), r => Math.max(0,strength(r)-strength(kept))) * Math.min(1.6,view.deckCount);
      if (target !== undefined) {
        action.target = target;
        const dist = model.hands[target];
        const stake = urgency[target] ?? 1;
        if (rank === 1) {
          const guesses = RANKS.filter(r => r !== 1 && dist[r] > 0);
          for (const guess of guesses.length ? guesses : GUESSABLE) choices.push({...action, guess, value:value + dist[guess] * 14 * stake});
          continue;
        }
        if (rank === 2) value += (1 - Math.max(...dist)) * (view.deckCount ? 2 : 0);
        if (rank === 3) value += avg(dist, r => kept>r ? 9*stake : kept<r ? -16 : 0);
        if (rank === 5 && target === view.actor) value = kept === 9 ? -100 : drawValue + (kept === 0 && !me.spy ? 6 : 0);
        if (rank === 5 && target !== view.actor) value += avg(dist,r => r === 9 ? 15*stake : (strength(r)-drawValue)*0.8*stake - (r === 0 && !view.players[target].spy ? 3 : 0));
        if (rank === 7) {
          value = avg(dist,strength) + (avg(dist,strength)-strength(kept))*0.7;
          // The recipient knows the card they gave away and gets to act before us.
          if (beforeMyTurn.includes(target)) {
            if (kept === 1) value -= (1 - dist[1]) * 12;
            if (kept === 5) value -= dist[9] * 12;
          }
        }
      }
      choices.push({...action,value});
    }
  }
  return randomBest(choices,rng);
}

function upperCumulative(distribution) {
  let sum = 0;
  return distribution.map(p => (sum += p));
}

function hardPlay(context, rng) {
  const {view, model, me, rivals, urgency, nextSeats, beforeMyTurn} = context;
  const aliveCount = rivals.length+1;
  const cdf = Object.fromEntries(rivals.map(p => [p.id,upperCumulative(model.hands[p.id])]));
  const draw = model.drawAt(0);
  const deck = view.deckCount;
  const rankValue = r => r / 9;
  const meanDraw = avg(draw, rankValue);
  const futureDraws = Array.from({length: nextSeats.length + 1}, (_, i) => model.drawAt(i));
  const turnsAfterElimination = Object.fromEntries(rivals.map(p => [p.id, nextSeats.filter(seat => seat !== p.id)]));
  const blindGuardRisk = Object.fromEntries(rivals.map(p => [p.id, blindGuardRisks(view.guardHabits?.[p.id])]));
  const futureCard = held => {
    // Information or a threatening card can make a low card worth keeping.
    if (held === 1) return Math.max(...rivals.map(p => Math.max(...GUESSABLE.map(r => model.hands[p.id][r])))) * 0.32;
    if (held === 4) return 0.11;
    if (held === 5) return Math.max(...rivals.map(p => model.hands[p.id][9])) * 0.24;
    return 0;
  };
  const futureBonus = RANKS.map(futureCard);

  // Expected match value after one possible public action. Unknown rival
  // hands use their constrained marginals. Short horizons favor showdown
  // strength; longer horizons retain more value for survival and another turn.
  function outcome(held, target, targetRank, gone, ownSpy, protection, remaining, disclosure, drawOffset = 0) {
    const n = aliveCount - Number(gone);
    let showdown = 1, otherSpies = 0;
    for (const p of rivals) {
      if (p.id === target && gone) continue;
      if (p.spy) otherSpies++;
      showdown *= p.id === target && targetRank !== undefined ? Number(held>=targetRank) : cdf[p.id][held];
    }
    if (n === 1) return 1 + Number(ownSpy) + 0.18*(urgency[target] ?? 1);
    const ownFutureTurns = Math.floor(remaining/n);
    const ending = remaining === 0;
    const weight = ending ? 1 : 0.62 / (1 + 0.7*ownFutureTurns);
    const future = (0.52 + 0.92*rankValue(held)) / n;
    const equity = weight*showdown + (1-weight)*(future + (ownFutureTurns ? futureBonus[held] : 0));
    const spyEquity = ownSpy ? (otherSpies ? (ending ? 0 : 0.20/otherSpies) : (ending ? 1 : 0.83)) : 0;
    // The extra turn before showdown matters: protection prevents Guard,
    // Prince, King and Baron effects from every remaining opposing seat.
    let survival = 1;
    if (!protection && !ending) {
      const turns = gone ? turnsAfterElimination[target] : nextSeats;
      for (let turn = 0; turn < Math.min(turns.length, remaining); turn++) {
        const seat = turns[turn];
        const rivalHand = model.hands[seat];
        const prob = r => seat === target && targetRank !== undefined ? Number(targetRank===r) : rivalHand[r];
        const exposed = disclosure === 'swap' ? seat === target : disclosure === 'new' ? false :
          view.exposedTo?.includes(seat) && view.hand[0] === held;
        const upcoming = futureDraws[drawOffset + turn];
        const guardRisk = held === 1 ? 0 : (exposed ? 0.88 : blindGuardRisk[seat][held]) *
          (prob(1) + upcoming[1]*(1-prob(1)));
        const princeRisk = held===9 ? (exposed ? 0.90 : 0.42) *
          (prob(5)*(1-upcoming[8]) + upcoming[5]*(1-prob(5)-prob(8))) : 0;
        const baronRisk = (prob(3)*avg(upcoming,r=>Number(r>held)) + upcoming[3]*
          (seat === target && targetRank !== undefined ? Number(targetRank > held) : 1 - cdf[seat][held])) * 0.65;
        survival *= 1 - Math.min(0.85,(guardRisk + princeRisk + baronRisk) * (n===2 ? 1 : Math.min(1,1.7/(n-1))));
      }
    }
    const benefit = gone ? 0.15 * urgency[target] + 0.12*Number(view.players[target].spy) : 0;
    let value = survival * (equity+spyEquity) + benefit;
    if (protection && !ending) value += 0.10 * Math.min(3,beforeMyTurn.length);
    if (ending && target !== undefined && !gone && targetRank !== undefined && targetRank > held) value -= 0.12*urgency[target];
    return value;
  }

  const choices = [];
  for (const index of view.legal) {
    const rank=view.hand[index], held=view.hand[1-index];
    for (const target of informedTargets(view,model,rank)) {
      const action = {index};
      if (target !== undefined) action.target=target;
      const base = (newHeld=held, tgtRank, gone=false, ownSpy=me.spy, protect=false, remaining=deck, disclosure, drawOffset=0) =>
        outcome(newHeld,target,tgtRank,gone,ownSpy,protect,remaining,disclosure,drawOffset);
      let value;
      if (rank === 9) value = -3;
      else if (rank === 0) value = base(held,undefined,false,true);
      else if (rank === 4) value = base(held,undefined,false,me.spy,true);
      else if (rank === 6 && deck > 0) {
        // Integrate both Chancellor draws; repeated ranks are sampled without
        // replacement when the first draw exhausts the last unknown copy.
        // Choosing a specific hand after drawing is a separate decision.
        const unknownPool = deck + (view.players.length===2 ? 3 : 0) + 1 - Object.keys(view.knownDeck||{}).length;
        const second = model.drawAt(1);
        const scores = RANKS.map(r => base(r,undefined,false,me.spy,false,deck,'new'));
        value = avg(draw, r => {
          const first = Math.max(scores[held],scores[r]);
          if (deck === 1) return first;
          if (view.knownDeck?.[0] !== undefined || view.knownDeck?.[1] !== undefined || unknownPool < 2)
            return avg(second,t => Math.max(first,scores[t]));
          const weights = normalize(second.map((p,t) => Math.max(0,p*unknownPool-Number(t===r))));
          return avg(weights,t => Math.max(first,scores[t]));
        });
        value += 0.035;
      } else if (target === undefined) value = base();
      else if (rank === 5 && target === view.actor) {
        value = held === 9 ? -3 : avg(draw, r => outcome(r,undefined,undefined,false,me.spy || held===0,false,Math.max(0,deck-1),'new',1));
      } else {
        const dist = model.hands[target];
        const stake = urgency[target];
        if (rank === 1) {
          const guesses = RANKS.filter(r=>r!==1 && dist[r]>1e-10);
          const defaultValue = avg(dist,r=>base(held,r));
          for (const guess of guesses.length ? guesses : GUESSABLE) {
            const gain = base(held,undefined,true) - base(held,guess);
            choices.push({...action,guess,value:defaultValue + dist[guess] * (gain + 0.10*stake)});
          }
          continue;
        }
        if (rank === 2) {
          const information = 1 - Math.max(...dist);
          value = base() + information * (deck >= aliveCount ? 0.15 : 0.01);
        }
        if (rank === 3) value = avg(dist, r => held<r ? -0.13*stake : base(held,r,held>r) + (held>r ? 0.10*stake : 0));
        if (rank === 5) {
          const replacement = avg(draw,r=>base(held,r,false,me.spy,false,Math.max(0,deck-1),undefined,1));
          value = avg(dist, r => r===9 ? base(held,undefined,true)+0.12*stake :
            replacement + (rankValue(r)-meanDraw)*0.21*stake - (r===0 && !view.players[target].spy ? 0.42 : 0));
        }
        if (rank === 7) value = avg(dist, r => base(r,held,false,me.spy,false,deck,'swap') + (rankValue(r)-rankValue(held))*0.20*stake
          - (r!==1 && beforeMyTurn.includes(target) ? 0.09 : 0));
      }
      choices.push({...action,value});
    }
  }
  return randomBest(choices,rng);
}

export function decide(view, difficulty = 'normal', rng = Math.random) {
  if (view.phase === 'chancellor') {
    if (difficulty === 'easy') {
      const keep = view.hand.indexOf(Math.max(...view.hand));
      return {keep,order:view.hand.map((_,i)=>i).filter(i=>i!==keep)};
    }
    const model = beliefs(view);
    if (difficulty === 'hard' && view.deckCount === 0 && view.hand.length === 2 && view.players.filter(p => p.alive).length === 2) {
      const last = penultimateDuel(view, model, rng, beliefs);
      if (last) return last;
    }
    return chancellor(view,model,rng,difficulty === 'hard');
  }
  if (view.phase !== 'play') throw new Error('Aucun choix de carte à effectuer.');
  if (difficulty === 'easy') return easyPlay(view,rng);
  const context = situation(view,beliefs(view));
  if (difficulty !== 'hard') return normalPlay(context,rng);
  if (view.deckCount === 0) {
    const last = finalPlay(view, context.model, rng);
    if (last) return last;
  }
  if (view.deckCount === 1 && context.rivals.length === 1) {
    const last = penultimateDuel(view, context.model, rng, beliefs);
    if (last) return last;
  }
  return hardPlay(context,rng);
}
