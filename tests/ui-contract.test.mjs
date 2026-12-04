import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as engine from '../dist/engine.js';
import { buildActionSequence } from '../dist/action-sequence.js';

// Public UI actions run with a deterministic clock and minimal DOM boundary.
const source=fs.readFileSync(new URL('../dist/app.js',import.meta.url),'utf8')
  .replace(/^import .*?from '\.\/engine\.js';\n/,'const { CARDS, createGame, drawCard, playCard, resolveChancellor, nextRound, legalCardIndexes, validTargets, botAction } = ENGINE;\n')
  .replace("import { buildActionSequence } from './action-sequence.js';",'const { buildActionSequence } = SEQUENCES;');
function harness(initial,{motionDOM=false,reducedMotion=false}={}) {
  const records=new Map(),timers=new Map(),listeners=new Map(),windowListeners=new Map(),animations=[],queries=[];let id=0,now=0;
  records.set('loveletter-2019-v1',JSON.stringify(initial?.schema===1?initial:{schema:1,settings:{sound:false,voice:false},startingPlayer:'0'}));
  const app={innerHTML:''};
  const dialog={innerHTML:'',open:false,showModal(){this.open=true;},close(){this.open=false;},addEventListener(){},querySelector(){return null;}};
  const readingControl={dataset:{action:'continue-effect'},focus(){document.activeElement=this;}};
  const toast={textContent:'',classList:{add(){},remove(){}}};
  function animate(kind,keyframes,options) {
    let elapsed=0,started=now,running=true;
    const animation={kind,keyframes,options,cancelled:false,
      get currentTime(){return Math.min(options.duration,elapsed+(running?now-started:0));},
      set currentTime(value){elapsed=value;started=now;},
      get playState(){return this.cancelled?'idle':running?'running':'paused';},
      pause(){elapsed=this.currentTime;running=false;},
      play(){started=now;running=true;},
      cancel(){this.pause();this.cancelled=true;}};
    animations.push(animation);return animation;
  }
  const flight={style:{},animate:(frames,options)=>animate('move',frames,options),querySelector(selector){return {animate:(frames,options)=>animate(selector,frames,options)};}};
  const rect=value=>({getBoundingClientRect:()=>value});
  const document={hidden:false,documentElement:{dataset:{}},querySelector(selector){
    queries.push(selector);
    const standard={'#app':app,'#dialog':dialog,'#toast':toast}[selector];if(standard)return standard;
    if(selector==='[data-action="continue-effect"]' && app.innerHTML.includes('data-action="continue-effect"'))return readingControl;
    if(!motionDOM||!app.innerHTML.includes('class="card-flight'))return undefined;
    if(/^\.card-flight(?:\[data-flight-index="[01]"\])?$/.test(selector))return flight;
    if(selector==='.draw-pile')return rect({left:215,top:240,width:96,height:135});
    if(selector==='.reserve-card img')return rect({left:135,top:245,width:58,height:82});
    if(selector.startsWith('.active-effects[data-effect-owner='))return rect({left:180,top:510,width:48,height:67.5});
    if(selector==='.discard-slot')return rect({left:320,top:240,width:96,height:135});
    if(selector==='.game')return rect({left:20,top:20,width:800,height:600});
    const opponent=selector.match(/data-player="(\d+)"/);
    if(opponent&&selector.endsWith(' img'))return rect({left:60+160*Number(opponent[1]),top:75,width:44,height:62});
    if(selector.startsWith('.reading-card['))return rect({left:250+160*Number(selector.match(/data-owner="(\d+)"/)[1]),top:180,width:130,height:182});
    if(selector.endsWith(' img'))return rect({left:80,top:400,width:120,height:168.75});
  },addEventListener(name,fn){listeners.set(name,fn);}};
  const context=vm.createContext({ENGINE:engine,SEQUENCES:{buildActionSequence},document,Date:{now:()=>now},window:{addEventListener(name,fn){windowListeners.set(name,fn);},matchMedia(query){return {matches:query==='(prefers-reduced-motion: reduce)'&&reducedMotion};}},localStorage:{getItem(k){return records.get(k)||null;},setItem(k,v){records.set(k,v);}},fetch:async()=>({json:async()=>({M:['Louis'],F:['Louise']})}),setTimeout(fn,delay=0){timers.set(++id,{fn,at:now+delay});return id;},clearTimeout(id){timers.delete(id);},console});
  vm.runInContext(source+`\nglobalThis.controller={setNetwork:(game,session)=>{client=session;screen='game';latestOnlineGame=game;syncBoard(!state);render();},setState:s=>{cancelSequence();state=s;screen='game';selected=null;guardTarget=null;render();},getState:()=>state,getSequence:()=>sequence,getSelected:()=>selected,getRemaining:()=>frameRemaining,getPaused:()=>sequencePaused,act:(action,extra={})=>handleAction({target:{closest:()=>({disabled:false,dataset:{action,...extra}})}})};`,context);
  if(initial?.players)context.controller.setState(structuredClone(initial));
  function tick(ms) {
    const end=now+ms;let limit=10000;
    while(limit--) {
      const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next)break;
      const [key,t]=next;timers.delete(key);now=t.at;t.fn();
    }
    if(limit<=0)throw new Error('Timer loop');now=end;
  }
  function finishSequence() {
    let limit=100;
    while(context.controller.getSequence()&&limit--) {
      const frame=currentFrame();
      if(frame.awaitContinue) {
        assert.match(app.innerHTML,/data-action="continue-effect"/,'A private read must offer a way to continue');
        context.controller.act('continue-effect');
      } else {
        const next=[...timers.values()].sort((a,b)=>a.at-b.at)[0];
        assert.ok(next,'A timed frame must advance');tick(next.at-now);
      }
    }
    assert.ok(limit>0,'Sequence terminates');
  }
  function currentFrame() {
    const sequence=context.controller.getSequence();
    return sequence?.frames[sequence.index];
  }
  function advanceFrame() {
    const frame=currentFrame();assert.ok(frame,'An action must be in progress');
    if(frame.awaitContinue)context.controller.act('continue-effect');
    else tick(context.controller.getRemaining());
    assert.notEqual(currentFrame(),frame,'The next frame must be displayed');
  }
  return {app,dialog,records,timers,document,animations,queries,controller:context.controller,tick,finishSequence,currentFrame,advanceFrame,
    activeAnimations(){return animations.filter(a=>!a.cancelled);},
    resize(){windowListeners.get('resize')?.();},
    nextTimer(){const next=[...timers.values()].sort((a,b)=>a.at-b.at)[0];assert.ok(next);tick(next.at-now);},
    input(dataset,value){listeners.get('input')({target:{dataset,value}});},
    visibility(hidden){document.hidden=hidden;listeners.get('visibilitychange')();}};
}
function fixture(hands=[[2,8],[9],[1]],actor=0,deck=[0,1,3,4,5,6]) {
  const s=engine.createGame(hands.map((_,i)=>({name:`Player ${i}`,bot:i>0})),{startingPlayer:actor});
  s.players.forEach((p,i)=>{p.hand=[...hands[i]];});s.phase='play';s.deck=[...deck];return s;
}
function play(h,index,rank,target) {
  h.controller.act('select-card',{index:String(index),rank:String(rank)});
  if(target!==undefined)h.controller.act('target',{player:String(target)});
}

test('legacy and invalid card editions open with the classic artwork',()=>{
  for(const settings of [{},{cardEdition:'obsolete'}]) {
    const h=harness({schema:1,settings});
    assert.match(h.app.innerHTML,/<option value="classic" selected>Classique<\/option>/);
    assert.match(h.app.innerHTML,/src="\.\/assets\/princess\.webp"/);
    assert.doesNotMatch(h.app.innerHTML,/src="[^"]*chochodile-/);
  }
});

