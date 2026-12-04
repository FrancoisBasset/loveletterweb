// Each notebook contains only facts that its owner could have recorded at the table.
export function newNotebook() {
  return { seats: {}, deck: {}, exposed: {}, draw: null, ties: [] };
}

function notebook(player) {
  return player.memory ??= newNotebook();
}

function belief(observer, seat) {
  const info = notebook(observer).seats[seat] || {};
  const exact = observer.knownHands[seat] ?? info.exact;
  return Number.isInteger(exact) ? { ...info, exact } : info;
}

function setBelief(observer, seat, info = {}) {
  delete observer.knownHands[seat];
  const positions = notebook(observer).seats;
  if (Object.keys(info).length && observer.id !== seat) positions[seat] = info;
  else delete positions[seat];
}

// A spectator can follow equal ranks after a tied Baron without seeing either card.
// Each group belongs to one observer. Older saved notebooks need no migration.
function linkedSeats(observer, seat) {
  return notebook(observer).ties?.find(group => group.includes(seat)) ?? [seat];
}

function unlink(observer, seat) {
  const mem = notebook(observer);
  const group = mem.ties?.find(group => group.includes(seat));
  if (!group) return;
  const rest = group.filter(id => id !== seat);
  mem.ties = mem.ties.filter(other => other !== group);
  if (rest.length > 1) mem.ties.push(rest);
}

function revealLinked(observer, seat, rank) {
  for (const id of linkedSeats(observer, seat)) setBelief(observer, id, { exact: rank });
}

export function forgetSeat(players, seat, publiclyDiscarded) {
  for (const observer of players) {
    if (Number.isInteger(publiclyDiscarded)) revealLinked(observer, seat, publiclyDiscarded);
    unlink(observer, seat);
    setBelief(observer, seat);
  }
  notebook(players[seat]).exposed = {};
}

export function seeHand(observer, subject, rank) {
  revealLinked(observer, subject.id, rank);
  observer.knownHands[subject.id] = rank;
  notebook(subject).exposed[observer.id] = rank;
}

function exclude(observer, seat, ranks) {
  if (observer.id === seat) return;
  for (const id of linkedSeats(observer, seat)) {
    const prior = belief(observer, id);
    if (!Number.isInteger(prior.exact)) {
      notebook(observer).seats[id] = { ...prior, excluded: [...new Set([...(prior.excluded || []), ...ranks])] };
    }
  }
}

export function guardMiss(players, seat, rank) {
  for (const observer of players) exclude(observer, seat, [rank]);
}

// Copies available outside the observer’s hand, visible discards, remembered
// deck positions and known hands other than the seats currently being inferred.
function availableCopies(players, observer, seats, cardCounts) {
  const left = [...cardCounts];
  for (const p of players) for (const rank of p.discard) left[rank]--;
  for (const rank of observer.hand) left[rank]--;
  for (const rank of Object.values(notebook(observer).deck)) left[rank]--;
  for (const p of players) {
    if (!p.alive || p.id === observer.id || seats.includes(p.id)) continue;
    const rank = belief(observer, p.id).exact;
    if (Number.isInteger(rank)) left[rank]--;
  }
  return left;
}

export function compared(players, actor, target, loser, revealed, cardCounts) {
  for (const observer of players) {
    if (loser !== null) {
      const winner = loser === actor ? target : actor;
      exclude(observer, winner, Array.from({ length: revealed + 1 }, (_, i) => i));
    } else if (observer.id !== actor && observer.id !== target) {
      const group = [...new Set([...linkedSeats(observer, actor), ...linkedSeats(observer, target)])];
      const mem = notebook(observer);
      mem.ties = (mem.ties || []).filter(old => !old.some(id => group.includes(id)));
      mem.ties.push(group);
      const infos = group.map(id => belief(observer, id));
      const known = infos.find(info => Number.isInteger(info.exact));
      if (known) revealLinked(observer, actor, known.exact);
      else {
        const left = availableCopies(players, observer, group, cardCounts);
        const blocked = infos.flatMap(info => info.excluded || []);
        left.forEach((copies, rank) => { if (copies < group.length) blocked.push(rank); });
        exclude(observer, actor, blocked);
      }
    }
  }
}

// A player sees the positions they placed under the deck and can count public draws.
// Never consult the actual deck to fill a gap in that player's notebook.
function takeTop(observer, count) {
  const mem = notebook(observer);
  const top = mem.deck[0];
  if (Object.keys(mem.deck).length) {
    const shifted = {};
    for (const [index, rank] of Object.entries(mem.deck)) {
      if (+index >= count) shifted[index - count] = rank;
    }
    mem.deck = shifted;
  }
  return top;
}

export function observeDraw(players, seat) {
  for (const observer of players) {
    const top = takeTop(observer, 1);
    if (observer.id === seat) continue;
    const prior = belief(observer, seat);
    notebook(observer).draw = { seat, prior, top };
    setBelief(observer, seat);
  }
}

