// Reference decisions from release 11 (e42d8be). Only the random tie-break is injected.
import { CARD_COUNTS } from '../dist/engine.js';
const TARGETED = new Set([1, 2, 3, 5, 7]);

function unknownDistribution(view) {
  const counts = [...CARD_COUNTS];
  for (const card of view.removed) counts[card]--;
  for (const p of view.players) for (const card of p.discard) counts[card]--;
  for (const card of view.hand) counts[card]--;
  return counts.map(n => Math.max(0, n));
}
function chooseBotPlay(view, rng) {
  const counts = unknownDistribution(view);
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  const candidates = [];
  for (const index of view.legal) {
    const rank = view.hand[index];
    const held = view.hand[index === 0 ? 1 : 0];
    const targets = TARGETED.has(rank)
      ? view.players.filter(p => p.alive && (p.id === view.actor ? rank === 5 : !p.protected)).map(p => p.id)
      : [];
    const targetsOrNone = targets.length ? targets : [undefined];
    for (const target of targetsOrNone) {
      let utility = held * 1.15;
      let guess;
      const known = target === view.actor ? held : view.knownHands[target];
      if (rank === 9) utility -= 1000;
      if (rank === 0 && !view.players[view.actor].spy) utility += 2.6;
      if (rank === 4) utility += held >= 7 ? 4 : 2.2;
      if (rank === 6 && view.deckCount > 0) utility += Math.max(2, 7 - held) * 0.75;
      if (target !== undefined) {
        if (rank === 1) {
          if (known !== undefined && known !== 1) { guess = known; utility += 14; }
          else {
            guess = 0;
            for (let r = 2; r <= 9; r++) if (counts[r] > counts[guess]) guess = r;
            utility += known === 1 ? -2 : counts[guess] / total * 8;
          }
        }
        if (rank === 2) utility += known === undefined ? 2.3 : 0;
        if (rank === 3) {
          if (known !== undefined) utility += held > known ? 12 : held < known ? -30 : 0;
          else {
            const lower = counts.slice(0, held).reduce((a, b) => a + b, 0) / total;
            const higher = counts.slice(held + 1).reduce((a, b) => a + b, 0) / total;
            utility += lower * 8 - higher * 14;
          }
        }
        if (rank === 5) {
          if (target === view.actor) utility += held === 9 ? -1000 : (4.5 - held) * 1.6;
          else utility += known === 9 ? 18 : known !== undefined ? (known - 4) * 0.7 : 0.6;
        }
        if (rank === 7) utility += ((known ?? 4.5) - held) * 1.25;
      }
      candidates.push({ index, target, guess, utility });
    }
  }
  const bestScore = Math.max(...candidates.map(c => c.utility));
  const best = candidates.filter(c => Math.abs(c.utility - bestScore) < 0.00001);
  return best[Math.floor(rng() * best.length)];
}

export function legacyDecide(view, rng = Math.random) {
  if (view.phase === 'chancellor') {
    const highest = Math.max(...view.hand);
    const keep = view.hand.indexOf(highest);
    const order = view.hand.map((_, i) => i).filter(i => i !== keep).sort((a,b) => view.hand[a] - view.hand[b]);
    return { keep, order };
  }
  return chooseBotPlay(view, rng);
}
