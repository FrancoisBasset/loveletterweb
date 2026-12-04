import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, playCard, drawCard, resolveChancellor, projectState } from '../dist/engine.js';
import { buildActionSequence } from '../dist/action-sequence.js';

function scenario(hands, actor=0, deck=[0,1,2,3,4]) {
  const s=createGame(hands.map((_,i)=>({name:`Joueur ${i}`,bot:i!==0})),{startingPlayer:actor});
  s.players.forEach((p,i)=>{p.hand=[...hands[i]];p.discard=[];p.alive=true;});
  s.current=actor;s.phase='play';s.deck=[...deck];s.reserve=8;
  return s;
}
function run(s,action) {
  const before=structuredClone(s);playCard(s,action);
  return buildActionSequence(before,s);
}
const ranks=frames=>frames.flatMap(f=>f.cards.map(c=>c.rank));

test('final Guard action survives round scoring and reveals only a correct guess',()=>{
  const s=scenario([[1,8],[9]]);
  const frames=run(s,{index:0,target:1,guess:9});
  assert.equal(s.phase,'roundEnd');assert.equal(s.lastEvent.type,'roundEnd');assert.equal(s.lastAction.type,'guard');
  assert.deepEqual(frames.map(f=>f.stage), ['travel','guess','reveal','result']);
  assert.equal(frames[1].speech,'Princesse');
  assert.equal(frames[2].revealIndex,0);assert.equal(frames[2].loser,undefined);
  assert.equal(frames.at(-1).speech,'Je l’ai !');assert.equal(frames.at(-1).loser,1);
  assert.deepEqual(frames.at(-1).cards,[{rank:9,label:'Joueur 1'}]);
});
test('incorrect Guard guesses never expose the target hand',()=>{
  const frames=run(scenario([[8],[1,4],[9]],1),{index:0,target:2,guess:3});
  assert.deepEqual(frames.map(f=>f.stage), ['travel','guess','result']);
  assert.equal(frames.at(-1).speech,'Je ne l’ai pas !');
  assert.match(frames.at(-1).text,/annonce Baron/);
  assert.ok(!ranks(frames).includes(9));assert.equal(frames.at(-1).cards[0].rank,'back');
});
test('Priest lifts one card from its owner, waits for the reader, and returns it',()=>{
  const frames=run(scenario([[2,8],[9],[1]]),{index:0,target:1});
  assert.deepEqual(frames.map(f=>f.motion||f.stage),['play','reading-enter','reveal','reading-exit']);
  for(const f of frames.slice(1)) assert.deepEqual(f.cards,[{rank:9,owner:1,handIndex:0,label:'Joueur 1'}]);
  assert.deepEqual(frames.slice(1).map(f=>f.tableReading),['enter','hold','exit']);
  assert.equal(frames[2].awaitContinue,true);
  assert.equal(frames[2].duration,0);
});
test('Priest stays face down through all three phases for target and observers',()=>{
  for (const target of [0,2]) {
    const frames=run(scenario([[8],[2,4],[9]],1),{index:0,target});
    for (const f of frames.slice(1)) {
      assert.equal(f.cards[0].rank,'back');assert.equal(f.cards[0].owner,target);
      assert.equal(f.awaitContinue,undefined);assert.ok(f.duration>0);
    }
  }
});
test('Baron spectators only get the losing rank for the public return flight',()=>{
  const frames=run(scenario([[2],[3,8],[9]],1),{index:0,target:2});
  for (const f of frames.slice(1)) {
    assert.deepEqual(f.cards.map(({owner,handIndex,rank})=>[owner,handIndex,rank]),[[1,1,'back'],[2,0,'back']]);
    assert.equal(f.awaitContinue,undefined);
    if(f.tableReading!=='exit') assert.equal(f.revealed,undefined);
  }
  assert.equal(frames.at(-1).revealed,8);assert.equal(frames.at(-1).loser,1);
});
test('Baron participants can compare both cards before the loser is discarded',()=>{
  const frames=run(scenario([[4],[3,8],[9]],1),{index:0,target:0});
  assert.equal(frames[2].awaitContinue,true);assert.equal(frames[2].duration,0);
  assert.deepEqual(frames[2].cards.map(c=>c.rank),[8,4]);assert.equal(frames.at(-1).loser,0);
});
test('Baron tie sends both cards back and reveals no card publicly',()=>{
  const frames=run(scenario([[3,4],[4],[9]]),{index:0,target:1});
  assert.equal(frames.at(-1).loser,null);assert.equal(frames.at(-1).revealed,null);
});
test('with identical Barons, the comparison moves the slot the player kept',()=>{
  for (const index of [0,1]) {
    const before=scenario([[3,3],[2],[9]]), after=structuredClone(before);
    playCard(after,{index,target:1});
    const frames=buildActionSequence(before,after,'calm',index);
    assert.deepEqual(frames[2].cards.map(c=>[c.owner,c.rank,c.handIndex]),[[0,3,1-index],[1,2,0]]);
    assert.equal(frames.at(-1).loser,1);assert.equal(frames.at(-1).revealed,2);
  }
});
test('Prince discards publicly then draws to the vacated slot, revealing only to the recipient',()=>{
  const frames=run(scenario([[5,2],[4],[9]]),{index:0,target:0});
  assert.equal(frames[1].stage,'target');assert.match(frames[1].text,/lui-même/);
  assert.deepEqual(frames[1].cards,[]);
  assert.equal(frames[2].stage,'travel');assert.equal(frames[2].card,2);
  assert.equal(frames[3].stage,'draw');assert.equal(frames[3].arrivalRank,0);assert.equal(frames[3].toHandIndex,1);assert.equal(frames[3].motion,'replacement-draw');assert.equal(frames[3].cards[0].rank,0);assert.equal(frames[3].source,'deck');
});
test('Prince reserve draw is identified and Princess elimination never draws',()=>{
  const reserve=run(scenario([[5,2],[4],[9]],0,[]),{index:0,target:1});
  assert.equal(reserve.at(-1).source,'reserve');assert.equal(reserve.at(-1).arrivalRank,undefined);assert.equal(reserve.at(-1).cards[0].rank,'back');
  const princess=run(scenario([[5,2],[4],[9]]),{index:0,target:2});
  assert.equal(princess.at(-1).loser,2);assert.ok(princess.every(f=>f.stage!=='draw'));
});
test('King exchange always shows backs; only human received card is then revealed',()=>{
  const ai=run(scenario([[2],[7,4],[9]],1),{index:0,target:2});
  assert.equal(ai.at(-1).arrivalRank,undefined);assert.equal(ai.at(-1).motion,'king-exchange');
  assert.deepEqual(ai.at(-1).cards.map(c=>c.rank),['back','back']);assert.ok(!ranks(ai).includes(9));assert.ok(!ranks(ai).includes(4));
  const human=run(scenario([[2],[7,4],[9]],1),{index:0,target:0});
  assert.equal(human[1].arrivalRank,4);assert.equal(human[1].actorHandIndex,1);
  assert.deepEqual(human[1].cards.map(c=>c.rank),['back','back']);assert.equal(human[2].cards[0].rank,4);
});
test('draw and Chancellor resolution do not replay stale animations',()=>{
  const s=scenario([[4,8],[9],[1]]);run(s,{index:0});
  const before=structuredClone(s);drawCard(s);
  assert.equal(s.lastAction,null);assert.deepEqual(buildActionSequence(before,s),[]);
  const ch=scenario([[6,8],[9],[1]]);run(ch,{index:0});
  const resolving=structuredClone(ch);resolveChancellor(ch,{keep:0});
  assert.equal(ch.lastAction,null);assert.deepEqual(buildActionSequence(resolving,ch),[]);
});