test('Chochodile switches visible cards in place, survives reopening and preserves hidden hands',()=>{
  const h=harness(fixture([[2,8],[9],[1]]));
  const game=h.controller.getState(),faces=[{dataset:{cardFace:'2'}},{dataset:{cardFace:'8'}}];
  const controls=[{value:'classic'}];
  h.document.querySelectorAll=selector=>{
    if(selector==='img[data-card-face]')return faces;
    if(selector==='select[data-field="card-edition"]')return controls;
    throw new Error('Unexpected deck update selector: '+selector);
  };
  h.controller.act('settings');
  assert.match(h.dialog.innerHTML,/data-field="card-edition"/);
  h.input({field:'card-edition'},'chochodile');
  assert.deepEqual(faces.map(face=>face.src),['./assets/chochodile-priest.webp?v=2','./assets/chochodile-countess.webp?v=2']);
  assert.equal(controls[0].value,'chochodile');
  h.controller.act('close-dialog');
  assert.equal(h.controller.getState(),game);
  const hidden=[...h.app.innerHTML.matchAll(/<img class="card-back"[^>]+>/g)];
  assert.equal(hidden.length,2);
  for(const [img] of hidden) {
    assert.match(img,/src="\.\/assets\/back\.webp"/);
    assert.doesNotMatch(img,/data-card-face|chochodile-/);
  }
  const saved=JSON.parse(h.records.get('loveletter-2019-v1'));
  const reopened=harness(saved);
  assert.match(reopened.app.innerHTML,/<option value="chochodile" selected>Chochodile<\/option>/);
  reopened.controller.act('rules');
  const roleFiles=['spy','guard','priest','baron','handmaid','prince','chancellor','king','countess','princess'];
  const roleFaces=[...reopened.dialog.innerHTML.matchAll(/src="\.\/assets\/chochodile-([a-z]+)\.webp\?v=2"/g)];
  assert.deepEqual(roleFaces.map(match=>match[1]),roleFiles);
  h.input({field:'card-edition'},'classic');
  assert.deepEqual(faces.map(face=>face.src),['./assets/priest.webp','./assets/countess.webp']);
});

test('table view defaults to 2D, survives reopening and switches during a paused solo action',()=>{
  const storageKey='loveletter-2019-v1';
  const h=harness(fixture([[5,6],[2],[1]]),{motionDOM:true});
  assert.equal(h.document.documentElement.dataset.tableView,'2d');
  play(h,0,5,1);
  h.tick(230);
  h.controller.act('toggle-sequence-pause');
  const frame=h.currentFrame(), remaining=h.controller.getRemaining();
  h.controller.act('toggle-table-view');
  assert.equal(h.document.documentElement.dataset.tableView,'3d');
  assert.equal(h.currentFrame(),frame);
  assert.equal(h.controller.getPaused(),true);
  assert.equal(h.controller.getRemaining(),remaining);
  assert.match(h.app.innerHTML,/aria-label="Table 3D" aria-pressed="true"/);
  h.tick(5000);
  assert.equal(h.currentFrame(),frame);
  const saved=JSON.parse(h.records.get(storageKey));
  assert.equal(harness(saved).document.documentElement.dataset.tableView,'3d');
  assert.equal(harness({...saved,settings:{...saved.settings,tableView:'invalid'}}).document.documentElement.dataset.tableView,'2d');
  h.controller.act('toggle-table-view');
  h.controller.act('toggle-sequence-pause');
  h.finishSequence();
  assert.equal(h.controller.getState().current,1);
  assert.equal(JSON.parse(h.records.get(storageKey)).settings.tableView,'2d');
});

test('Guard guesses use the help card, disallow Guard and can be cancelled without playing',()=>{
  const h=harness(fixture([[1,8],[9],[2]]));play(h,0,1,1);
  assert.equal(h.dialog.open,false);assert.match(h.app.innerHTML,/help-card is-guessing/);
  assert.match(h.app.innerHTML,/data-action="guess" data-rank="1" disabled/);
  h.controller.act('guess',{rank:'1'});assert.equal(h.controller.getSequence(),null);
  h.controller.act('cancel-guess');assert.doesNotMatch(h.app.innerHTML,/help-card is-guessing/);
  assert.equal(h.controller.getSelected(),0);assert.equal(h.controller.getState().phase,'play');
  h.controller.act('target',{player:'1'});h.controller.act('guess',{rank:'9'});
  assert.ok(h.controller.getSequence());assert.equal(h.controller.getState().players[1].alive,true);
  h.advanceFrame();assert.equal(h.currentFrame().stage,'guess');
  h.tick(1499);assert.equal(h.currentFrame().stage,'guess');
  h.tick(h.currentFrame().duration-1499);assert.equal(h.currentFrame().stage,'reveal');
  assert.match(h.app.innerHTML,/hand-slot is-turning[^>]*><img[^>]*princess\.webp/);
  assert.doesNotMatch(h.app.innerHTML,/is-eliminating/);
  h.tick(1399);assert.equal(h.currentFrame().stage,'reveal');
  h.tick(h.currentFrame().duration-1399);assert.equal(h.currentFrame().stage,'result');
  h.tick(2099);assert.equal(h.currentFrame()?.stage,'result');
  assert.match(h.app.innerHTML,/is-eliminating/);assert.equal(h.controller.getState().players[1].alive,true);
  h.finishSequence();assert.equal(h.controller.getState().players[1].alive,false);assert.equal(h.controller.getState().current,2);
});

test('Chancellor plays on the first click and opens the mandatory choice after card travel',()=>{
  const h=harness(fixture([[6,7],[9],[1]],0,[8,1,4,0]));play(h,0,6);
  assert.ok(h.controller.getSequence());assert.doesNotMatch(h.app.innerHTML,/data-action="play-selected"/);
  assert.equal(h.controller.getRemaining(),1100);
  h.tick(1099);assert.equal(h.controller.getState().phase,'play');h.tick(1);
  assert.equal(h.controller.getState().phase,'chancellor');assert.match(h.app.innerHTML,/chancellor-panel/);
  h.controller.act('chancellor-keep',{index:'1'});h.controller.act('chancellor-swap');h.controller.act('chancellor-confirm');
  assert.deepEqual([...h.controller.getState().players[0].hand],[8]);assert.equal(h.controller.getState().current,1);
});

for(const rank of [0,4]) test(`${engine.CARDS[rank].name} is shown as an active effect card after immediate play`,()=>{
  const h=harness(fixture([[rank,8],[9],[1]]));play(h,0,rank);h.finishSequence();
  assert.equal(h.controller.getState().players[0][rank===0?'spy':'protected'],true);
  assert.match(h.app.innerHTML,new RegExp(`class="effect-card"[^>]+${rank===0?'spy':'handmaid'}\\.webp`));
  assert.doesNotMatch(h.app.innerHTML,/class="badge (protected|spy)"|discard-row|human-discards/);
});

test('a second Spy owner keeps both cards visible without removing an active Handmaid',()=>{
  const s=fixture([[0,8],[9],[1]]);
  s.players[1].spy=true;s.players[1].tableCards=[0];s.players[1].discard=[0];
  s.players[2].protected=true;s.players[2].tableCards=[4];s.players[2].discard=[4];
  const h=harness(s);play(h,0,0);h.finishSequence();
  assert.equal((h.app.innerHTML.match(/class="effect-card"[^>]+spy\.webp/g)||[]).length,2);
  assert.equal((h.app.innerHTML.match(/alt="Espionne : bonus disputé"/g)||[]).length,2);
  assert.match(h.app.innerHTML,/class="effect-card"[^>]+handmaid\.webp[^>]+alt="Servante : protection active"/);
  assert.equal(h.controller.getState().players[2].protected,true);
});

test('the next player’s Handmaid moves to the discard while their Spy and the other protection stay in place',()=>{
  const s=fixture([[0,8],[9],[1]]);
  s.players[1].protected=true;s.players[1].spy=true;s.players[1].tableCards=[0,4];s.players[1].discard=[0,4];
  s.players[2].protected=true;s.players[2].tableCards=[4];s.players[2].discard=[4];
  const h=harness(s,{motionDOM:true});play(h,0,0);
  assert.equal((h.app.innerHTML.match(/alt="Servante : protection active"/g)||[]).length,2);
  h.advanceFrame();
  assert.equal(h.currentFrame().motion,'handmaid-expiration');
  assert.match(h.app.innerHTML,/class="card-flight[^"]*"[^>]*data-destination="discard"/);
  assert.ok(h.queries.includes('.active-effects[data-effect-owner="1"] .effect-slot[data-effect-index="1"]'));
  assert.equal((h.app.innerHTML.match(/alt="Servante : protection active"/g)||[]).length,1);
  assert.equal((h.app.innerHTML.match(/class="effect-card"[^>]+spy\.webp/g)||[]).length,2);
  h.finishSequence();
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="4"/);
  assert.deepEqual([...h.controller.getState().players[1].tableCards],[0]);
  assert.deepEqual([...h.controller.getState().players[2].tableCards],[4]);
  assert.equal(h.controller.getState().players[2].protected,true);
  assert.equal((h.app.innerHTML.match(/class="effect-card"[^>]+spy\.webp/g)||[]).length,2);
});