export function observePlayed(players, seat, rank) {
  for (const observer of players) {
    const mem = notebook(observer);
    if (observer.id === seat) {
      for (const [viewer, seen] of Object.entries(mem.exposed)) {
        if (seen === rank) delete mem.exposed[viewer];
      }
      continue;
    }
    const draw = mem.draw;
    if (draw?.seat === seat) {
      const { prior, top } = draw;
      const playedDraw = (Number.isInteger(prior.exact) && prior.exact !== rank)
        || prior.excluded?.includes(rank) || top === rank;
      if (!playedDraw) {
        // A different known draw proves which old card was given up.
        if (Number.isInteger(top)) revealLinked(observer, seat, rank);
        unlink(observer, seat);
      }
      if (playedDraw) {
        setBelief(observer, seat, prior); // Even with identical copies, the retained rank equals the old one.
      } else if (Number.isInteger(top)) {
        setBelief(observer, seat, { exact: top });
      } else if (!Number.isInteger(prior.exact) && (prior.weights || prior.excluded?.length)) {
        // Either the old card or the new draw could remain. Old exclusions are now only clues.
        const weights = Array.from({ length: 10 }, (_, i) =>
          prior.excluded?.includes(i) ? 0.55 : 1 + ((prior.weights?.[i] ?? 1) - 1) * 0.5);
        setBelief(observer, seat, { weights });
      }
      mem.draw = null;
    }
    // A player holding the Countess cannot legally play a Prince or King.
    if (rank === 5 || rank === 7) exclude(observer, seat, [8]);
    if (rank === 8) {
      const info = belief(observer, seat);
      if (!Number.isInteger(info.exact)) {
        const weights = Array.from({ length: 10 }, (_, r) =>
          (info.weights?.[r] ?? 1) * (r === 5 || r === 7 ? 2.8 : 1));
        mem.seats[seat] = { ...info, weights };
      }
    }
  }
}

export function replaceFromDeck(players, seat, discarded) {
  forgetSeat(players, seat, discarded);
  for (const observer of players) {
    const top = takeTop(observer, 1);
    if (Number.isInteger(top)) setBelief(observer, seat, { exact: top });
  }
}

// The Chancellor can keep the old card or any of its draws. The chooser’s
// private decision never enters another notebook, including on a resumed turn.
export function chancellorDraw(players, seat, count, cardCounts) {
  for (const observer of players) {
    const mem = notebook(observer);
    const prior = belief(observer, seat);
    const draws = Array.from({ length: count }, (_, i) => mem.deck[i]);
    const known = draws.filter(Number.isInteger);
    if (Number.isInteger(prior.exact)) known.push(prior.exact);
    unlink(observer, seat);
    setBelief(observer, seat);
    if (observer.id !== seat && (known.length || prior.excluded?.length || prior.weights)) {
      const copies = availableCopies(players, observer, [seat], cardCounts);
      // Remembered draws were subtracted from the physical pool. Add them
      // back, since they are now possible choices in the Chancellor’s hand.
      for (const rank of draws) if (Number.isInteger(rank)) copies[rank]++;
      const observed = cardCounts.map(() => 0);
      for (const rank of known) observed[rank]++;
      const unknownPool = copies.reduce((sum, n, rank) => sum + Math.max(0, n - observed[rank]), 0);
      const unknownDraws = draws.filter(rank => !Number.isInteger(rank)).length;
      const weights = copies.map((n, rank) => {
        if (n <= 0) return 0;
        const oldWeight = !Number.isInteger(prior.exact) && !prior.excluded?.includes(rank)
          ? (prior.weights?.[rank] ?? 1) : 0;
        // A rank seen among the choices is evidence in proportion to its
        // rarity. Unseen alternatives keep positive weight whenever possible.
        return (observed[rank] * Math.max(1, unknownPool) +
          Math.max(0, n - observed[rank]) * (unknownDraws + oldWeight)) / n;
      });
      const excluded = weights.flatMap((weight, rank) => weight > 0 ? [] : [rank]);
      if (excluded.length === cardCounts.length - 1) setBelief(observer, seat, { exact: weights.findIndex(w => w > 0) });
      else if (excluded.length < cardCounts.length) {
        const scale = count + 1;
        setBelief(observer, seat, { excluded, weights: weights.map(w => w / scale) });
      }
    }
    takeTop(observer, count);
  }
  notebook(players[seat]).exposed = {};
}

export function chancellorReturn(player, firstPosition, ranks) {
  const mem = notebook(player);
  ranks.forEach((rank, i) => { mem.deck[firstPosition + i] = rank; });
}

export function swapBeliefs(players, first, second) {
  for (const observer of players) {
    const mem = notebook(observer);
    if (observer.id === first || observer.id === second) {
      // The recipient sees the incoming card and can identify its previous
      // holder’s Baron partners. Nobody else sees the card in this exchange.
      const other = observer.id === first ? second : first;
      revealLinked(observer, other, players[other].hand[0]);
      unlink(observer, other);
    } else if (mem.ties?.length) {
      mem.ties = mem.ties.map(group => group.map(id => id === first ? second : id === second ? first : id));
    }
    const a = belief(observer, first), b = belief(observer, second);
    setBelief(observer, first, b);
    setBelief(observer, second, a);
  }
  notebook(players[first]).exposed = {};
  notebook(players[second]).exposed = {};
}