test('the opening frame moves the human played card from its hand slot without an announcement',()=>{
  const frames=run(scenario([[8,4],[9],[2]]),{index:1});
  const travel=frames[0];
  assert.equal(travel.kind,'play');assert.equal(travel.stage,'travel');
  assert.equal(travel.fromHandIndex,1);assert.equal(travel.faceDown,false);
  assert.equal(travel.title,'');assert.equal(travel.text,'');
  assert.deepEqual(travel.cards,[{rank:4,label:'Servante'}]);
  assert.ok(!JSON.stringify(frames).includes('joue '));
});

test('the opening AI frame starts face down and contains only the card being played',()=>{
  const frames=run(scenario([[8],[9,4],[2]],1),{index:1});
  const travel=frames[0];
  assert.equal(travel.actor,1);assert.equal(travel.fromHandIndex,1);assert.equal(travel.faceDown,true);
  assert.deepEqual(travel.cards,[{rank:4,label:'Servante'}]);
  assert.ok(!ranks(frames).includes(9));
  assert.equal(travel.title,'');assert.equal(travel.text,'');
});

test('targeted card movements last close to a second and very slow preserves their reading intervals',()=>{
  for(const rank of [1,2,3,5,7]) {
    const s=scenario([[rank,4],[rank===5?0:9],[2]]),before=structuredClone(s);
    playCard(s,{index:0,target:1,guess:9});
    const calm=buildActionSequence(before,s),slow=buildActionSequence(before,s,'very-slow');
    assert.equal(calm[0].duration-calm[0].travelDuration,180,'The played card settles before attention moves to the target');
    assert.equal(slow.length,calm.length);
    calm.forEach((f,i)=>{
      assert.equal(slow[i].duration,Math.round(f.duration*1.5));
      if(f.travelDuration) {
        assert.ok(f.travelDuration>=850 && f.travelDuration<=1150);
        assert.ok(f.duration>=f.travelDuration);
        assert.equal(slow[i].travelDuration,Math.round(f.travelDuration*1.5));
        assert.deepEqual({...slow[i],duration:f.duration,travelDuration:f.travelDuration},f);
      } else assert.deepEqual({...slow[i],duration:f.duration},f);
    });
  }
});

