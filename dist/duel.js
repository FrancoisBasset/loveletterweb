// One card remains and only two seats are alive. Evaluate the opponent's last
// reply from what THEY could know, then score it against our possible deals.
import { CARD_COUNTS } from './engine.js';
import { finalPlay, options, scoring } from './endgame.js';

function replyEvaluator(view, rival, infer) {
  const matchChance = scoring(view);
  const own = view.actor;
  const responseCache = new Map();
  function result(a, b, ownSpy, theirSpy) {
    const winners = (a >= b ? 1 << own : 0) | (b >= a ? 1 << rival : 0);
    const ourBonus = ownSpy && a >= 0;
    const theirBonus = theirSpy && b >= 0;
    return matchChance(winners, ourBonus === theirBonus ? -1 : ourBonus ? own : rival);
  }
  function reply(played, held, enemy, next, reserve, revealed) {
    const protectedSeat = played === 4;
    const ownSpy = played === 0 || view.players[own].spy;
    const theirSpy = view.players[rival].spy;
    const key = [played, enemy, next, revealed ? held : -1].join('/');
    let action = responseCache.get(key);
    if (!action) {
      // The reply cannot use our notebook, the reserve, or the rank we retained
      // unless it was revealed to this rival. A King exchange reveals both.
      const players = view.players.map(p => {
        if (p.id === rival) return {...p, protected:false};
        if (p.id !== own) return p;
        const discard = played === -1 ? p.discard : [...p.discard,played];
        return {...p, protected:protectedSeat, spy:ownSpy, discard};
      });
      const hand = [enemy,next];
      const mustPlayCountess = hand.includes(8) && (hand.includes(7) || hand.includes(5));
      const lastView = {
        actor:rival, phase:'play', players, targetScore:view.targetScore, hand, deckCount:0,
        legal:mustPlayCountess ? [hand.indexOf(8)] : [0,1],
        knownHands:revealed ? {[own]:held} : {},
        movements:view.movements || [],
      };
      action = finalPlay(lastView, infer(lastView), () => 0.5);
      if (!action) return NaN;
      responseCache.set(key,action);
    }
    const card = action.index === 0 ? enemy : next;
    const kept = action.index === 0 ? next : enemy;
    if (action.target === own) {
      if (card === 1 && action.guess === held) return result(-1, kept, ownSpy, theirSpy);
      if (card === 3 && kept !== held) return result(held > kept ? held : -1, kept > held ? kept : -1, ownSpy, theirSpy);
      if (card === 7) return result(kept, held, ownSpy, theirSpy);
    }
    if (card === 5) {
      const self = action.target === rival;
      const discarded = self ? kept : held;
      if (discarded === 9) return result(self ? held : -1, self ? -1 : kept, ownSpy, theirSpy);
      let value = 0;
      for (let r = 0; r < reserve.length; r++) {
        if (reserve[r]) value += reserve[r] * result(self ? held : r, self ? r : kept,
          ownSpy || (!self && held === 0), theirSpy || (self && kept === 0));
      }
      return value;
    }
    return result(held,kept,ownSpy,theirSpy || card === 0);
  }
  return { reply, result };
}

export function penultimateDuel(view, model, rng, infer) {
  if (!Number.isInteger(view.targetScore) || view.targetScore < 1 || view.targetScore > 6) return null;
  const rival = view.players.find(p => p.alive && p.id !== view.actor);
  const resolving = view.phase === 'chancellor';
  const baseCounts = [...CARD_COUNTS];
  for (const p of view.players) for (const rank of p.discard) baseCounts[rank]--;
  for (const rank of view.hand) baseCounts[rank]--;
  const reserveSlots = view.players.length === 2 ? 4 : 1;
  if (baseCounts.some(n => n < 0) || baseCounts.reduce((a,b) => a+b,0) !== reserveSlots + (resolving ? 1 : 2)) return null;

  const choices = resolving ? view.hand.map((kept,index) => ({
    action:{keep:index,order:[1-index]}, kept, value:0,
  })) : options(view, model);
  if (!choices.length) return null;
  if (choices.length === 1) return choices[0].action;
  const { reply, result } = replyEvaluator(view,rival.id,infer);
  const me = view.players[view.actor];
  const knownTop = view.knownDeck?.[0];
  const chancellor = new Map();
  let total = 0;
  for (let enemy = 0; enemy < 10; enemy++) {
    const chance = model.hands[rival.id][enemy];
    if (!chance || !baseCounts[enemy]) continue;
    const remaining = [...baseCounts];
    remaining[enemy]--;
    for (let next = 0; next < (resolving ? 1 : 10); next++) {
      if (!resolving && (!remaining[next] || (Number.isInteger(knownTop) && knownTop !== next))) continue;
      const weight = resolving || Number.isInteger(knownTop) ? chance : chance * remaining[next] / (reserveSlots + 1);
      const reserve = remaining.map((count,r) => (count - Number(!resolving && r === next)) / reserveSlots);
      total += weight;
      for (const choice of choices) {
        const { kept, action, card } = choice;
        if (resolving) {
          choice.value += weight * reply(-1,kept,enemy,view.hand[action.order[0]],reserve,false);
          continue;
        }
        let value;
        if (card === 1 && action.guess === enemy) value = result(kept,-1,me.spy,rival.spy);
        else if (card === 3 && action.target !== undefined && kept !== enemy) {
          value = result(kept > enemy ? kept : -1, enemy > kept ? enemy : -1, me.spy,rival.spy);
        } else if (card === 5) {
          const self = action.target === view.actor;
          value = result(self ? (kept === 9 ? -1 : next) : kept, self ? enemy : enemy === 9 ? -1 : next,
            me.spy || (self && kept === 0), rival.spy || (!self && enemy === 0));
        } else if (card === 6) {
          // The keeper observes the draw before choosing, but still does not see
          // the other hand. Pool all enemy possibilities for each observed draw.
          const keepValues = chancellor.get(choice) ?? Array.from({length:10}, () => [0,0]);
          chancellor.set(choice,keepValues);
          keepValues[next][0] += weight * reply(6,kept,enemy,next,reserve,false);
          keepValues[next][1] += weight * reply(6,next,enemy,kept,reserve,false);
          continue;
        } else if (card === 7 && action.target !== undefined) value = reply(card,enemy,kept,next,reserve,true);
        else {
          const seen = (card === 3 && action.target !== undefined) ||
            (view.exposedTo?.includes(rival.id) && view.hand[0] === kept && card !== kept);
          value = reply(card,kept,enemy,next,reserve,seen);
        }
        choice.equity += weight * value;
      }
    }
  }
  if (!total) return null;
  for (const [choice, byDraw] of chancellor) choice.equity = byDraw.reduce((sum, values) => sum + Math.max(...values),0);
  const score = choice => resolving ? choice.value : choice.equity;
  const best = Math.max(...choices.map(score));
  if (!Number.isFinite(best)) return null;
  const tied = choices.filter(choice => score(choice) >= best - 1e-10);
  return tied[Math.floor(rng() * tied.length)].action;
}
