import { CARDS } from './engine.js';

function handmaidExpiry(before, after, scale) {
  if (before.round !== after.round || before.current === after.current || !['draw', 'play'].includes(after.phase)) return [];
  const owner = after.current;
  const previous = before.players[owner];
  const effectIndex = previous.tableCards.lastIndexOf(4);
  if (!previous.protected || after.players[owner].protected || effectIndex < 0) return [];
  return [{
    kind: 'handmaid', stage: 'travel', motion: 'handmaid-expiration',
    actor: owner, target: owner, fromZone: 'effect', effectIndex, destination: 'discard',
    card: 4, cards: [{ rank: 4, label: CARDS[4].name }], faceDown: false,
    title: 'Fin de la protection', text: `${previous.name} défausse sa Servante.`,
    travelDuration: scale(950), duration: scale(1800),
  }];
}

// Solo uses seat zero. Online receives only the cards disclosed to the viewing seat.
export function buildActionSequence(before, after, pace = 'calm', sourceIndex) {
  const scale = duration => pace === 'very-slow' ? Math.round(duration * 1.5) : duration;
  const expiry = handmaidExpiry(before, after, scale);
  if (before.phase !== 'play' || !after.lastAction) return expiry;
  const viewer = after.viewer ?? 0;
  const projected = Number.isInteger(after.viewer);
  const action = after.lastAction;
  const { actor, target, card } = action;
  const privateInfo = projected ? after.history?.findLast(e => e.id === action.id)?.privateInfo ?? after.privateInfo : after.privateInfo;
  const actorName = before.players[actor].name;
  const targetName = Number.isInteger(target) ? before.players[target].name : null;
  const hand = before.players[actor].hand;
  const playedIndex = projected && actor !== viewer ? 1 : Number.isInteger(sourceIndex) && hand[sourceIndex] === card
    ? sourceIndex : hand.indexOf(card);
  const retainedIndex = playedIndex === 0 ? 1 : 0;
  const name = rank => CARDS[rank].name;
  const frame = (kind, duration, title, text, cards, extra = {}) => ({
    kind, duration: scale(duration), actor, target: target ?? null, card, title, text, cards, ...extra,
  });
  const targeted = [1, 2, 3, 5, 7].includes(card);
  const onTable = card === 0 || card === 4;
  const frames = [frame('play', targeted ? 1080 : 1800, '', '', [{ rank: card, label: name(card) }], {
    stage: 'travel', motion: 'play', destination: onTable ? 'effect' : 'discard',
    ...(onTable ? { effectIndex: after.players[actor].tableCards.length - 1 } : {}),
    fromHandIndex: playedIndex, faceDown: actor !== viewer,
    travelDuration: targeted ? scale(900) : pace === 'very-slow' ? 1200 : 1000,
    ...(card === 6 ? { duration: pace === 'very-slow' ? 1400 : 1100 } : {}),
  })];
  if (action.type === 'noTarget') {
    frames.push(frame('outcome', 2100, 'Sans effet', 'Aucune cible disponible.', [], { stage: 'result' }));
    return frames.concat(expiry);
  }
  switch (card) {
    case 1: {
      frames.push(frame('guard', 1500, `${actorName} interroge ${targetName}`,
        '', [{ rank: action.guess, label: 'Carte annoncée' }],
        { stage: 'guess', speech: name(action.guess) }));
      if (action.correct) {
        frames.push(frame('guard', 1400, 'Bonne intuition !', `${targetName} révèle sa carte.`,
          [{ rank: action.guess, label: targetName }], { stage: 'reveal', revealIndex: 0 }));
      }
      const speech = action.correct ? 'Je l’ai !' : 'Je ne l’ai pas !';
      frames.push(frame('guard', 2300, action.correct ? `Le Garde élimine ${targetName}` : 'La carte est différente',
        action.correct ? '' : `${actorName} annonce ${name(action.guess)}. ${targetName} reste en lice.`,
        [{ rank: action.correct ? action.guess : 'back', label: targetName }],
        { stage: 'result', speech, loser: action.correct ? target : null }));
      break;
    }
    case 2:
    case 3: {
      const compare = card === 3;
      const kind = compare ? 'baron' : 'priest';
      const mayRead = actor === viewer || (compare && target === viewer);
      const cards = [];
      if (compare) {
        const own = projected ? (actor === viewer ? privateInfo?.ownCard : privateInfo?.card) : hand[retainedIndex];
        cards.push({owner:actor, handIndex:retainedIndex, label:actorName, rank:mayRead ? own ?? 'back' : 'back'});
      }
      const other = projected ? (target === viewer ? privateInfo?.ownCard : privateInfo?.card) : before.players[target].hand[0];
      cards.push({owner:target, handIndex:0, label:targetName, rank:mayRead ? other ?? 'back' : 'back'});

      // Rank is the face authorised for the reading. The public discard is
      // disclosed separately on exit so a spectator never sees the winning face.
      const travelDuration = scale(900);
      const outcome = compare ? {loser:action.loser, revealed:action.revealed} : {};
      frames.push(
        frame(kind, 900, '', '', cards, {
          tableReading:'enter', stage:'reading-enter', motion:'reading-enter', travelDuration,
        }),
        frame(kind, mayRead ? 0 : 950, '', '', cards, {
          tableReading:'hold', stage:compare ? 'compare' : 'reveal', ...(mayRead ? {awaitContinue:true} : {}),
        }),
        frame(kind, 900, '', '', cards, {
          tableReading:'exit', stage:'reading-exit', motion:'reading-exit', travelDuration, ...outcome,
        }),
      );
      break;
    }
    case 5: {
      const targetHandIndex = actor === target ? retainedIndex : 0;
      frames.push(frame('prince', 1200, targetName,
        actor === target ? `${actorName} se cible lui-même.` : `${actorName} cible ${targetName}.`, [], { stage: 'target' }));
      frames.push(frame('prince', 2150, '', '', [{ rank: action.discarded, label: name(action.discarded) }], {
        stage: 'travel', motion: 'forced-discard', destination: 'discard', actor: target, card: action.discarded,
        fromHandIndex: targetHandIndex, faceDown: target !== viewer, travelDuration: scale(1000),
      }));
      if (action.eliminated) {
        frames.push(frame('prince', 2550, `La Princesse élimine ${targetName}`, 'La Princesse a été défaussée.',
          [{ rank: 9, label: targetName }], { stage: 'result', loser: target }));
      } else {
        const source = before.deck.length ? 'deck' : 'reserve';
        const rank = target === viewer ? after.players[viewer].hand[0] : null;
        frames.push(frame('prince', 1600, `${targetName} reçoit une nouvelle carte`,
          source === 'deck' ? 'Depuis la pioche.' : 'Depuis la réserve.', [{ rank: rank ?? 'back', label: targetName }], {
            stage: 'draw', motion: 'replacement-draw', source, destination: 'hand', toHandIndex: targetHandIndex,
            travelDuration: scale(1050), ...(Number.isInteger(rank) ? { arrivalRank: rank } : {}),
          }));
      }
      if (action.discarded === 0 && after.players[target].alive) {
        frames.push(frame('prince', 1200, '', '', [{ rank: 0, label: name(0) }], {
          stage: 'travel', motion: 'effect-placement', fromZone: 'discard', actor: target, card: 0,
          fromHandIndex: null, faceDown: false, destination: 'effect',
          effectIndex: after.players[target].tableCards.length - 1, fallbackDiscardCard: 5, travelDuration: scale(900),
        }));
      }
      break;
    }
    case 7: {
      const received = actor === viewer || target === viewer ? after.players[viewer].hand[0] : null;
      frames.push(frame('king', 1650, 'Échange des cartes', `${actorName} et ${targetName}`,
        [{ rank: 'back', label: actorName }, { rank: 'back', label: targetName }], {
          stage: 'exchange', motion: 'king-exchange', actorHandIndex: retainedIndex, travelDuration: scale(1150),
          ...(Number.isInteger(received) ? { arrivalRank: received } : {}),
        }));
      if (Number.isInteger(received)) frames.push(frame('king', 2200, 'Votre nouvelle carte', '',
        [{ rank: received, label: 'Votre main' }], { stage: 'received' }));
      break;
    }
    case 9:
      frames.push(frame('outcome', 4000, `${actorName} est éliminé`, 'La Princesse a été jouée.',
        [{ rank: 9, label: actorName }], { stage: 'result', loser: actor }));
      break;
  }
  return frames.concat(expiry);
}