test('announcements, revelations and public results get separate reading time',()=>{
  const guard=run(scenario([[1,6],[9],[2]]),{index:0,target:1,guess:9});
  assert.ok(guard.find(f=>f.stage==='guess').duration>=1500);
  assert.ok(guard.find(f=>f.stage==='reveal').duration>=1400);
  const priest=run(scenario([[2],[2,6],[9]],1),{index:0,target:2});
  const baron=run(scenario([[2],[3,6],[9]],1),{index:0,target:2});
  const prince=run(scenario([[5,6],[9],[2]]),{index:0,target:1});
  const king=run(scenario([[7,6],[9],[2]]),{index:0,target:1});
  for(const frames of [priest,baron]) {
    const hold=frames.find(f=>f.tableReading==='hold');
    assert.ok(hold.duration>0);assert.ok(!hold.awaitContinue);
  }
  for(const frames of [guard,prince,king]) {
    const result=frames.at(-1);
    assert.ok(result.duration>=2100 && result.duration<=2550,`${result.kind} leaves time to register its result`);
    assert.ok(!result.awaitContinue);
  }
});

test('Handmaid and Spy land in front of their owner, while other played cards land in the discard',()=>{
  for(const actor of [0,1]) for(const rank of [0,4,6,8]) {
    const hands=actor===0?[[2,rank],[9],[1]]:[[9],[2,rank],[1]];
    const s=scenario(hands,actor),before=structuredClone(s);
    playCard(s,{index:1});
    const [travel]=buildActionSequence(before,s);
    assert.equal(travel.destination,[0,4].includes(rank)?'effect':'discard');
    assert.equal(travel.motion,'play');assert.equal(travel.actor,actor);
    assert.equal(travel.card,rank);assert.equal(travel.fromHandIndex,1);
  }
});