test('eliminated Spies remain visible and show which player still earns the bonus',()=>{
  const s=fixture();s.players[1].spy=true;s.players[1].tableCards=[0];
  s.players[2].spy=true;s.players[2].tableCards=[0];s.players[1].alive=false;s.players[1].hand=[];
  const h=harness(s);
  assert.equal((h.app.innerHTML.match(/class="effect-card"/g)||[]).length,2);
  assert.match(h.app.innerHTML,/alt="Espionne : joueur éliminé"/);
  assert.match(h.app.innerHTML,/alt="Espionne : bonus actif"/);
});

test('a second Spy lands in a new slot while the first stays visible',()=>{
  const s=fixture([[0,8],[9],[1]]);s.players[0].tableCards=[0];s.players[0].discard=[0];s.players[0].spy=true;
  const h=harness(s,{motionDOM:true});play(h,0,0);
  assert.equal(h.currentFrame().effectIndex,1);
  assert.ok(h.queries.includes('.active-effects[data-effect-owner="0"] .effect-slot[data-effect-index="1"]'));
  assert.equal((h.app.innerHTML.match(/class="effect-card"/g)||[]).length,1,'Existing card remains visible throughout the arrival');
  assert.match(h.app.innerHTML,/class="effect-slot is-arriving" data-effect-index="1"/);
  h.tick(100);h.resize();
  assert.equal((h.app.innerHTML.match(/class="effect-card"/g)||[]).length,1);
  h.finishSequence();
  assert.equal((h.app.innerHTML.match(/class="effect-card"/g)||[]).length,2);
  assert.deepEqual([...h.controller.getState().players[0].tableCards],[0,0]);
});

test('table has visual affordances and no textual action instructions',()=>{
  const h=harness(fixture());assert.match(h.app.innerHTML,/is-playable/);
  assert.doesNotMatch(h.app.innerHTML,/Touchez la pioche|Choisissez une carte à jouer|Cliquez sur un|Une carte en main|turn-message|action-description/);
  const s=fixture();s.phase='draw';s.players[0].hand=[8];h.controller.setState(s);assert.match(h.app.innerHTML,/can-draw/);
});