export function learnedView(observer, players, cardCounts) {
  const mem = observer.memory || newNotebook();
  const knownHands = { ...observer.knownHands }, excluded = {}, weights = {};
  for (const [seat, info] of Object.entries(mem.seats)) {
    if (Number.isInteger(info.exact)) knownHands[seat] = info.exact;
    if (info.excluded?.length) excluded[seat] = [...info.excluded];
    if (info.weights) weights[seat] = [...info.weights];
  }
  const equalHands = (mem.ties || []).map(group => [...group]);
  if (players && cardCounts) {
    // A later visible discard or our own draw can leave too few copies to
    // fill a whole tied group, even when either seat alone could hold the rank.
    for (const group of equalHands) {
      const left = availableCopies(players, observer, group, cardCounts);
      const possible = left.flatMap((copies, rank) =>
        copies >= group.length && group.every(id =>
          !excluded[id]?.includes(rank) && (knownHands[id] === undefined || knownHands[id] === rank)) ? [rank] : []);
      if (possible.length === 1) {
        for (const id of group) knownHands[id] = possible[0];
      } else if (possible.length) {
        const blocked = left.flatMap((_, rank) => possible.includes(rank) ? [] : [rank]);
        for (const id of group) excluded[id] = [...blocked];
      }
    }
  }
  return { knownHands, excluded, weights, equalHands, knownDeck: { ...mem.deck },
    exposedTo: Object.keys(mem.exposed).map(Number) };
}

// Private disclosures are typed and addressed, including their historical copies.
export function receiptFor(secret, viewer) {
  if (!secret) return null;
  if (secret.viewer === viewer) {
    if (secret.kind === 'priest') return { viewer, kind: secret.kind, target: secret.target, card: secret.card };
    if (secret.kind === 'chancellorDraw') return { viewer, kind: secret.kind, cards: [...secret.cards] };
    if (secret.kind === 'chancellor') return { viewer, kind: secret.kind, card: secret.card, order: [...secret.order] };
    if (secret.kind === 'baron' || secret.kind === 'king') {
      return { viewer, kind: secret.kind, target: secret.target, card: secret.card, ownCard: secret.ownCard };
    }
  } else if (secret.target === viewer && (secret.kind === 'baron' || secret.kind === 'king')) {
    return { viewer, kind: secret.kind, target: secret.viewer, card: secret.ownCard, ownCard: secret.card };
  }
  return null;
}

const PUBLIC_EVENT_FIELDS = ['id', 'actor', 'type', 'text', 'card', 'target', 'guess', 'correct',
  'loser', 'revealed', 'discarded', 'eliminated', 'winners', 'spyWinner'];

function publicEvent(e) {
  if (!e) return null;
  const out = {};
  for (const key of PUBLIC_EVENT_FIELDS) {
    if (Object.hasOwn(e, key)) out[key] = Array.isArray(e[key]) ? [...e[key]] : e[key];
  }
  return out;
}

export function projectState(state, viewer) {
  if (!Number.isInteger(viewer) || !state.players[viewer]) throw new Error('Siège inconnu.');
  const result = state.roundResult;
  const showdown = result?.reason === 'deckEmpty';
  const roundResult = result ? {
    winners: [...result.winners], spyWinner: result.spyWinner, reason: result.reason,
    hands: result.hands.filter(h => showdown || h.player === viewer).map(({ player, card }) => ({ player, card })),
    tokens: result.tokens.map(({ player, amount }) => ({ player, amount })),
  } : null;
  return {
    viewer, round: state.round, targetScore: state.targetScore, phase: state.phase, current: state.current,
    players: state.players.map(p => ({
      id: p.id, name: p.name, bot: p.bot, difficulty: p.difficulty,
      hand: p.id === viewer || showdown ? [...p.hand] : Array(p.hand.length).fill(null),
      discard: [...p.discard], tableCards: [...p.tableCards], alive: p.alive,
      protected: p.protected, spy: p.spy, score: p.score,
    })),
    hasReserve: state.reserve != null,
    deck: Array(state.deck.length).fill(null), publicRemoved: Array(state.publicRemoved.length).fill(null),
    pending: state.pending ? { type: state.pending.type, player: state.pending.player } : null,
    lastPlayedCard: state.lastPlayedCard, lastDiscardCard: state.lastDiscardCard,
    lastAction: publicEvent(state.lastAction), lastEvent: publicEvent(state.lastEvent),
    privateInfo: receiptFor(state.privateInfo, viewer),
    history: (state.history || []).map(({ action, secret }) => {
      const publicPart = publicEvent(action);
      const privateInfo = receiptFor(secret, viewer);
      return privateInfo ? { ...publicPart, privateInfo } : publicPart;
    }),
    roundResult, gameWinners: [...state.gameWinners],
  };
}