test('Prince discard starts from the targeted hand, reveals only its discarded card, and lands before drawing',()=>{
  for(const actor of [0,1]) for(const target of [0,1,2]) {
    const hands=[[2],[4],[9]];hands[actor]=[5,3];
    const s=scenario(hands,actor),before=structuredClone(s);
    playCard(s,{index:0,target});
    const frames=buildActionSequence(before,s);
    const travel=frames.find(f=>f.motion==='forced-discard');
    assert.equal(travel.actor,target);assert.equal(travel.target,target);
    assert.equal(travel.destination,'discard');assert.equal(travel.stage,'travel');
    assert.equal(travel.fromHandIndex,target===actor?1:0);
    assert.equal(travel.card,target===actor?3:hands[target][0]);
    assert.equal(travel.faceDown,target!==0);
    assert.deepEqual(travel.cards,[{rank:travel.card,label:travel.card===2?'Prêtre':travel.card===3?'Baron':travel.card===4?'Servante':'Princesse'}]);
    assert.ok(travel.duration>travel.travelDuration,'The discarded card is readable before the draw');
    assert.equal(frames[frames.indexOf(travel)-1].stage,'target');
    assert.equal(frames[frames.indexOf(travel)+1].stage,travel.card===9?'result':'draw');
    assert.equal(travel.title,'');assert.equal(travel.text,'');
  }
});

test('self-targeted Prince discards the other original slot including identical cards',()=>{
  for(const hand of [[5,2],[2,5],[5,5]]) for(const index of hand.map((_,i)=>i).filter(i=>hand[i]===5)) {
    const s=scenario([hand,[4],[9]]),before=structuredClone(s);
    playCard(s,{index,target:0});
    const frames=buildActionSequence(before,s,'calm',index);
    assert.equal(frames[0].fromHandIndex,index);
    const discard=frames.find(f=>f.motion==='forced-discard');
    assert.equal(discard.fromHandIndex,1-index);assert.equal(discard.card,hand[1-index]);
  }
});

test('forced Spy and Handmaid discards still travel to the discard instead of activating their played-card destination',()=>{
  for(const rank of [0,4]) {
    const frames=run(scenario([[5,2],[rank],[9]]),{index:0,target:1});
    const discard=frames.find(f=>f.motion==='forced-discard');
    assert.equal(discard.card,rank);assert.equal(discard.destination,'discard');
  }
});

test('a uniquely active forced Spy moves from the discard to its owner after replacement',()=>{
  for(const pace of ['calm','very-slow']) {
    const s=scenario([[5,2],[0],[9]]),before=structuredClone(s);
    playCard(s,{index:0,target:1});
    const frames=buildActionSequence(before,s,pace);
    assert.deepEqual(frames.map(f=>f.motion||f.stage),['play','target','forced-discard','replacement-draw','effect-placement']);
    const placement=frames.at(-1);
    assert.equal(placement.stage,'travel');assert.equal(placement.fromZone,'discard');
    assert.equal(placement.actor,1);assert.equal(placement.target,1);
    assert.equal(placement.card,0);assert.equal(placement.fromHandIndex,null);
    assert.equal(placement.faceDown,false);assert.equal(placement.destination,'effect');
    assert.equal(placement.fallbackDiscardCard,5);
    assert.ok(placement.duration>=placement.travelDuration);
  }
});

test('a contested forced Spy also moves from the discard to its owner',()=>{
  const s=scenario([[5,2],[0],[9]]);s.players[2].spy=true;
  const frames=run(s,{index:0,target:1});
  assert.equal(frames.at(-1).motion,'effect-placement');
  assert.equal(frames.at(-1).actor,1);assert.equal(frames.at(-1).effectIndex,0);
});

test('a duplicate played effect targets its own new slot',()=>{
  for(const rank of [0,4]) {
    const s=scenario([[rank,8],[9],[1]]);s.players[0].tableCards=[rank];
    const frames=run(s,{index:0});
    assert.equal(frames[0].destination,'effect');assert.equal(frames[0].effectIndex,1);
    assert.deepEqual(s.players[0].tableCards,[rank,rank]);
  }
});

