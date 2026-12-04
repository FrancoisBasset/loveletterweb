import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, botView, drawCard, playCard } from '../dist/engine.js';
import { beliefs, decide } from '../dist/strategy.js';

function position(hands, deck = [1,3,4,5,8,2,7]) {
  const players = hands.map((_,id) => ({name: 'Siège ' + id, bot:true}));
  const s = createGame(players, {seed:420,startingPlayer:0});
  s.phase = 'play';
  s.players.forEach((p,i) => { p.hand = hands[i].slice(); });
  s.deck = deck.slice();
  return s;
}
function rng(seed) {
  return () => ((seed = (Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
}
function as(view, level='hard') { return decide(view,level,rng(714)); }

test('a private Priest sighting survives a distinct card played and leads to the right Guard call', () => {
  const s = position([[2,1],[9]], [2,1,4,6]);
  playCard(s,{index:0,target:1});
  drawCard(s);
  playCard(s,{index:1,target:0}); // the seen Princess must still be there
  drawCard(s);
  const view=botView(s);
  assert.equal(view.knownHands[1],9);
  for (const level of ['normal','hard']) {
    const a=as(view,level);
    assert.equal(view.hand[a.index],1);
    assert.equal(a.target,1);
    assert.equal(a.guess,9);
  }
});

test('a Prince replacement invalidates a Priest read, while a King remembers the card given', () => {
  const t=position([[2,1],[5],[6]], [0,1,2,7,3,8]);
  playCard(t,{index:0,target:2});
  drawCard(t); playCard(t,{index:0,target:2});
  drawCard(t); playCard(t,{index:0,target:0,guess:2});
  drawCard(t);
  const view=botView(t);
  assert.equal(view.knownHands[2],undefined);
  assert.ok(beliefs(view).hands[2].filter(p=>p>0).length>1);
  const k=position([[7,1],[9],[2]]);
  playCard(k,{index:0,target:1});
  assert.equal(k.players[0].knownHands[1],1);
  assert.equal(k.players[1].knownHands[0],9);
});

test('Baron risk is based on the retained card and a safe target', () => {
  for (const level of ['normal','hard']) {
    const poor=position([[3,2],[9],[8]]);
    poor.players[0].knownHands={1:9,2:8};
    assert.equal(as(botView(poor),level).index,1);
    const rich=position([[3,7],[6],[9]]);
    rich.players[0].knownHands={1:6,2:9};
    assert.deepEqual(as(botView(rich),level),{index:0,target:1});
  }
});

test('known Princess is a priority Prince target; King trades away the lower hand', () => {
  const s=position([[5,3],[9],[4]]);
  s.players[0].knownHands={1:9};
  for (const level of ['normal','hard']) assert.deepEqual(as(botView(s),level),{index:0,target:1});
  const k=position([[7,2],[9]],[]);
  k.players[0].knownHands={1:9};
  for (const level of ['normal','hard']) assert.deepEqual(as(botView(k),level),{index:0,target:1});
});

test('a final Prince can draw a known winning replacement for its own poor hand', () => {
  const s=position([[5,2],[7],[8]],[9]);
  s.players[0].knownHands={1:7,2:8};
  s.players[0].memory.deck={0:9};
  for (const level of ['normal','hard']) assert.deepEqual(as(botView(s),level),{index:0,target:0});
});

test('guard checks target protection, public counts, exclusions and the match leader', () => {
  const s=position([[1,1],[6],[5],[4]]);
  s.players[1].protected=true;
  s.players[3].score=s.targetScore-1;
  s.players[0].knownHands={1:6,2:5,3:4};
  for (const level of ['normal','hard']) {
    const a=as(botView(s),level);
    assert.equal(a.target,3);
    assert.equal(a.guess,4);
  }
  const v=botView(position([[1,1],[3],[5]]));
  v.excluded={1:[2,4,5,6,7,8,9],2:[0,2,3,4,6,7,8,9]};
  v.players[0].discard=[0,0];
  // A physical Espionne is also displayed in front of the owner. Display
  // copies must never remove additional cards from the probability model.
  v.players[0].tableCards=[0,0];
  const b=beliefs(v);
  assert.equal(b.hands[1][0],0);
  assert.equal(b.hands[1][7],0);
  for (const level of ['normal','hard']) {
    const a=as(v,level);
    assert.ok(a.target===1 ? a.guess===3 : a.guess===5);
  }
});

test('a voluntary Countess provides evidence while both forced combinations obey the rules', () => {
  const s=position([[8,4],[1],[6]]);
  playCard(s,{index:0});
  drawCard(s);
  const v=botView(s), soft=beliefs(v);
  assert.equal(v.knownHands[0],undefined);
  assert.ok(soft.hands[0][5]>0 && soft.hands[0][7]>0 && soft.hands[0][9]>0);
  assert.ok(v.weights[0][5]>v.weights[0][4]);
  for (const other of [5,7]) {
    const compulsory=botView(position([[other,8],[1],[6]]));
    for (const level of ['easy','normal','hard']) assert.equal(as(compulsory,level).index,1);
  }
});

test('priors and rank counting use each logical discard once including a displayed Spy', () => {
  const v=botView(position([[1,1],[3],[5]]));
  v.players[0].discard=[0];
  const original=beliefs(v);
  assert.ok(original.hands[1][0]>0);
  v.players[0].tableCards=[0];
  assert.deepEqual(beliefs(v).hands,original.hands);
  v.knownHands={2:0};
  assert.equal(beliefs(v).hands[1][0],0);
  v.excluded={1:[0,1,2,3,4,5,6,7,8]};
  assert.equal(beliefs(v).hands[1][9],1);
});

test('identical observations and seed yield identical choices under a complete hidden-card permutation', () => {
  for (const n of [2,4,6]) {
    for (let seed=0;seed<45;seed++) {
      const s=createGame(Array.from({length:n},(_,i)=>({name:String(i),bot:true})),{seed,startingPlayer:0});
      drawCard(s);
      const t=structuredClone(s);
      const hidden=[t.reserve,...t.publicRemoved,...t.deck,...t.players.slice(1).map(p=>p.hand[0])].reverse();
      t.reserve=hidden.pop();
      t.publicRemoved=t.publicRemoved.map(()=>hidden.shift());
      t.deck=t.deck.map(()=>hidden.pop());
      t.players.slice(1).forEach(p=>{p.hand=[hidden.shift()];});
      assert.deepEqual(botView(t),botView(s));
      for (const level of ['easy','normal','hard']) {
        assert.deepEqual(decide(botView(t),level,rng(seed)),decide(botView(s),level,rng(seed)));
      }
    }
  }
});

test('Guard varies equal legal guesses and avoids a certain Guard whenever a hit is possible elsewhere', () => {
  const v=botView(position([[1,1],[1],[2]]));
  v.knownHands={1:1};
  for (const level of ['normal','hard']) for (let seed=0;seed<20;seed++) {
    const action=decide(v,level,rng(seed));
    assert.equal(action.target,2);
    assert.notEqual(action.guess,1);
  }
  const certainGuard=botView(position([[1,1],[1]]));
  certainGuard.knownHands={1:1};
  for (const level of ['normal','hard']) {
    const ranks=new Set(Array.from({length:25},(_,i)=>decide(certainGuard,level,rng(i*10091)).guess));
    assert.ok(ranks.size>1);
    assert.ok(!ranks.has(1));
  }
});

test('Hard Chancellor can keep a tactical Guard and plan its return order', () => {
  const v=botView(position([[1,3,4],[9]],[3,2,8,1,5]));
  v.phase='chancellor';
  v.knownHands={1:9};
  const early=as(v);
  assert.equal(early.keep,0);
  // Five unreturned cards at two players: our next projected slot is index 5.
  assert.equal(v.hand[early.order[0]],4);
  v.deckCount=0;
  const late=as(v);
  assert.equal(v.hand[late.keep],4);
  assert.equal(v.hand[late.order[0]],1);
});

test('a publicly displayed Spy can be more valuable than a last-draw guard attempt', () => {
  const v=botView(position([[1,0],[1],[8]],[]));
  v.knownHands={1:1,2:8};
  v.players[2].protected=true;
  for (const level of ['normal','hard']) assert.equal(as(v,level).index,1);
});