test('draw pile and discard stay on the table through travel and the effect',()=>{
  const s=fixture();s.lastPlayedCard=3;s.lastDiscardCard=3;
  const h=harness(s);play(h,0,2,1);
  const assertTable=()=>{
    assert.match(h.app.innerHTML,/class="draw-pile /);
    assert.match(h.app.innerHTML,/class="last-play" aria-label="Défausse"/);
    assert.match(h.app.innerHTML,/class="discard-slot"/);
  };
  assertTable();assert.match(h.app.innerHTML,/class="card-flight"/);
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="3"/);
  assert.doesNotMatch(h.app.innerHTML,/Player 0 joue|class="action-theatre/);
  for(const phase of ['enter','hold','exit']) {
    h.advanceFrame();assertTable();assert.equal(h.currentFrame().tableReading,phase);
    assert.match(h.app.innerHTML,/class="table-reading"/);
    assert.doesNotMatch(h.app.innerHTML,/class="action-theatre/);
    if(phase==='hold')assert.doesNotMatch(h.app.innerHTML,/class="card-flight"/);
    assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="2"/);
  }
  h.finishSequence();assertTable();
});

test('the target is highlighted only after the played card has arrived and been read',()=>{
  const h=harness(fixture());play(h,0,2,1);
  assert.doesNotMatch(h.app.innerHTML,/is-affected/);
  h.tick(h.controller.getSequence().frames[0].travelDuration);
  assert.doesNotMatch(h.app.innerHTML,/is-affected/);
  h.tick(h.controller.getRemaining()-h.controller.getSequence().frames[0].travelDuration);
  assert.match(h.app.innerHTML,/class="player-seat [^"]*is-affected[^"]*"[^>]*data-player="1"/);
});

for(const rank of [2,4])test(`the exact clicked ${engine.CARDS[rank].name} slot departs even with a duplicate in hand`,()=>{
  const h=harness(fixture([[rank,rank],[9],[1]]));play(h,1,rank,rank===2?1:undefined);
  assert.equal(h.controller.getSequence().frames[0].fromHandIndex,1);
  const handCards=()=>[...h.app.innerHTML.matchAll(/<button class="hand-card ([^"]*)"[^>]*data-index="(\d+)"[^>]*>/g)];
  const assertSource=()=>{
    const cards=handCards();assert.equal(cards.length,2);
    assert.doesNotMatch(cards.find(m=>m[2]==='0')[1],/is-departing/);
    const departing=cards.find(m=>m[2]==='1');assert.match(departing[1],/is-departing/);assert.match(departing[0],/aria-hidden="true"/);
  };
  assertSource();
  if(rank===2){
    h.advanceFrame();assertSource();assert.equal(h.currentFrame().tableReading,'enter');
    h.advanceFrame();assertSource();assert.doesNotMatch(h.app.innerHTML,/class="card-flight"/);
  }
  h.finishSequence();assert.equal(handCards().length,1);assert.doesNotMatch(h.app.innerHTML,/is-departing|class="card-flight"/);
});

test('the AI source slot stays hidden during the effect without exposing its retained card',()=>{
  const s=fixture([[4],[1,8],[9]],1);s.players[1].knownHands[2]=9;
  const h=harness(s);h.nextTimer();
  const actorSeat=()=>h.app.innerHTML.match(/<button type="button" class="player-seat [^>]+data-player="1"[\s\S]*?<\/button>/)?.[0];
  assert.match(actorSeat(),/hand-slot is-departing[^>]+aria-hidden="true"/);
  assert.doesNotMatch(actorSeat(),/countess\.webp/);
  assert.match(h.app.innerHTML,/class="flight-front"><img[^>]+guard\.webp/);
  h.tick(h.controller.getRemaining());
  assert.match(actorSeat(),/hand-slot is-departing[^>]+aria-hidden="true"/);
  assert.doesNotMatch(actorSeat(),/countess\.webp/);
});

test('card flight pauses, survives modal and visibility changes, and resumes at the same progress',()=>{
  const h=harness(fixture(),{motionDOM:true});play(h,0,2,1);
  assert.equal(h.activeAnimations().length,2);
  const {duration,travelDuration}=h.currentFrame();
  const move=h.activeAnimations().find(a=>a.kind==='move');
  assert.equal(move.options.duration,travelDuration);
  assert.ok(move.options.duration>=850&&move.options.duration<=1150);
  h.tick(120);h.controller.act('toggle-sequence-pause');
  assert.ok(h.activeAnimations().every(a=>a.currentTime===120&&a.playState==='paused'));
  assert.equal(h.controller.getRemaining(),duration-120);
  h.tick(5000);h.visibility(true);h.visibility(false);h.controller.act('settings');h.tick(5000);h.controller.act('close-dialog');
  assert.ok(h.activeAnimations().every(a=>a.currentTime===120&&a.playState==='paused'));
  assert.equal(h.controller.getRemaining(),duration-120);
  h.controller.act('toggle-sequence-pause');h.tick(80);h.resize();
  assert.ok(h.activeAnimations().every(a=>a.currentTime===200&&a.playState==='running'));
  assert.equal(h.controller.getRemaining(),duration-200);
  h.tick(travelDuration-200);
  assert.equal(h.controller.getSequence().index,0);
  h.tick(duration-travelDuration);assert.equal(move.cancelled,true);assert.equal(h.controller.getSequence().index,1);
  assert.equal(h.currentFrame().tableReading,'enter');
});

test('AI card flips during travel and all animations are cancelled on return home',()=>{
  const s=fixture([[4],[1,8],[9]],1);s.players[1].knownHands[2]=9;
  const h=harness(s,{motionDOM:true});h.nextTimer();
  assert.equal(h.activeAnimations().length,3);
  const flip=h.activeAnimations().find(a=>a.kind==='.flight-card-inner');
  assert.equal(flip.keyframes[0].transform,'rotateY(180deg)');assert.equal(flip.keyframes.at(-1).transform,'rotateY(0deg)');
  h.tick(300);h.controller.act('home');
  assert.equal(h.activeAnimations().length,0);assert.equal(h.timers.size,0);
  h.tick(10000);assert.equal(h.controller.getSequence(),null);assert.equal(h.activeAnimations().length,0);
});

test('opening a modal or hiding the tab pauses an actively moving card',()=>{
  const h=harness(fixture(),{motionDOM:true});play(h,0,2,1);
  const {duration}=h.currentFrame();
  h.tick(100);h.controller.act('settings');
  assert.ok(h.activeAnimations().every(a=>a.currentTime===100&&a.playState==='paused'));
  assert.equal(h.controller.getRemaining(),duration-100);
  h.tick(5000);h.controller.act('close-dialog');h.tick(100);h.visibility(true);
  assert.ok(h.activeAnimations().every(a=>a.currentTime===200&&a.playState==='paused'));
  assert.equal(h.controller.getRemaining(),duration-200);
  h.tick(5000);h.visibility(false);h.tick(50);h.resize();
  assert.ok(h.activeAnimations().every(a=>a.currentTime===250&&a.playState==='running'));
  h.tick(duration-251);assert.equal(h.controller.getSequence().index,0);
  h.tick(1);assert.equal(h.controller.getSequence().index,1);assert.equal(h.currentFrame().tableReading,'enter');
});

test('reduced motion retains the played card and private read without starting travel animations',()=>{
  const h=harness(fixture(),{motionDOM:true,reducedMotion:true});play(h,0,2,1);
  assert.equal(h.activeAnimations().length,0);assert.match(h.app.innerHTML,/class="card-flight/);
  assert.ok(h.currentFrame().travelDuration>=850&&h.currentFrame().travelDuration<=1150);
  h.tick(h.controller.getRemaining()-1);assert.equal(h.controller.getSequence().index,0);
  h.tick(1);assert.equal(h.currentFrame().tableReading,'enter');assert.equal(h.activeAnimations().length,0);
  h.advanceFrame();assert.equal(h.currentFrame().tableReading,'hold');assert.match(h.app.innerHTML,/data-action="continue-effect"/);
  h.advanceFrame();assert.equal(h.currentFrame().tableReading,'exit');assert.equal(h.activeAnimations().length,0);
  h.finishSequence();assert.equal(h.controller.getState().current,1);
});

for(const view of ['2d','3d'])test(`the Priest reveals its target on the felt, waits for input on the card, and returns it face-down in ${view}`,()=>{
  const h=harness(fixture(),{motionDOM:true});
  if(view==='3d')h.controller.act('toggle-table-view');
  play(h,0,2,1);h.advanceFrame();
  assert.equal(h.currentFrame().tableReading,'enter');assert.equal(h.currentFrame().cards[0].owner,1);
  assert.ok(h.queries.includes('.player-seat[data-player="1"] [data-hand-index="0"] img'));
  assert.ok(h.queries.includes('.reading-card[data-owner="1"] > img'));
  const enterMove=h.activeAnimations().find(a=>a.kind==='move').keyframes;
  const enterFlip=h.activeAnimations().find(a=>a.kind==='.flight-card-inner').keyframes;
  const landing=enterMove.find(k=>k.transform===enterMove.at(-1).transform).offset;
  assert.ok(landing>0 && enterFlip[1].offset>=landing);
  h.advanceFrame();
  assert.match(h.app.innerHTML,/data-player="1"[^>]*>[\s\S]*?class="hand-slot is-departing"[^>]*aria-hidden="true"/);
  assert.equal(h.activeAnimations().length,0);
  assert.equal(h.currentFrame().kind,'priest');assert.equal(h.currentFrame().awaitContinue,true);
  assert.match(h.app.innerHTML,/princess\.webp/);
  assert.match(h.app.innerHTML,/<button[^>]*class="reading-card[^"]*"[^>]*data-action="continue-effect"/);
  assert.doesNotMatch(h.app.innerHTML,/private-reading|action-theatre|effect-continue|class="countdown"/);
  assert.equal(h.dialog.open,false);assert.equal(h.document.activeElement?.dataset.action,'continue-effect');
  const before=JSON.stringify(h.controller.getState());
  for(const action of ['draw','select-card','target','guess','next-round','replay','chancellor-confirm'])h.controller.act(action,{index:'0',rank:'9',player:'2'});
  assert.equal(JSON.stringify(h.controller.getState()),before);
  h.tick(60000);assert.equal(h.currentFrame().kind,'priest');assert.equal(h.timers.size,0);
  h.controller.act('continue-effect');assert.equal(h.currentFrame().tableReading,'exit');
  assert.match(h.app.innerHTML,/data-flip="conceal"/);
  const exitMove=h.activeAnimations().find(a=>a.kind==='move').keyframes;
  const exitFlip=h.activeAnimations().find(a=>a.kind==='.flight-card-inner').keyframes;
  const departure=exitMove.filter(k=>k.transform===exitMove[0].transform).at(-1).offset;
  const faceDown=exitFlip.find(k=>k.transform==='rotateY(180deg)').offset;
  assert.ok(faceDown>0 && faceDown<=departure);
  h.advanceFrame();assert.equal(h.controller.getSequence(),null);assert.equal(h.controller.getState().current,1);
  assert.equal(h.controller.getState().phase,'draw');assert.equal(h.timers.size,1);
});

test('the Priest read survives settings and a hidden tab and precedes end-of-round results',()=>{
  const h=harness(fixture([[2,8],[9],[1]],0,[]));play(h,0,2,1);h.advanceFrame();h.advanceFrame();
  h.visibility(true);h.tick(30000);h.visibility(false);h.controller.act('settings');
  assert.equal(h.dialog.open,true);h.tick(30000);h.controller.act('close-dialog');
  assert.equal(h.currentFrame().kind,'priest');
  assert.match(h.app.innerHTML,/princess\.webp/);assert.doesNotMatch(h.app.innerHTML,/results-panel/);
  h.controller.act('continue-effect');h.advanceFrame();
  assert.equal(h.controller.getState().phase,'roundEnd');assert.match(h.app.innerHTML,/results-panel/);assert.equal(h.timers.size,0);
});

test('manual pause on a timed frame survives tab visibility and settings',()=>{
  const h=harness(fixture());play(h,0,2,1);
  const sequence=h.controller.getSequence(),duration=h.controller.getRemaining();
  h.tick(100);h.controller.act('toggle-sequence-pause');
  assert.equal(h.controller.getPaused(),true);assert.equal(h.controller.getRemaining(),duration-100);
  assert.match(h.app.innerHTML,/data-action="toggle-sequence-pause" aria-pressed="true">Reprendre/);
  h.visibility(true);h.tick(5000);h.visibility(false);h.tick(5000);
  h.controller.act('settings');h.controller.act('close-dialog');h.tick(5000);
  assert.equal(h.controller.getSequence(),sequence);assert.equal(sequence.index,0);
  assert.equal(h.controller.getRemaining(),duration-100);assert.equal(h.timers.size,0);
  h.controller.act('toggle-sequence-pause');
  assert.equal(h.controller.getPaused(),false);assert.equal(h.timers.size,1);
  h.tick(duration-101);assert.equal(sequence.index,0);
  h.tick(1);assert.equal(h.currentFrame().kind,'priest');h.finishSequence();
});

test('going home clears a manual sequence pause as well as its remaining time',()=>{
  const h=harness(fixture());play(h,0,2,1);h.tick(120);h.controller.act('toggle-sequence-pause');
  assert.equal(h.controller.getPaused(),true);assert.ok(h.controller.getRemaining()>0);
  h.controller.act('home');
  assert.equal(h.controller.getState(),null);assert.equal(h.controller.getSequence(),null);
  assert.equal(h.controller.getPaused(),false);assert.equal(h.controller.getRemaining(),0);assert.equal(h.timers.size,0);
  h.visibility(true);h.visibility(false);h.tick(10000);assert.equal(h.controller.getState(),null);assert.equal(h.timers.size,0);
});

test('going home cancels animation timers and never later restores the old game',()=>{
  const h=harness(fixture());play(h,0,2,1);h.tick(h.controller.getRemaining());h.controller.act('home');
  assert.equal(h.controller.getState(),null);assert.equal(h.controller.getSequence(),null);assert.equal(h.timers.size,0);
  h.tick(10000);assert.equal(h.controller.getState(),null);assert.doesNotMatch(h.app.innerHTML,/Reprendre la partie/);
});

test('King keeps the old human hand through exchange then shows received card before committing',()=>{
  const h=harness(fixture([[7,4],[9],[1]]),{motionDOM:true});play(h,0,7,1);h.advanceFrame();
  assert.deepEqual([...h.controller.getState().players[0].hand],[7,4]);
  const exchange=h.controller.getSequence().frames[h.controller.getSequence().index];
  assert.equal(exchange.stage,'exchange');assert.deepEqual([...exchange.cards.map(c=>c.rank)],['back','back']);
  assert.equal((h.app.innerHTML.match(/class="card-flight(?: [^"]*)?"/g)||[]).length,2);
  assert.equal(h.activeAnimations().filter(a=>a.kind==='move').length,2);
  h.tick(h.controller.getRemaining()-1);assert.equal(h.currentFrame().stage,'exchange');
  h.tick(1);assert.equal(h.controller.getSequence().frames[h.controller.getSequence().index].stage,'received');
  assert.match(h.app.innerHTML,/Votre nouvelle carte/);h.finishSequence();
  assert.deepEqual([...h.controller.getState().players[0].hand],[9]);assert.deepEqual([...h.controller.getState().players[1].hand],[4]);assert.equal(h.dialog.open,false);
});

test('3D King exchange turns down before departure and reveals the received card only after landing',()=>{
  const h=harness(fixture([[7,4],[9],[1]]),{motionDOM:true});
  h.controller.act('toggle-table-view');
  play(h,0,7,1);h.advanceFrame();
  const moves=h.activeAnimations().filter(a=>a.kind==='move');
  const flips=h.activeAnimations().filter(a=>a.kind==='.flight-card-inner');
  assert.equal(moves.length,2);
  assert.equal(flips.length,2);
  const conceal=flips.find(a=>a.keyframes[0].transform==='rotateY(0deg)');
  const reveal=flips.find(a=>a.keyframes[0].transform==='rotateY(180deg)');
  const faceDownAt=conceal.keyframes.find(k=>k.transform==='rotateY(180deg)').offset;
  const revealFrom=reveal.keyframes.filter(k=>k.transform==='rotateY(180deg)').at(-1).offset;
  for (const {keyframes} of moves) {
    const departure=keyframes.filter(k=>k.transform===keyframes[0].transform).at(-1).offset;
    const arrival=keyframes.find(k=>k.transform===keyframes.at(-1).transform).offset;
    assert.ok(faceDownAt<=departure && departure<arrival && arrival<=revealFrom);
    assert.ok(keyframes.some(k=>k.transform.includes('translateZ(')));
  }
  h.finishSequence();
  assert.deepEqual([...h.controller.getState().players[0].hand],[9]);
});

test('protected opponents cannot be selected; Prince can target the human own place',()=>{
  const s=fixture();s.players[2].protected=true;const h=harness(s);play(h,0,2);
  h.controller.act('target',{player:'2'});assert.equal(h.controller.getSequence(),null);assert.equal(h.controller.getState().current,0);
  h.controller.act('target',{player:'1'});assert.ok(h.controller.getSequence());h.finishSequence();assert.equal(h.controller.getState().current,1);
  const p=harness(fixture([[5,2],[9],[1]]));play(p,0,5);
  assert.match(p.app.innerHTML,/class="human-header is-targetable/);p.controller.act('target',{player:'0'});p.finishSequence();
  assert.deepEqual([...p.controller.getState().players[0].discard],[5,2]);assert.deepEqual([...p.controller.getState().players[0].hand],[0]);
});

test('a modal pauses the pending bot and closing it restarts one timer',()=>{
  const s=fixture([[8],[4],[9]],1);s.phase='draw';const h=harness(s);assert.equal(h.timers.size,1);
  h.controller.act('rules');assert.equal(h.timers.size,0);h.controller.act('close-dialog');assert.equal(h.timers.size,1);
  h.visibility(true);assert.equal(h.timers.size,0);h.visibility(false);assert.equal(h.timers.size,1);
});

test('reload ignores legacy game records and stores only preferences',()=>{
  const legacy={schema:1,playerName:'Camille',startingPlayer:'0',count:3,settings:{sound:false},state:fixture(),pendingSecret:{viewer:0,card:9}};
  legacy.state.players[0].score=4;const h=harness(legacy);
  assert.equal(h.controller.getState(),null);
  assert.match(h.app.innerHTML,/Jouer en ligne/);assert.match(h.app.innerHTML,/Jouer en solo/);
  h.controller.act('solo');h.controller.act('start');
  assert.equal(h.controller.getState().players[0].name,'Camille');assert.equal(h.controller.getState().players[0].score,0);
  const stored=JSON.parse(h.records.get('loveletter-2019-v1'));assert.equal(stored.state,undefined);assert.equal(stored.pendingSecret,undefined);assert.equal(stored.playerName,'Camille');
  assert.doesNotMatch(h.app.innerHTML,/site-header|human-discards|discard-row|player-info|Reprendre la partie/);assert.match(h.app.innerHTML,/floating-actions/);
});

for(const speed of ['fast','normal'])test(`legacy ${speed} speed migrates to calm without restoring old game state`,()=>{
  const h=harness({schema:1,startingPlayer:'0',settings:{sound:false,voice:false,speed},state:fixture()});
  const stored=JSON.parse(h.records.get('loveletter-2019-v1'));
  assert.equal(stored.settings.speed,'calm');assert.equal(stored.settings.motion,'soft');assert.equal(stored.state,undefined);
  h.controller.act('settings');assert.match(h.dialog.innerHTML,/<option value="calm" selected>Calme/);
  assert.doesNotMatch(h.dialog.innerHTML,/<option value="(?:fast|normal)"/);
  h.controller.act('close-dialog');h.controller.setState(fixture());play(h,0,2,1);
  assert.ok(h.currentFrame().travelDuration>=850&&h.currentFrame().travelDuration<=1150);
});

test('very slow pace and no motion are saved, restored and applied to subsequent actions',()=>{
  const h=harness();h.controller.act('settings');
  h.input({setting:'speed'},'very-slow');h.input({setting:'motion'},'off');h.controller.act('close-dialog');
  h.controller.act('solo');h.controller.act('start');assert.match(h.app.innerHTML,/game-shell motion-off/);
  const stored=JSON.parse(h.records.get('loveletter-2019-v1'));
  assert.equal(stored.settings.speed,'very-slow');assert.equal(stored.settings.motion,'off');assert.equal(stored.state,undefined);
  const restored=harness(stored);restored.controller.act('solo');restored.controller.act('start');assert.match(restored.app.innerHTML,/game-shell motion-off/);
  restored.controller.act('settings');
  assert.match(restored.dialog.innerHTML,/<option value="very-slow" selected>Très lent/);
  assert.match(restored.dialog.innerHTML,/<option value="off" selected>Sans animation/);
  restored.controller.act('close-dialog');restored.controller.setState(fixture());play(restored,0,2,1);
  const normal=harness(fixture());play(normal,0,2,1);
  assert.ok(restored.currentFrame().travelDuration>normal.currentFrame().travelDuration);assert.match(restored.app.innerHTML,/game-shell motion-off/);
  restored.advanceFrame();restored.tick(30000);assert.ok(restored.currentFrame().awaitContinue);
  restored.controller.act('continue-effect');assert.equal(restored.currentFrame().tableReading,'exit');
  restored.advanceFrame();assert.equal(restored.controller.getSequence(),null);
});

 test('AI turns also wait through the complete action animation before the next turn',()=>{
  const s=fixture([[4],[1,8],[9]],1);s.players[1].knownHands[2]=9;
  const h=harness(s);h.nextTimer();assert.ok(h.controller.getSequence());
  assert.equal(h.controller.getState().current,1);assert.equal(h.controller.getState().players[2].alive,true);
  h.tick(h.controller.getSequence().frames.reduce((sum,f)=>sum+f.duration,0)-1);assert.ok(h.controller.getSequence());assert.equal(h.controller.getState().current,1);
  h.tick(1);assert.equal(h.controller.getSequence(),null);assert.equal(h.controller.getState().players[2].alive,false);assert.equal(h.controller.getState().current,0);
 });

for(const rank of [0,4]) test(`${engine.CARDS[rank].name} travels to its owner without replacing the discard`,()=>{
  const s=fixture([[rank,8],[9],[1]]);s.lastDiscardCard=3;
  const h=harness(s,{motionDOM:true});play(h,0,rank);
  assert.ok(h.queries.includes('.active-effects[data-effect-owner="0"] .effect-slot[data-effect-index="0"]'));
  assert.equal(h.activeAnimations().length,2);
  assert.match(h.app.innerHTML,/class="card-flight" data-destination="effect"/);
  assert.match(h.app.innerHTML,/class="effect-slot is-arriving"/);
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="3"/);
  h.finishSequence();
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="3"/);
  assert.equal((h.app.innerHTML.match(/class="effect-card"/g)||[]).length,1);
});

test('the card reference is absent until a Guard target is chosen, and disappears on cancel or play',()=>{
  const h=harness(fixture([[1,8],[9],[2]]));
  assert.doesNotMatch(h.app.innerHTML,/help-card|help-list|data-action="guess"/);
  play(h,0,1);assert.doesNotMatch(h.app.innerHTML,/help-card/);
  h.controller.act('target',{player:'1'});assert.match(h.app.innerHTML,/help-card is-guessing/);
  h.controller.act('cancel-guess');assert.doesNotMatch(h.app.innerHTML,/help-card/);
  h.controller.act('target',{player:'1'});h.controller.act('guess',{rank:'9'});
  assert.doesNotMatch(h.app.innerHTML,/help-card|help-list/);
});

test('two-player removed cards have only backs and cannot open a reveal',()=>{
  const s=fixture([[1,8],[2]]);s.publicRemoved=[9,7,6];
  const h=harness(s);
  const removed=h.app.innerHTML.match(/<div class="removed-cards"[\s\S]*?<\/div>/)?.[0];
  assert.ok(removed);assert.equal((removed.match(/back\.webp/g)||[]).length,3);
  assert.doesNotMatch(removed,/data-action|data-rank|princess|king|chancellor|title=/);
  h.controller.act('removed');assert.equal(h.dialog.open,false);
  assert.doesNotMatch(h.app.innerHTML,/>IA<|>VOUS<|>Vous<|>J\d</);
});

for(const discarded of [2,4,9])test(`Prince moves the target's ${engine.CARDS[discarded].name} before replacement or elimination`,()=>{
  const h=harness(fixture([[5,4],[discarded],[1]]),{motionDOM:true});play(h,0,5,1);
  h.tick(h.controller.getRemaining());h.tick(h.controller.getRemaining());
  const f=h.controller.getSequence().frames[h.controller.getSequence().index];
  assert.equal(f.motion,'forced-discard');assert.equal(f.actor,1);
  assert.ok(h.queries.includes('.player-seat[data-player="1"] [data-hand-index="0"] img'));
  assert.match(h.app.innerHTML,/class="player-seat [^>]+data-player="1"[\s\S]*?hand-slot is-departing/);
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="5"/);
  assert.equal(h.activeAnimations().length,3);
  h.tick(350);h.controller.act('toggle-sequence-pause');h.tick(5000);
  assert.ok(h.activeAnimations().every(a=>a.currentTime===350&&a.playState==='paused'));
  h.controller.act('toggle-sequence-pause');h.tick(h.controller.getRemaining());
  assert.match(h.app.innerHTML,new RegExp(`class="discard-slot"><button[^>]+data-rank="${discarded}"`));
  assert.equal(h.controller.getState().players[1].alive,true);
  h.finishSequence();
  assert.equal(h.controller.getState().players[1].alive,discarded!==9);
  assert.equal(h.controller.getState().lastDiscardCard,discarded);
  if(discarded===4)assert.doesNotMatch(h.app.innerHTML,/class="effect-card"[^>]+handmaid\.webp/);
});

test('Prince targeting self hides both original slots in order, including a duplicate Prince',()=>{
  const h=harness(fixture([[5,5],[9],[1]]),{motionDOM:true});play(h,1,5,0);
  assert.equal(h.controller.getSequence().frames[0].fromHandIndex,1);
  h.tick(h.controller.getRemaining());h.tick(h.controller.getRemaining());
  assert.equal(h.controller.getSequence().frames[2].fromHandIndex,0);
  const hidden=[...h.app.innerHTML.matchAll(/class="hand-card [^"]*is-departing[^>]+aria-hidden="true"/g)];
  assert.equal(hidden.length,2);
  assert.deepEqual([...h.controller.getState().players[0].hand],[5,5]);
  h.finishSequence();assert.deepEqual([...h.controller.getState().players[0].hand],[0]);
});

test('Prince-discarded unique Spy moves once from discard to its owner without a duplicate',()=>{
  const h=harness(fixture([[5,2],[0],[9]]),{motionDOM:true});play(h,0,5,1);
  h.tick(h.controller.getRemaining());h.tick(h.controller.getRemaining());h.tick(h.controller.getRemaining());
  assert.equal(h.controller.getSequence().frames[h.controller.getSequence().index].stage,'draw');
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="0"/);
  assert.doesNotMatch(h.app.innerHTML,/class="effect-card"[^>]+spy\.webp/);
  h.tick(h.controller.getRemaining());
  const frame=h.controller.getSequence().frames[h.controller.getSequence().index];
  assert.equal(frame.motion,'effect-placement');assert.equal(frame.fromZone,'discard');
  assert.ok(h.queries.includes('.discard-slot img'));
  assert.match(h.app.innerHTML,/class="card-flight" data-destination="effect"/);
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="5"/);
  h.finishSequence();
  assert.match(h.app.innerHTML,/class="effect-card"[^>]+spy\.webp/);
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="5"/);
  assert.equal(h.controller.getState().players[1].spy,true);
});