test('a self-targeted forced Spy is transferred to the same owner from the discard',()=>{
  const frames=run(scenario([[0,5],[4],[9]]),{index:1,target:0});
  const forced=frames.find(f=>f.motion==='forced-discard'),placement=frames.at(-1);
  assert.equal(forced.fromHandIndex,0);assert.equal(forced.destination,'discard');
  assert.equal(placement.motion,'effect-placement');assert.equal(placement.actor,0);
  assert.equal(placement.fromZone,'discard');assert.equal(placement.fromHandIndex,null);
});

test('unavailable targets allow time to see the card arrive, then clear automatically',()=>{
  for(const card of [1,2,3,7]) {
    const s=scenario([[card,4],[9],[2]]);s.players[1].protected=true;s.players[2].protected=true;
    const frames=run(s,{index:0});
    assert.ok(frames[0].travelDuration>=850);assert.equal(frames[1].stage,'result');
    assert.ok(frames.every(f=>!f.awaitContinue));
    assert.deepEqual(frames[1].cards,[]);
  }
});

test('private frames respect each online seat even on a final showdown',()=>{
  for(const card of [2,3,5,7]) {
    const state=scenario([[3],[card,6],[9]],1,[8]);
    const origins=state.players.map((_,viewer)=>projectState(state,viewer));
    playCard(state,{index:0,target:0});
    for(const viewer of [0,1,2]) {
      const frames=buildActionSequence(origins[viewer],projectState(state,viewer));
      const target=viewer===0, actor=viewer===1;
      const effect=(card===2||card===3)?frames.find(f=>f.tableReading==='hold'):frames[1];
      if(card===2) {
        assert.equal(effect.cards[0].rank,actor?3:'back');
        assert.equal(!!effect.awaitContinue,actor);
      }
      if(card===3) {
        assert.deepEqual(effect.cards.map(c=>c.rank),target||actor?[6,3]:['back','back']);
        assert.equal(!!effect.awaitContinue,target||actor);
      }
      if(card===5) {
        const draw=frames.find(f=>f.motion==='replacement-draw');
        assert.equal(draw.arrivalRank,target?8:undefined);
        assert.equal(draw.cards[0].rank,target?8:'back');
      }
      if(card===7) {
        assert.deepEqual(effect.cards.map(c=>c.rank),['back','back']);
        assert.equal(effect.arrivalRank,target?6:actor?3:undefined);
        assert.equal(frames.some(f=>f.stage==='received'),target||actor);
      }
    }
  }
});

test('only the incoming player’s Handmaid travels from its original slot, after the effect',()=>{
  const state=scenario([[1,5],[9],[7]]);
  state.players[1].tableCards=[0,4];state.players[1].protected=true;
  state.players[2].tableCards=[4];state.players[2].protected=true;
  const before=structuredClone(state);playCard(state,{index:0});
  for(const viewer of [0,1,2]){
    const frames=buildActionSequence(projectState(before,viewer),projectState(state,viewer));
    assert.deepEqual(frames.map(f=>f.motion||f.stage),['play','result','handmaid-expiration']);
    const expiry=frames.at(-1);
    assert.equal(expiry.actor,1);assert.equal(expiry.effectIndex,1);
    assert.equal(expiry.fromZone,'effect');assert.equal(expiry.destination,'discard');
    assert.equal(expiry.card,4);assert.equal(expiry.faceDown,false);
    assert.ok(expiry.travelDuration>=850 && expiry.travelDuration<=1150);
  }
});

test('Chancellor confirmation can end protection without replaying its played card',()=>{
  const state=scenario([[6,7],[8],[9]]);
  state.players[1].tableCards=[4,0];state.players[1].protected=true;
  const played=run(state,{index:0});
  assert.deepEqual(played.map(f=>f.motion),['play']);
  const before=structuredClone(state);
  resolveChancellor(state,{keep:0});
  const frames=buildActionSequence(before,state);
  assert.deepEqual(frames.map(f=>f.motion),['handmaid-expiration']);
  assert.equal(frames[0].actor,1);assert.equal(frames[0].effectIndex,0);
});