for(const existingOwner of [1,2])test(`Prince places a second Spy without hiding the first, existing owner ${existingOwner}`,()=>{
  const s=fixture([[5,2],[0],[9]]);
  s.players[existingOwner].spy=true;s.players[existingOwner].discard=[0];s.players[existingOwner].tableCards=[0];
  const h=harness(s,{motionDOM:true});play(h,0,5,1);
  while(h.controller.getSequence().frames[h.controller.getSequence().index].motion!=='effect-placement')h.tick(h.controller.getRemaining());
  const frame=h.controller.getSequence().frames[h.controller.getSequence().index];
  assert.equal(frame.effectIndex,existingOwner===1?1:0);
  assert.equal((h.app.innerHTML.match(/class="effect-card"[^>]+spy\.webp/g)||[]).length,1);
  h.finishSequence();
  assert.equal((h.app.innerHTML.match(/class="effect-card"[^>]+spy\.webp/g)||[]).length,2);
  assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="5"/);
  assert.equal((h.app.innerHTML.match(new RegExp(`alt="Espionne : bonus ${existingOwner===1?'actif':'disputé'}"`,'g'))||[]).length,2);
});

for(const targetRank of [4,9])test(`Baron moves both hands onto the felt and returns or discards them after the ${targetRank===4?'tie':'elimination'}`,()=>{
  const h=harness(fixture([[4,3],[targetRank],[1]]),{motionDOM:true});play(h,1,3,1);h.advanceFrame();
  assert.equal(h.currentFrame().tableReading,'enter');
  assert.equal(h.activeAnimations().filter(a=>a.kind==='move').length,2);
  assert.deepEqual(Array.from(h.currentFrame().cards,c=>[c.owner,c.handIndex]),[[0,0],[1,0]]);
  h.advanceFrame();assert.equal(h.currentFrame().stage,'compare');assert.ok(h.currentFrame().awaitContinue);
  assert.equal((h.app.innerHTML.match(/<button[^>]*class="reading-card[^"]*"/g)||[]).length,2);
  assert.match(h.app.innerHTML,/<button class="hand-card is-departing[^>]+data-index="0"[^>]+aria-hidden="true"/);
  assert.match(h.app.innerHTML,/data-player="1"[^>]*>[\s\S]*?class="hand-slot is-departing"[^>]*aria-hidden="true"/);
  assert.equal(h.activeAnimations().length,0);
  assert.match(h.app.innerHTML,/handmaid\.webp/);h.tick(12000);
  assert.equal(h.currentFrame().tableReading,'hold');assert.doesNotMatch(h.app.innerHTML,/private-reading|action-theatre|is-eliminating/);
  h.controller.act('continue-effect');assert.equal(h.currentFrame().tableReading,'exit');
  assert.equal(h.activeAnimations().filter(a=>a.kind==='move').length,2);
  const destinations=[...h.app.innerHTML.matchAll(/class="card-flight" data-destination="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(destinations,targetRank===4?['hand','hand']:['discard','hand']);
  h.finishSequence();assert.equal(h.controller.getState().players[0].alive,targetRank===4);
  assert.equal(h.controller.getState().players[1].alive,true);
  assert.equal(h.controller.getState().lastDiscardCard,targetRank===4?3:4);
});

test('an incorrect Guard guess names the guess near its target and keeps the actual card secret',()=>{
  const h=harness(fixture([[1,8],[9],[2]]));play(h,0,1,1);h.controller.act('guess',{rank:'4'});
  h.advanceFrame();assert.equal(h.currentFrame().stage,'guess');
  assert.match(h.app.innerHTML,/class="player-seat [^"]*is-affected[^"]*"[^>]*data-player="1"/);
  const targetSeat=h.app.innerHTML.match(/<button type="button" class="player-seat [^>]+data-player="1"[\s\S]*?<\/button>/)?.[0];
  assert.match(targetSeat,/class="seat-speech"[^>]*>Servante</);
  assert.doesNotMatch(h.app.innerHTML,/princess\.webp/);
  h.advanceFrame();assert.equal(h.currentFrame().stage,'result');
  assert.doesNotMatch(h.app.innerHTML,/princess\.webp|is-eliminating/);
  h.finishSequence();assert.equal(h.controller.getState().players[1].alive,true);
});

test('a second or sixth online seat sees its own hand at the bottom and sends only an intention',()=>{
  for(const viewer of [1,5]){
    const s=fixture(Array.from({length:6},(_,i)=>i===viewer?[2,8]:[9]),viewer);
    s.current=viewer;s.players.forEach(p=>{p.bot=false;});
    const h=harness(),calls=[];
    const session={room:{me:'me',hostId:'other',seats:s.players.map(()=>({online:true}))},code:'ABCDEFG',act:(type,fields)=>calls.push({type,fields})};
    h.controller.setNetwork(engine.projectState(s,viewer),session);
    assert.match(h.app.innerHTML,new RegExp('class="human-name">Player '+viewer+'<'));
    assert.match(h.app.innerHTML,/À vous de jouer/);
    assert.doesNotMatch(h.app.innerHTML,/princess\.webp/);
    play(h,0,2,0);
    assert.equal(calls.length,1);assert.equal(calls[0].type,'play');
    assert.deepEqual({...calls[0].fields},{index:0,target:0});
    assert.equal(h.controller.getState().phase,'play');
  }
});

test('independent online views animate Priest for the acting seat only and keep Prince discard visible',()=>{
  for(const card of [2,5]){
    const s=fixture([[4],[card,3],[9]],1);
    s.current=1;s.players.forEach(p=>{p.bot=false;});
    const views=[0,1,2].map(viewer=>{
      const h=harness(),session={room:{me:'me',hostId:'other',seats:s.players.map(()=>({online:true}))},code:'ABCDEFG',act:()=>{}};
      h.controller.setNetwork(engine.projectState(s,viewer),session);
      return {h,session};
    });
    engine.playCard(s,{index:0,target:2});
    views.forEach(({h,session},viewer)=>{
      h.controller.setNetwork(engine.projectState(s,viewer),session);
      const frames=h.controller.getSequence()?.frames;assert.ok(frames);
      if(card===2){
        const hold=frames.find(f=>f.tableReading==='hold');
        assert.equal(Boolean(hold.awaitContinue),viewer===1);
        assert.equal(hold.cards[0].rank,viewer===1?9:'back');
        h.advanceFrame();h.advanceFrame();assert.equal(h.currentFrame(),hold);
        const reading = h.app.innerHTML.match(/class="reading-card[^"]*"[^>]*>[\s\S]*?<img[^>]+>/)?.[0];
        assert.ok(reading);assert.match(reading,viewer===1?/princess\.webp/:/back\.webp/);
        if(viewer!==1)assert.doesNotMatch(h.app.innerHTML,/data-action="continue-effect"/);
      }else{
        const moving=frames.find(f=>f.motion==='forced-discard');
        assert.equal(moving.actor,2);assert.equal(moving.card,9);
        assert.equal(moving.faceDown,viewer!==2);
      }
    });
  }
});

function connectedView(state,viewer,options={}) {
  const h=harness(undefined,options);
  const session={room:{me:'me',hostId:'other',seats:state.players.map(()=>({online:true}))},code:'TESTABC',act(){}};
  const update=()=>h.controller.setNetwork(engine.projectState(state,viewer),session);
  update();
  return {h,update};
}

test('a Baron spectator gets identical table visuals for different winning hands; only the losing face reaches the discard',()=>{
  function observe(winnerRank) {
    const s=fixture([[2],[3,winnerRank],[4]],1);
    const {h,update}=connectedView(s,0,{motionDOM:true});
    engine.playCard(s,{index:0,target:2});update();
    h.advanceFrame();const enter=h.app.innerHTML;
    h.advanceFrame();const hold=h.app.innerHTML;
    assert.equal(h.currentFrame().tableReading,'hold');assert.ok(!h.currentFrame().awaitContinue);
    assert.doesNotMatch(hold,/handmaid\.webp|data-action="continue-effect"|private-reading|action-theatre/);
    h.advanceFrame();const exit=h.app.innerHTML;
    assert.match(exit,/class="flight-front"><img[^>]+handmaid\.webp/);
    assert.match(exit,/data-destination="discard"/);
    h.finishSequence();assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="4"/);
    return [enter,hold,exit,h.app.innerHTML];
  }
  assert.deepEqual(observe(7),observe(8));
});

test('the Baron target can read both figures and completes their own private presentation independently',()=>{
  const s=fixture([[3,8],[4],[1]]);
  const reader=connectedView(s,1), spectator=connectedView(s,2);
  engine.playCard(s,{index:0,target:1});reader.update();spectator.update();
  for(const view of [reader,spectator]){view.h.advanceFrame();view.h.advanceFrame();}
  reader.h.tick(30000);spectator.h.finishSequence();
  assert.ok(reader.h.currentFrame().awaitContinue);assert.equal(spectator.h.controller.getSequence(),null);
  const figures=Array.from(reader.h.currentFrame().cards,c=>[c.owner,c.rank]);
  assert.deepEqual(figures,[[0,8],[1,4]]);
  reader.h.finishSequence();assert.equal(reader.h.controller.getState().players[1].alive,false);
});

for (const view of ['2d','3d']) test(`an online spectator sees both King cards cross with their identities hidden in ${view}`,()=>{
  const s=fixture([[1],[7,4],[9]],1);
  const {h,update}=connectedView(s,0,{motionDOM:true});
  if (view==='3d') h.controller.act('toggle-table-view');
  engine.playCard(s,{index:0,target:2});update();
  h.advanceFrame();assert.equal(h.currentFrame().stage,'exchange');
  const movements=h.activeAnimations().filter(a=>a.kind==='move');
  assert.equal(movements.length,2);
  const [outward,returning]=movements.map(m=>m.keyframes);
  assert.equal(outward[0].transform,'translate(-160px,0px) scale(1,1)');
  assert.equal(returning[0].transform,'translate(160px,0px) scale(1,1)');
  assert.ok(movements.every(m=>m.keyframes.at(-1).transform==='translate(0,0) scale(1,1)'));
  assert.equal(h.activeAnimations().filter(a=>a.kind==='.flight-card-inner').length,0);
  assert.doesNotMatch(h.app.innerHTML,/handmaid\.webp|princess\.webp/);
  h.finishSequence();assert.doesNotMatch(h.app.innerHTML,/handmaid\.webp|princess\.webp/);
});

test('an online Priest reader can take their time while subsequent public plays queue in order',()=>{
  const s=fixture([[2,8],[4],[0]],0,[3,1,1,5,6]);
  const {h,update}=connectedView(s,0);
  engine.playCard(s,{index:0,target:1});update();h.advanceFrame();h.advanceFrame();
  assert.equal(h.currentFrame().tableReading,'hold');
  engine.drawCard(s);engine.playCard(s,{index:0});update();
  engine.drawCard(s);engine.playCard(s,{index:0});update();
  h.tick(15000);assert.ok(h.currentFrame().awaitContinue);assert.match(h.app.innerHTML,/handmaid\.webp/);
  h.controller.act('continue-effect');assert.equal(h.currentFrame().tableReading,'exit');h.advanceFrame();
  assert.equal(h.currentFrame().actor,1);assert.equal(h.currentFrame().card,4);
  h.advanceFrame();
  assert.equal(h.currentFrame().actor,2);assert.equal(h.currentFrame().card,0);
  h.finishSequence();assert.equal(h.controller.getState().current,0);
  assert.equal(h.controller.getState().players[1].protected,true);
  assert.equal(h.controller.getState().players[2].spy,true);
});

test('online Chancellor choice expires the next player’s protection without replaying the Chancellor',()=>{
  const s=fixture([[2],[6,8],[9]],1);s.players[2].protected=true;s.players[2].tableCards=[4];s.players[2].discard=[4];
  engine.playCard(s,{index:0});
  const {h,update}=connectedView(s,0,{motionDOM:true});assert.equal(h.controller.getState().phase,'chancellor');
  engine.resolveChancellor(s,{keep:0,order:[1,2]});update();
  assert.equal(h.currentFrame()?.motion,'handmaid-expiration');
  assert.equal(h.controller.getSequence().frames.length,1);
  h.finishSequence();assert.match(h.app.innerHTML,/class="discard-slot"><button[^>]+data-rank="4"/);
  assert.deepEqual([...h.controller.getState().players[2].tableCards],[]);
});

test('an online Prince draws from the reserve when the missed turn draw exhausted the deck',()=>{
  const s=fixture([[1],[5],[2]],1,[4]);s.phase='draw';s.reserve=7;
  const {h,update}=connectedView(s,0,{motionDOM:true});
  engine.drawCard(s);engine.playCard(s,{index:0,target:0});update();
  const frames=h.controller.getSequence().frames;
  const draw=frames.find(f=>f.motion==='replacement-draw');
  assert.ok(draw);assert.equal(draw.source,'reserve');
  while(h.currentFrame()!==draw)h.advanceFrame();
  assert.ok(h.queries.includes('.reserve-card img'));
  assert.ok(h.queries.includes('.hand-card[data-index="0"] img'));
  const motion=h.activeAnimations().find(a=>a.kind==='move');
  const flip=h.activeAnimations().find(a=>a.kind==='.flight-card-inner');
  const arrival=motion.keyframes.find(k=>k.transform==='translate(0,0) scale(1,1)').offset;
  assert.equal(flip.keyframes[1].transform,'rotateY(180deg)');
  assert.ok(flip.keyframes[1].offset>=arrival,'The replacement remains hidden until it reaches the receiver');
  h.finishSequence();assert.deepEqual([...h.controller.getState().players[0].hand],[7]);
});

test('a poll containing a Prince effect and the following turn draw still shows the correct replacement',()=>{
  const s=fixture([[1],[5,4],[2]],1,[7,9,0]);
  const {h,update}=connectedView(s,2,{motionDOM:true});
  engine.playCard(s,{index:0,target:2});engine.drawCard(s);update();
  const draw=h.controller.getSequence().frames.find(f=>f.motion==='replacement-draw');
  assert.ok(draw);assert.equal(draw.source,'deck');assert.equal(draw.arrivalRank,7);
  while(h.currentFrame()!==draw)h.advanceFrame();
  assert.ok(h.queries.includes('.draw-pile'));
  assert.ok(h.activeAnimations().some(a=>a.kind==='move'));
  assert.doesNotMatch(h.app.innerHTML,/princess\.webp/);
  h.finishSequence();assert.deepEqual([...h.controller.getState().players[2].hand],[7,9]);
});

test('changing view at a mixed online table is local and preserves a selected card and its legal targets',()=>{
  const game=fixture([[8],[4],[3],[5],[9],[2,1]],5);
  game.players[5].bot=false;
  const calls=[];
  function join(viewer) {
    const h=harness();
    const session={
      code:'TESTABC',
      room:{me:viewer,hostId:0,seats:game.players.map(()=>({online:true}))},
      act:(type,fields)=>calls.push({type,fields}),
    };
    h.controller.setNetwork(engine.projectState(game,viewer),session);
    return h;
  }
  const actor=join(5), otherSeat=join(0);
  play(actor,0,2);
  const before=actor.controller.getState();
  for(const view of ['3d','2d','3d']) {
    actor.controller.act('toggle-table-view');
    assert.equal(actor.document.documentElement.dataset.tableView,view);
    assert.equal(otherSeat.document.documentElement.dataset.tableView,'2d');
    assert.equal(actor.controller.getState(),before);
    assert.equal(actor.controller.getSelected(),0);
    assert.match(actor.app.innerHTML,/data-action="target" data-player="4"/);
    assert.doesNotMatch(actor.app.innerHTML,/princess\.webp|countess\.webp/);
    assert.doesNotMatch(otherSeat.app.innerHTML,/priest\.webp|princess\.webp/);
    assert.equal(calls.length,0);
  }
  actor.controller.act('target',{player:'4'});
  assert.equal(calls.length,1);
  assert.equal(calls[0].type,'play');
  assert.deepEqual({...calls[0].fields},{index:0,target:4});
});

test('a 3D turn draw travels from the deck and flips only on arrival in the viewer’s hand',()=>{
  const s=fixture([[2],[1],[4]],0,[8,3,7]);s.phase='draw';
  const h=harness(s,{motionDOM:true});
  h.controller.act('toggle-table-view');
  h.controller.act('draw');
  assert.equal(h.currentFrame().motion,'turn-draw');
  assert.equal(h.currentFrame().arrivalRank,8);
  assert.equal(h.controller.getState().deck.length,2);
  assert.match(h.app.innerHTML,/data-source-selector="\.draw-pile"/);
  assert.match(h.app.innerHTML,/data-flip="reveal"/);
  assert.ok(h.queries.includes('.hand-card[data-index="1"] img'));
  const flip=h.activeAnimations().find(a=>a.kind==='.flight-card-inner');
  assert.equal(flip.keyframes[1].offset,.79);
  h.controller.act('draw');
  h.controller.act('select-card',{index:'0',rank:'2'});
  assert.equal(h.controller.getSelected(),null);
  h.tick(250);h.visibility(true);const remaining=h.controller.getRemaining();
  h.tick(1500);assert.equal(h.controller.getRemaining(),remaining);
  h.visibility(false);h.finishSequence();
  assert.deepEqual([...h.controller.getState().players[0].hand],[2,8]);
  assert.doesNotMatch(h.app.innerHTML,/class="card-flight"/);
});

test('2D and reduced-motion 3D turn draws update immediately',()=>{
  for (const reducedMotion of [false,true]) {
    const s=fixture([[2],[1],[4]],0,[8,3,7]);s.phase='draw';
    const h=harness(s,{motionDOM:true,reducedMotion});
    if(reducedMotion)h.controller.act('toggle-table-view');
    h.controller.act('draw');
    assert.equal(h.controller.getSequence(),null);
    assert.deepEqual([...h.controller.getState().players[0].hand],[2,8]);
  }
});

test('a bundled online 3D draw remains concealed, then replays the following public action once',()=>{
  const s=fixture([[1],[4],[2]],1,[9,8,7]);s.phase='draw';
  const {h,update}=connectedView(s,0,{motionDOM:true});
  h.controller.act('toggle-table-view');
  engine.drawCard(s);engine.playCard(s,{index:0});update();
  assert.equal(h.currentFrame().motion,'turn-draw');
  assert.equal(h.currentFrame().arrivalRank,undefined);
  assert.match(h.app.innerHTML,/data-flip="none"/);
  assert.doesNotMatch(h.app.innerHTML,/princess\.webp/);
  h.advanceFrame();
  assert.equal(h.currentFrame().motion,'play');
  assert.equal(h.currentFrame().card,4);
  h.finishSequence();assert.equal(h.controller.getState().current,2);
  assert.doesNotMatch(h.app.innerHTML,/princess\.webp/);
});

test('discard stock grows after landing and releases a discarded Spy as it flies to the table',()=>{
  const s=fixture([[5,2],[0],[1]],0,[3,4,9]);
  s.players[2].discard=[3,0];s.players[2].tableCards=[0];s.lastDiscardCard=3;
  const h=harness(s);
  const size=()=>Number(h.app.innerHTML.match(/class="last-play"[^>]+data-stack-size="(\d+)"/)[1]);
  assert.equal(size(),1);
  play(h,0,5,1);
  assert.equal(h.currentFrame().motion,'play');assert.equal(size(),1);
  h.advanceFrame();assert.equal(size(),2);
  h.advanceFrame();assert.equal(h.currentFrame().motion,'forced-discard');assert.equal(size(),2);
  h.advanceFrame();assert.equal(h.currentFrame().motion,'replacement-draw');assert.equal(size(),3);
  h.advanceFrame();assert.equal(h.currentFrame().motion,'effect-placement');assert.equal(size(),2);
  h.finishSequence();assert.equal(size(),2);
});
