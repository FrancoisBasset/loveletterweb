import { CARDS, createGame, drawCard, playCard, resolveChancellor, nextRound, legalCardIndexes, validTargets, botAction } from './engine.js';
import { buildActionSequence } from './action-sequence.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const STORAGE = 'loveletter-2019-v1';
const ASSET_NAMES = ['spy','guard','priest','baron','handmaid','prince','chancellor','king','countess','princess'];
const ICONS = {
  help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 8.5a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 16h.01"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>',
  home:'<svg viewBox="0 0 24 24"><path d="m3 11 9-8 9 8M5 10v11h14V10M9 21v-8h6v8"/></svg>',
  close:'<svg viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg>',
  fullscreen:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/></svg>',
  fullscreenExit:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5"/></svg>',
  sound:'<svg viewBox="0 0 24 24"><path d="m11 4-6 5H2v6h3l6 5zM15 8a6 6 0 0 1 0 8M18 4a11 11 0 0 1 0 16"/></svg>',
  mute:'<svg viewBox="0 0 24 24"><path d="m11 4-6 5H2v6h3l6 5zM16 9l6 6M16 15l6-6"/></svg>',
  lock:'<svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>'
};
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function asset(rank) {
  if (typeof rank !== 'number') return `./assets/${rank}.webp`;
  const name = ASSET_NAMES[rank];
  if (settings.cardEdition === 'chochodile') return `./assets/chochodile-${name}.webp?v=2`;
  return `./assets/${name}.webp`;
}
const cardName = rank => CARDS[rank]?.name || 'Carte';
const imageCard = (rank, css='card-image', alt) => `<img class="${css}" src="${asset(rank)}" alt="${escape(alt ?? (typeof rank === 'number' ? `${rank} · ${cardName(rank)}` : 'Carte face cachée'))}" width="384" height="540" draggable="false"${typeof rank === 'number' ? ` data-card-face="${rank}"` : ''}>`;
const iconButton = (action, icon, label, extra='') => `<button class="icon-button" data-action="${action}" aria-label="${escape(label)}" title="${escape(label)}" ${extra}>${ICONS[icon]}</button>`;
let names = ['Alice','Gabriel','Charlotte','Hugo','Louise','Arthur','Emma','Jules','Clémence','Raphaël'];
let state = null, screen = 'home', count = 4, playerName = 'François';
let settings = {voice:false,sound:true,speed:'calm',motion:'soft',tableView:'2d',cardEdition:'classic'};
let selected = null, botTimer = null, toastTimer = null, dialogType = null, audioContext = null;
let startingPlayer = 'random';
let soloDifficulty = 'normal', menuMode = 'menu', onlineModule = null, client = null;
let onlineName = '', inputCode = '', botDifficulty = 'normal', networkEpoch = 0;
let latestOnlineGame = null, queuedGameKey = '', entryError = '', mySourceIndex = null;
const pendingOnlineGames = [];
const difficultyNames = {easy:'Facile',normal:'Normal',hard:'Difficile'};
const difficultyHints = {
  easy: 'Les adversaires se souviennent des cartes vues, mais prennent des risques.',
  normal: 'Les adversaires comptent les cartes et recoupent les indices de la manche.',
  hard: 'Les adversaires anticipent les ripostes et retiennent vos annonces de Garde manquées d’une manche à l’autre.',
};
const difficultyOptions = value => Object.entries(difficultyNames).map(([key,name]) =>
  `<option value="${key}" ${key===value?'selected':''}>${name}</option>`).join('');

let sequencePaused = false;
let sequence = null, sequenceTimer = null, frameRemaining = 0, frameStarted = 0;
let flightAnimations = [];
let guardTarget = null, chancellorKeep = null, chancellorOrder = [];
let fullscreenPending = false;
try {
  const value = JSON.parse(localStorage.getItem(STORAGE) || 'null');
  if (value && value.schema === 1) {
    settings = {...settings,...value.settings}; count = Math.max(2,Math.min(6,value.count || 4));
    playerName = value.playerName || playerName;
    if(Object.hasOwn(difficultyNames,value.soloDifficulty))soloDifficulty=value.soloDifficulty;
    onlineName=value.onlineName||'';
    startingPlayer=value.startingPlayer ?? 'random';
    if(startingPlayer!=='random'&&(!Number.isInteger(Number(startingPlayer))||Number(startingPlayer)<0||Number(startingPlayer)>=count))startingPlayer='random';
  }
} catch { /* Storage may be unavailable in private browsing. */ }
if(!['calm','very-slow'].includes(settings.speed))settings.speed='calm';
if(!['soft','off'].includes(settings.motion))settings.motion='soft';
if(settings.tableView!=='3d')settings.tableView='2d';
if(settings.cardEdition!=='chochodile')settings.cardEdition='classic';
document.documentElement.dataset.tableView=settings.tableView;
fetch('./assets/firstnames.json').then(r=>r.json()).then(data=>{names=[...data.M,...data.F];}).catch(()=>{});

function persist() {
  try { localStorage.setItem(STORAGE,JSON.stringify({schema:1,settings,count,playerName,startingPlayer,soloDifficulty,onlineName})); }
  catch { /* Game remains playable when local storage is disabled. */ }
}
function toast(message) {
  const el=document.querySelector('#toast');el.textContent=message;el.classList.add('show');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),4000);
}
function tone(kind='play') {
  if(!settings.sound)return;
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    audioContext.resume();
    const o=audioContext.createOscillator(),g=audioContext.createGain();o.connect(g);g.connect(audioContext.destination);
    o.type='sine';o.frequency.setValueAtTime(kind==='draw'?520:kind==='win'?660:390,audioContext.currentTime);
    o.frequency.exponentialRampToValueAtTime(kind==='win'?990:230,audioContext.currentTime+0.12);
    g.gain.setValueAtTime(0.045,audioContext.currentTime);g.gain.exponentialRampToValueAtTime(0.001,audioContext.currentTime+0.2);
    o.start();o.stop(audioContext.currentTime+0.21);
  } catch {}
}
function speak(text,actor=0) {
  if(!settings.voice || !('speechSynthesis' in window))return;
  const voices=speechSynthesis.getVoices().filter(v=>v.lang.startsWith('fr'));
  const utterance=new SpeechSynthesisUtterance(text);utterance.lang='fr-FR';utterance.rate=1.06;
  if(voices.length)utterance.voice=voices[actor%voices.length];
  speechSynthesis.cancel();speechSynthesis.speak(utterance);
}
function fullscreenButtonContent() {
  const active=!!document.fullscreenElement;
  return `${ICONS[active?'fullscreenExit':'fullscreen']}<span>${active?'Quitter':'Plein écran'}</span>`;
}
function syncFullscreenButton() {
  const button=document.querySelector('[data-action="toggle-fullscreen"]');
  if(!button)return;
  const active=!!document.fullscreenElement;
  button.innerHTML=fullscreenButtonContent();
  button.setAttribute('aria-pressed',String(active));
  button.setAttribute('aria-label',active?'Quitter le plein écran':'Passer en plein écran');
  button.title=active?'Quitter le plein écran':'Passer en plein écran';
  button.disabled=fullscreenPending;
}
function fullscreenHelp() {
  if(window.self!==window.top) {
    const base='https://loveletter.francoistux.chatgpt.site';
    const direct=client?.code ? base+'?salon='+encodeURIComponent(client.code) : base;
    openDialog('fullscreen','Jouer en plein écran',
      `<p>Ouvrez le jeu directement dans Firefox, puis appuyez sur « Plein écran ».</p>${client?.code?'<p>Le lien ouvre votre salon. Votre siège est reconnu dans le navigateur où vous avez rejoint la table.</p>':''}`,
      `<a class="primary-button" href="${escape(direct)}" target="_blank" rel="noopener">Ouvrir le jeu</a>`);
  } else {
    toast('Le plein écran est indisponible. Ouvrez ce lien dans Firefox sur Android, puis réessayez.');
  }
}
async function toggleFullscreen() {
  if(fullscreenPending)return;
  const active=!!document.fullscreenElement;
  if(!active&&(!document.fullscreenEnabled||!document.documentElement?.requestFullscreen)) {
    fullscreenHelp();return;
  }
  fullscreenPending=true;syncFullscreenButton();
  try {
    // Request synchronously from the tap, before any await: Firefox requires user activation.
    // Use the document root so dialogs and toasts remain in the fullscreen subtree.
    if(active)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({navigationUI:'hide'});
  } catch {
    if(active)toast('Impossible de quitter le plein écran. Réessayez avec le bouton Retour du navigateur.');
    else fullscreenHelp();
  } finally {
    fullscreenPending=false;syncFullscreenButton();
  }
}
function tableViewButton() {
  const active=settings.tableView==='3d';
  return `<button type="button" class="icon-button table-view-button" data-action="toggle-table-view" aria-label="Table 3D" aria-pressed="${active}" title="Table 3D"><span class="table-view-label"><span>Table </span>3D</span><span class="view-switch-track" aria-hidden="true"></span></button>`;
}
function toggleTableView() {
  settings.tableView=settings.tableView==='3d'?'2d':'3d';
  document.documentElement.dataset.tableView=settings.tableView;
  persist();
  if(sequence) {
    // Recalculate the endpoints in the new perspective, at the same point in the action.
    render();
    document.querySelector('[data-action="toggle-table-view"]')?.focus({preventScroll:true});
  } else {
    document.querySelector('[data-action="toggle-table-view"]')?.setAttribute('aria-pressed',String(settings.tableView==='3d'));
  }
}
function cardEditionField(id) {
  return `<div class="field card-edition"><label for="${id}">Jeu de cartes</label><select id="${id}" data-field="card-edition"><option value="classic" ${settings.cardEdition==='classic'?'selected':''}>Classique</option><option value="chochodile" ${settings.cardEdition==='chochodile'?'selected':''}>Chochodile</option></select></div>`;
}
function setCardEdition(value) {
  settings.cardEdition = value === 'chochodile' ? 'chochodile' : 'classic';
  for (const select of document.querySelectorAll('select[data-field="card-edition"]')) {
    select.value = settings.cardEdition;
  }
  for (const face of document.querySelectorAll('img[data-card-face]')) {
    face.src = asset(Number(face.dataset.cardFace));
  }
}
function header() {
  const active=!!document.fullscreenElement;
  const label=active?'Quitter le plein écran':'Passer en plein écran';
  return `<nav class="floating-actions" aria-label="Menu du jeu"><button type="button" class="icon-button fullscreen-button" data-action="toggle-fullscreen" aria-label="${label}" title="${label}" aria-pressed="${active}" ${fullscreenPending?'disabled':''}>${fullscreenButtonContent()}</button>${tableViewButton()}${iconButton('home','home','Retour au salon')}${iconButton('rules','help','Règles et cartes')}${iconButton('toggle-voice',settings.voice?'sound':'mute',settings.voice?'Désactiver les voix':'Activer les voix',`aria-pressed="${settings.voice}"`)}${iconButton('settings','settings','Paramètres')}</nav>`;
}
function render() {
  const focusedReading = document.activeElement?.dataset?.action === 'continue-effect' ? document.activeElement : null;
  clearTimeout(botTimer);pauseSequence();
  clearFlightAnimations();
  if(screen==='online')renderOnline();else if(screen==='home')renderHome();else renderGame();
  renderCardFlight();scheduleBot();resumeSequence();
  if (focusedReading && !dialog.open) {
    const owner = focusedReading.dataset.owner;
    const card = document.querySelector(`[data-action="continue-effect"][data-owner="${owner}"]`) || document.querySelector('[data-action="continue-effect"]');
    card?.focus({preventScroll:true});
  }
}
function renderHome() {
  app.innerHTML=`${header()}<main class="home"><section class="home-intro"><div class="eyebrow">INTRIGUES À LA COUR</div><h1>Une lettre.<br>Tout peut basculer.</h1><p class="subtitle">Un peu d’audace, une pointe de déduction.<br>Gagnez les faveurs de la princesse.</p><div class="ornament" aria-hidden="true">◆</div></section><div class="home-layout"><div class="hero-cards" aria-label="Découvrez les cartes"><button class="hero-card" data-action="card-info" data-rank="1" aria-label="Découvrir le Garde">${imageCard(1)}</button><button class="hero-card" data-action="card-info" data-rank="9" aria-label="Découvrir la Princesse">${imageCard(9)}</button><button class="hero-card" data-action="card-info" data-rank="8" aria-label="Découvrir la Comtesse">${imageCard(8)}</button><span class="hero-caption">21 cartes · 20 minutes</span></div><section class="setup-panel" aria-labelledby="setup-title">${menuMode==='solo'?`<h2 id="setup-title">Partie solo</h2>${cardEditionField('home-card-edition')}<div class="field"><label id="count-label">Adversaires IA</label><div class="player-count" role="group" aria-labelledby="count-label">${[2,3,4,5,6].map(n=>`<button data-action="count" data-count="${n}" aria-pressed="${count===n}">${n-1}</button>`).join('')}</div></div><div class="field"><label for="solo-level">Difficulté des adversaires</label><select id="solo-level" data-field="solo-level" aria-describedby="solo-level-hint">${difficultyOptions(soloDifficulty)}</select><p class="difficulty-hint" id="solo-level-hint">${difficultyHints[soloDifficulty]}</p></div><button class="primary-button" data-action="start">Commencer la partie</button><button class="text-button" data-action="home">Retour</button>`:`<h2 id="setup-title">À vous de jouer</h2>${cardEditionField('home-card-edition')}<div class="mode-choices"><button class="mode-choice" data-action="solo"><strong>Jouer en solo</strong><span>Affrontez jusqu’à cinq IA.</span></button><button class="mode-choice" data-action="online"><strong>Jouer en ligne</strong><span>Créez ou rejoignez une table entre amis.</span></button></div>`}</section></div><footer class="home-footer"><span>Love Letter · Édition 2019</span><button class="text-button" data-action="rules">Découvrir les règles <span aria-hidden="true">↗</span></button></footer></main>`;
}
function tokens(p) {
  return `<span class="tokens" aria-label="${p.score} faveur${p.score!==1?'s':''} sur ${state.targetScore}">${Array.from({length:state.targetScore},(_,i)=>`<span class="token ${i<p.score?'earned':''}">${i<p.score?'<img src="./assets/favor_token.webp" alt="" width="20" height="20">':'<span></span>'}</span>`).join('')}</span>`;
}
function viewerIndex() { return state?.viewer ?? 0; }
function isHumanTurn() { return !sequence && state && state.current===viewerIndex() && !client?.locked && !state.players[state.current].bot && ['draw','play','chancellor'].includes(state.phase); }
function selectTargets() {return selected===null?[]:validTargets(state,state.players[state.current].hand[selected]);}
function playerStatus(p) {
  const f=sequence?.frames[sequence.index];
  const expiry=f?.motion==='handmaid-expiration'&&f.actor===p.id?', fin de la protection de la Servante':'';
  return `${p.score} faveur${p.score!==1?'s':''}, ${p.alive?'en lice':'éliminé'}${p.protected?', protégé par la Servante':''}${p.spy&&p.alive?', Espionne en jeu':''}${expiry}`;
}
function visiblePlayer(index) {
  if (sequence?.frames[sequence.index].motion === 'handmaid-expiration') return sequence.after.players[index];
  return state.players[index];
}
function seatHand(p, player, showdown) {
  if (!p.alive) return '<span class="out-symbol" aria-hidden="true">✕</span>';
  return p.hand.map((rank, index) => {
    const slot = handSlot(player, index, showdown && Number.isInteger(rank) ? rank : 'back');
    // Turn during the first half of the reveal and hold the face still for the rest.
    const turnStyle = slot.reveal ? ` style="--turn-duration:${sequence.frames[sequence.index].duration / 2}ms"` : '';
    return `<span class="hand-slot ${slot.hidden?'is-departing':slot.reveal?'is-turning':''}" data-hand-index="${index}"${turnStyle} ${slot.hidden?'aria-hidden="true"':''}>${imageCard(slot.rank,'card-back')}</span>`;
  }).join('');
}
function ownHandCard(rank, index, myTurn) {
  const slot = handSlot(viewerIndex(), index, rank);
  const name = cardName(slot.rank);
  const selectable = myTurn && state.phase === 'play';
  const playableClass = selectable ? (legalCardIndexes(state).includes(index) ? 'is-playable' : 'unplayable') : '';
  return `<button class="hand-card ${slot.hidden?'is-departing':''} ${selected===index?'selected':''} ${playableClass}" data-action="select-card" data-index="${index}" data-rank="${slot.rank}" ${sequence?'disabled':''} ${slot.hidden?'aria-hidden="true"':''} aria-label="${escape(`${name}, valeur ${slot.rank}${selected===index?', sélectionnée':''}`)}" aria-pressed="${selected===index}">${imageCard(slot.rank)}<span class="card-caption">${escape(name)}</span></button>`;
}
function seat(p,i) {
  const targeting=isHumanTurn() && selected!==null && selectTargets().includes(i);
  const showdown=state.roundResult?.reason==='deckEmpty';
  const end=['roundEnd','gameEnd'].includes(state.phase);
  const absent=client?.room?.seats[i]?.online===false;
  const current=sequence?.frames[sequence.index].motion==='handmaid-expiration'?sequence.after.current:state.current;
  return `<button type="button" class="player-seat ${i===current&&!end?'is-current':''} ${sequenceClass(i)} ${!p.alive?'is-out':''} ${targeting?'is-targetable':''}" data-action="${targeting?'target':'none'}" data-player="${i}" ${targeting?'':'disabled'} aria-label="${escape(`${targeting?`Cibler ${p.name}`:p.name}, ${playerStatus(p)}`)}"><span class="player-heading"><span class="player-name">${escape(p.name)}</span>${!p.alive?'<span class="player-tag">Éliminé</span>':absent?'<span class="player-tag">Absent</span>':''}</span>${tokens(p)}<span class="mini-hand">${seatHand(p,i,showdown)}</span>${activeEffects(p,i)}${seatSpeech(i)}</button>`;
}
function activeEffects(p,owner) {
  const spyActive=p.alive&&p.spy&&state.players.filter((_,i)=>visiblePlayer(i).alive&&visiblePlayer(i).spy).length===1;
  const flight=sequence?.frames[sequence.index];
  const arriving=flight?.stage==='travel'&&flight.destination==='effect'&&flight.actor===owner?flight:null;
  const leaving=flight?.motion==='handmaid-expiration'&&flight.actor===owner?flight:null;
  const placed=[...p.tableCards];
  if(leaving)placed.splice(leaving.effectIndex,0,4);
  if(arriving)placed[arriving.effectIndex]=arriving.card;
  const slots=placed.map((rank,index)=>{
    const active=rank===4?p.alive&&p.protected&&index===placed.lastIndexOf(4):spyActive;
    const incoming=arriving?.effectIndex===index;
    const outgoing=leaving?.effectIndex===index;
    const label=rank===4?`Servante : ${active?'protection active':p.alive?'protection expirée':'joueur éliminé'}`
      :`Espionne : ${!p.alive?'joueur éliminé':spyActive?'bonus actif':'bonus disputé'}`;
    return `<span class="effect-slot ${outgoing?'is-departing':incoming?'is-arriving':active?'':'is-inactive'}" data-effect-index="${index}" data-effect-rank="${rank}" ${incoming||outgoing?'aria-hidden="true"':`title="${escape(label)}"`}>${incoming||outgoing?'':imageCard(rank,'effect-card',label)}</span>`;
  }).join('')||'<span class="effect-slot is-empty" aria-hidden="true"></span>';
  return `<span class="active-effects" data-effect-owner="${owner}">${slots}</span>`;
}
function sequenceClass(i) {
  const f=sequence?.frames[sequence.index];
  if (!f) return '';
  const showTarget = f.stage !== 'travel' || f.motion === 'forced-discard' || f.motion === 'handmaid-expiration';
  return `${f.actor===i?'is-acting':''} ${showTarget&&f.target===i?'is-affected':''} ${f.loser===i?'is-eliminating':''}`;
}
function seatSpeech(i) {
  const f=sequence?.frames[sequence.index];
  return f?.speech&&f.target===i?`<span class="seat-speech" role="status">${escape(f.speech)}</span>`:'';
}
const HELP_SUMMARIES=['Bonus de faveur','Deviner une carte','Voir une main','Comparer deux mains','Protection','Défausser et repiocher','Garder une carte sur trois','Échanger deux mains','Obligatoire avec 5 ou 7','Défaussée : élimination'];
function isGuardGuessing() {
  return guardTarget!==null&&isHumanTurn()&&selected!==null&&state.players[state.current].hand[selected]===1;
}
function renderHelp() {
  if(!isGuardGuessing())return '';
  return `<aside class="help-card is-guessing" aria-label="Choix du Garde"><header><h2>${escape(state.players[guardTarget].name)} ?</h2><small>Garde</small></header><div class="help-list">${CARDS.map(c=>`<button class="help-entry" data-action="guess" data-rank="${c.rank}" ${c.rank===1?'disabled':''} aria-label="${escape('Annoncer '+c.name)}"><strong>${c.rank}</strong><span class="help-name">${escape(c.name)}<small>${HELP_SUMMARIES[c.rank]}</small></span><span class="help-count">×${c.count}</span></button>`).join('')}</div><button class="text-button" data-action="cancel-guess">Annuler</button></aside>`;
}
// Keep original slots as anchors while a card is in flight. Change their contents
// only after it lands, using the information this viewer was allowed to receive.
function handSlot(player, index, rank) {
  const slot = {rank, hidden:false, reveal:false};
  if (!sequence) return slot;
  const current = sequence.frames[sequence.index];
  if (current.motion === 'handmaid-expiration') return slot;
  for (let i = 0; i <= sequence.index; i++) {
    const f = sequence.frames[i];
    if (f.stage === 'travel' && f.actor === player && f.fromHandIndex === index) slot.hidden = true;
    const exchanged = f.motion === 'king-exchange' &&
      ((player === f.actor && index === f.actorHandIndex) || (player === f.target && index === 0));
    const replaced = f.destination === 'hand' && player === f.target && index === f.toHandIndex;
    if (exchanged || replaced) {
      slot.hidden = i === sequence.index;
      if (!slot.hidden) slot.rank = player === viewerIndex() ? f.arrivalRank ?? 'back' : 'back';
    }
  }
  if (current.tableReading && current.cards.some(card => card.owner === player && card.handIndex === index)) {
    slot.hidden = true;
  }
  if (!slot.hidden && current.target === player && current.kind === 'guard' &&
      (current.stage === 'reveal' || (current.stage === 'result' && current.loser === player))) {
    slot.rank = current.cards[0].rank;
    slot.reveal = current.stage === 'reveal' && player !== viewerIndex();
  }
  return slot;
}
function visibleDiscard() {
  let rank=state.lastDiscardCard===undefined?state.lastPlayedCard:state.lastDiscardCard;
  // The public discard histories also include Spies and Handmaids kept at a seat.
  let size=state.players.reduce((sum,p)=>sum+(p.discard?.length??0)-(p.tableCards?.length??0),0);
  for(const frame of sequence?.frames.slice(0,sequence.index)||[]) {
    if(frame.stage==='travel'&&frame.destination==='discard'){rank=frame.card;size++;}
    if(frame.tableReading==='exit'&&Number.isInteger(frame.revealed)){rank=frame.revealed;size++;}
    if(frame.fromZone==='discard'&&frame.destination==='effect'){rank=frame.fallbackDiscardCard;size--;}
  }
  const current=sequence?.frames[sequence.index];
  if(current?.fromZone==='discard'&&current.destination==='effect'){rank=current.fallbackDiscardCard;size--;}
  return {rank, size:Number.isInteger(rank)?Math.max(1,size):0};
}
function clearFlightAnimations() {
  flightAnimations.forEach(animation=>animation.cancel());flightAnimations=[];
}
function handAnchor(player, index) {
  return player === viewerIndex() ? `.hand-card[data-index="${index}"] img`
    : `.player-seat[data-player="${player}"] [data-hand-index="${index}"] img`;
}
function cardFlights(f) {
  if (!f?.motion) return [];
  if (f.tableReading) {
    return f.cards.map(card => {
      const reading = `.reading-card[data-owner="${card.owner}"] > img`;
      const hand = handAnchor(card.owner, card.handIndex);
      const handRank = card.owner === viewerIndex() ? card.rank : 'back';
      if (f.tableReading === 'enter') {
        return {from:hand, to:reading, destination:'reading', startRank:handRank, endRank:card.rank, arc:true};
      }
      const discarded = card.owner === f.loser;
      return {
        from:reading, to:discarded ? '.discard-slot' : hand, destination:discarded ? 'discard' : 'hand',
        startRank:card.rank, endRank:discarded ? f.revealed ?? 'back' : handRank, arc:true,
      };
    });
  }
  if (f.motion === 'king-exchange') {
    const seats = [f.actor, f.target], indices = [f.actorHandIndex, 0];
    return seats.map((sender, i) => {
      const receiver = seats[1-i];
      return {
        from: handAnchor(sender, indices[i]), to: handAnchor(receiver, indices[1-i]), destination:'hand',
        startRank:sender === viewerIndex() ? state.players[sender].hand[indices[i]] ?? 'back' : 'back',
        endRank:receiver === viewerIndex() ? f.arrivalRank ?? 'back' : 'back', arc:true,
      };
    });
  }
  if (f.motion === 'replacement-draw' || f.motion === 'turn-draw') {
    return [{from:f.source === 'reserve' ? '.reserve-card img' : '.draw-pile',
      to:handAnchor(f.target, f.toHandIndex), destination:'hand', startRank:'back',
      endRank:f.target === viewerIndex() ? f.arrivalRank ?? 'back' : 'back'}];
  }
  const effect = `.active-effects[data-effect-owner="${f.actor}"] .effect-slot[data-effect-index="${f.effectIndex}"]`;
  const from = f.fromZone === 'effect' ? effect : f.fromZone === 'discard' ? '.discard-slot img' : handAnchor(f.actor, f.fromHandIndex);
  return [{from, to:f.destination === 'effect' ? effect : '.discard-slot', destination:f.destination,
    startRank:f.faceDown ? 'back' : f.card, endRank:f.card}];
}
function flightTurn(f, flight) {
  const reveals = flight.startRank === 'back' && Number.isInteger(flight.endRank);
  const conceals = Number.isInteger(flight.startRank) && flight.endRank === 'back';
  // Read an incoming private face only when it is on the mat. On return, close
  // a private face before leaving the mat and reveal a public discard on landing.
  const revealOnArrival = reveals && (flight.destination === 'hand' || !!f.tableReading);
  const privateExchange = settings.tableView === '3d' && f.motion === 'king-exchange' && Number.isInteger(f.arrivalRank);
  const waitAtSource = privateExchange || (conceals && f.tableReading === 'exit');
  return {
    flip: reveals ? 'reveal' : conceals ? 'conceal' : 'none',
    start: revealOnArrival ? .79 : waitAtSource ? 0 : .12,
    end: revealOnArrival ? 1 : conceals ? (waitAtSource ? .23 : .38) : .78,
    waitAtSource, waitAtDestination:privateExchange || revealOnArrival,
  };
}
function renderCardFlight() {
  const f = sequence?.frames[sequence.index];
  const flights = cardFlights(f);
  if (!flights.length) return;
  const board = document.querySelector('.game');
  if (!board) return;
  const origin = board.getBoundingClientRect();
  const reducedMotion = settings.motion === 'off' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const table3d = document.documentElement?.dataset?.tableView === '3d';
  if (f.tableReading === 'exit') {
    // The card played to trigger this effect has already left the hand. Release
    // its original space so the returning card arrives at its final position.
    const played = sequence.frames[0];
    const original = document.querySelector(handAnchor(played.actor, played.fromHandIndex));
    const usedSlot = original?.closest?.('.hand-card, .hand-slot');
    if (usedSlot) usedSlot.hidden = true;
  }
  flights.forEach((flight,index) => {
    const turn = flightTurn(f, flight);
    const selector = flights.length === 1 ? '.card-flight' : `.card-flight[data-flight-index="${index}"]`;
    const card = document.querySelector(selector), source = document.querySelector(flight.from), destination = document.querySelector(flight.to);
    if (!card || !source || !destination) return;
    const start = source.getBoundingClientRect(), end = destination.getBoundingClientRect();
    if (!start.width || !end.width || !end.height) return;
    Object.assign(card.style,{left:`${end.left-origin.left}px`,top:`${end.top-origin.top}px`,width:`${end.width}px`,height:`${end.height}px`});
    if (reducedMotion || !card.animate) return;

    const dx = start.left-end.left, dy = start.top-end.top, sx = start.width/end.width, sy = start.height/end.height;
    const initialPose = `translate(${dx}px,${dy}px) scale(${sx},${sy})`;
    const keyframes = [{transform:initialPose,offset:0}];
    if (turn.waitAtSource) keyframes.push({transform:initialPose,offset:.23});
    if (flight.arc || table3d) {
      const length = Math.hypot(dx,dy) || 1;
      const bend = flight.arc ? Math.min(38,length*.16) : 0;
      const lift = table3d ? Math.min(40,length*.13) : 0;
      const x = dx/2 - dy*bend/length, y = dy/2 + dx*bend/length - lift;
      const tilt = table3d ? ' perspective(850px) translateZ(22px) rotateX(-8deg)' : '';
      keyframes.push({transform:`translate(${x}px,${y}px) scale(${(1+sx)/2},${(1+sy)/2})${tilt}`,offset:turn.waitAtSource ? .5 : .45});
    }
    keyframes.push({transform:'translate(0,0) scale(1,1)',offset:turn.waitAtDestination ? .79 : 1});
    if (turn.waitAtDestination) keyframes.push({transform:'translate(0,0) scale(1,1)',offset:1});
    const options = {duration:f.travelDuration,easing:'cubic-bezier(.28,.1,.72,.9)',fill:'both'};
    flightAnimations.push(card.animate(keyframes,options));
    const caption = card.querySelector('.flight-caption');
    if (flight.destination !== 'hand' && !f.tableReading && caption) {
      flightAnimations.push(caption.animate([{opacity:0,offset:0},{opacity:0,offset:.78},{opacity:1,offset:1}],options));
    }
    if (turn.flip !== 'none') {
      const first = turn.flip === 'reveal' ? 'rotateY(180deg)' : 'rotateY(0deg)';
      const last = turn.flip === 'reveal' ? 'rotateY(0deg)' : 'rotateY(180deg)';
      const flip = [{transform:first,offset:0},{transform:first,offset:turn.start},{transform:last,offset:turn.end}];
      if (turn.end < 1) flip.push({transform:last,offset:1});
      flightAnimations.push(card.querySelector('.flight-card-inner').animate(flip,options));
    }
  });
  const elapsed = Math.max(0,f.duration-frameRemaining);
  flightAnimations.forEach(animation=>{animation.pause();animation.currentTime=Math.min(elapsed,f.travelDuration);});
}
function sequencePauseButton() {
  if(client)return '<button class="sequence-pause text-button" data-action="online-skip">Voir la table actuelle</button>';
  return `<button class="sequence-pause text-button" data-action="toggle-sequence-pause" aria-pressed="${sequencePaused}">${sequencePaused?'Reprendre':'Pause'}</button>`;
}
// These are places on the table: travel frames use the exact same image boxes
// for their endpoints. Only a player entitled to read can advance the hold.
function renderTableReading(frame) {
  const holding = frame.tableReading === 'hold';
  const canContinue = holding && frame.awaitContinue;
  const baron = frame.kind === 'baron';
  const role = baron ? 'Baron' : 'Prêtre';
  const cards = frame.cards.map(({owner, label, rank}) => {
    const known = holding && Number.isInteger(rank);
    const value = known ? `${rank} · ${cardName(rank)}` : '';
    const ownerName = owner === viewerIndex() ? 'Vous' : label;
    const caption = `<span class="reading-caption"><span class="reading-owner">${escape(ownerName)}</span>${value ? `<strong>${escape(value)}</strong>` : ''}</span>`;
    const image = imageCard(known ? rank : 'back', 'reading-face', holding ? (value || 'Carte face cachée') : '');
    if (canContinue) {
      const description = `${label}, ${value || 'carte face cachée'}. ${baron ? 'Terminer la comparaison' : 'Rendre la carte'}.`;
      return `<button type="button" class="reading-card" data-owner="${owner}" data-action="continue-effect" aria-label="${escape(description)}">${image}${caption}</button>`;
    }
    return `<div class="reading-card" data-owner="${owner}"${holding ? '' : ' aria-hidden="true"'}>${image}${caption}</div>`;
  }).join('');
  let message = '';
  if (canContinue) message = baron ? 'Touchez une carte pour terminer la comparaison.' : 'Touchez la carte pour la rendre.';
  if (baron && frame.tableReading === 'exit') {
    message = Number.isInteger(frame.loser) ? `${state.players[frame.loser].name} défausse sa carte.` : 'Égalité · chacun reprend sa carte.';
  }
  return `<section class="table-reading" data-phase="${frame.tableReading}" aria-label="${role}"><div class="reading-lane"><div class="reading-cards">${cards}</div><p class="reading-hint" aria-live="polite">${escape(message)}</p></div></section>`;
}
function renderTheatre() {
  const f=sequence?.frames[sequence.index];
  if(!f) {
    const last=state.lastAction;
    if(state.phase==='draw' && ['guard','baron','prince'].includes(last?.type)) {
      return `<p class="table-recap">${escape(last.text)}</p>`;
    }
    return '';
  }
  if (f.tableReading) return renderTableReading(f);
  if (f.motion === 'turn-draw') return '';
  const controls=`<div class="sequence-controls">${sequencePauseButton()}</div>`;
  if(f.stage==='travel' && !f.title && !f.text)return controls;
  // The two cards themselves carry the exchange, and the drawn card travels from its pile.
  const inFlight=f.stage==='draw'||f.stage==='exchange'||f.stage==='travel';
  const cards=inFlight?[]:f.cards||[];
  const title=f.title?`<h2 class="action-title">${escape(f.title)}</h2>`:'';
  const details=f.text?`<p class="action-result">${escape(f.text)}</p>`:'';
  const figures=cards.map(c=>{
    const value=Number.isInteger(c.rank)?`<strong>${c.rank} · ${escape(cardName(c.rank))}</strong>`:'';
    return `<div class="animated-card">${imageCard(c.rank)}<span>${escape(c.label)}${value}</span></div>`;
  }).join('');
  return `<section class="action-theatre kind-${escape(f.kind)} stage-${escape(f.stage||'')}" aria-label="Effet de la carte"><div class="effect-content" role="status" aria-live="polite">${title}${figures?`<div class="action-cards">${figures}</div>`:''}${details}</div></section>${controls}`;
}
function renderFlight() {
  const frame = sequence?.frames[sequence.index];
  return cardFlights(frame).map((flight,index) => {
    const turn = flightTurn(frame,flight);
    const rank = typeof flight.endRank === 'number' ? flight.endRank : flight.startRank;
    const visibleName = typeof flight.endRank === 'number' ? `${flight.endRank} · ${cardName(flight.endRank)}` : 'Carte face cachée';
    const conceal = typeof flight.startRank === 'number' && flight.endRank === 'back';
    const caption = flight.destination === 'hand' || frame.tableReading ? '' : `<span class="flight-caption">${escape(visibleName)}</span>`;
    const accessibility = frame.tableReading ? 'aria-hidden="true"' : `role="img" aria-label="${escape(visibleName)}"`;
    return `<div class="card-flight" data-destination="${flight.destination}" data-flight-index="${index}" data-motion="${frame.motion}" data-source-selector="${escape(flight.from)}" data-target-selector="${escape(flight.to)}" data-flight-duration="${frame.travelDuration}" data-flip="${turn.flip}" data-flip-start="${turn.start}" data-flip-end="${turn.end}" ${conceal?'data-turn-down':''} ${accessibility}><div class="flight-card-inner"><div class="flight-front">${imageCard(rank)}</div><div class="flight-back">${imageCard('back')}</div></div>${caption}</div>`;
  }).join('');
}
function renderGame() {
  if(!state){screen='home';renderHome();return;}
  const viewer=viewerIndex(),me=visiblePlayer(viewer),end=['roundEnd','gameEnd'].includes(state.phase),myTurn=isHumanTurn();
  const selfTarget=myTurn&&selected!==null&&selectTargets().includes(viewer);
  const {rank:last,size:discardSize}=visibleDiscard();
  const replacement=sequence?.frames.slice(0,sequence.index+1).find(f=>f.motion==='replacement-draw');
  const deckSize=state.deck.length-(replacement?.source==='deck'?1:0);
  const reserveUsed=replacement?.source==='reserve'||state.reserve===null||state.hasReserve===false;

  app.innerHTML=`${header()}<div class="game-shell${isGuardGuessing()?' is-guessing':''} ${settings.motion==='off'?'motion-off':''}"><main class="game ${sequence?'is-animating':''}">${client?'<div class="online-table-head">'+renderOnlineBar():''}<div class="opponents" style="--opponents:${state.players.length-1}">${Array.from({length:state.players.length-1},(_,i)=>(viewer+i+1)%state.players.length).map(i=>seat(visiblePlayer(i),i)).join('')}</div>${client?'</div>':''}<div class="table-center"><div class="table-piles"><div class="reserve-zone"><div class="reserve-card${reserveUsed?' is-spent':''}">${imageCard('back')}<span>Réserve</span></div>${state.publicRemoved.length?`<div class="removed-cards" role="img" aria-label="Trois cartes écartées face cachée">${state.publicRemoved.map(()=>imageCard('back','card-image','Carte écartée face cachée')).join('')}<span>Écartées</span></div>`:''}</div><div class="pile-area"><button class="draw-pile ${myTurn&&state.phase==='draw'?'can-draw':''}" data-action="draw" style="--stack-depth:${Math.min(deckSize,16)}px" ${myTurn&&state.phase==='draw'?'':'disabled'} aria-label="Piocher une carte, ${deckSize} cartes restantes">${deckSize?imageCard('back','pile-card'):'<span class="empty-discard"></span>'}<span class="pile-count">${deckSize}</span></button></div><div class="last-play" aria-label="Défausse" data-stack-size="${discardSize}"><div class="discard-slot">${last!==null&&last!==undefined?`<button data-action="card-info" data-rank="${last}" aria-label="Voir ${escape(cardName(last))}">${imageCard(last)}</button>`:'<div class="empty-discard"><span aria-hidden="true">✧</span></div>'}</div>${last!==null&&last!==undefined?`<span class="discard-caption">${last} · ${escape(cardName(last))}</span>`:''}</div></div>${renderTheatre()}</div>${end?renderResults():`<section class="human-zone"><button type="button" class="human-header ${selfTarget?'is-targetable':''} ${sequenceClass(viewer)}" data-action="${selfTarget?'target':'none'}" data-player="${viewer}" ${selfTarget?'':'disabled'} aria-label="${escape(`${selfTarget?`Cibler ${me.name} (vous-même)`:me.name}, ${playerStatus(me)}`)}"><span class="human-name">${escape(me.name)}</span>${tokens(me)}${activeEffects(me,viewer)}${seatSpeech(viewer)}</button>${!me.alive?'<div class="eliminated-message"><h2>Éliminé</h2></div>':state.phase==='chancellor'&&myTurn?renderChancellor():`<div class="hand">${me.hand.map((rank,i)=>ownHandCard(rank,i,myTurn)).join('')}</div>${renderActionPanel(myTurn)}`}</section>`}${renderFlight()}</main>${renderHelp()}</div>`;
}
function renderActionPanel(myTurn) {
  if(selected===null||!myTurn)return '';
  const rank=state.players[state.current].hand[selected],needsTarget=[1,2,3,5,7].includes(rank)&&validTargets(state,rank).length;
  return `<div class="action-panel"><div class="action-controls">${needsTarget?'':`<button class="primary-button" data-action="play-selected">Jouer ${escape(cardName(rank))}</button>`}<button class="text-button" data-action="cancel-selection">Annuler</button></div></div>`;
}
function renderChancellor() {
  const hand=state.players[state.current].hand;
  return `<div class="chancellor-panel"><h2>Le choix du Chancelier</h2><div class="chancellor-cards">${hand.map((rank,i)=>`<button class="choice-card ${chancellorKeep===i?'selected':''}" data-action="chancellor-keep" data-index="${i}" aria-pressed="${chancellorKeep===i}" aria-label="Garder ${escape(cardName(rank))}">${imageCard(rank)}<span>${chancellorKeep===i?'À garder':'Garder'}</span></button>`).join('')}</div>${chancellorKeep!==null?`<div class="chancellor-order"><span>Sous la pioche, dans l’ordre de future pioche :</span><strong>${chancellorOrder.map(i=>escape(cardName(hand[i]))).join(' → ')}</strong>${chancellorOrder.length>1?'<button class="text-button" data-action="chancellor-swap">Inverser l’ordre</button>':''}</div><button class="primary-button" data-action="chancellor-confirm">Confirmer mon choix</button>`:''}</div>`;
}
function renderResults() {
  const result=state.roundResult,gameEnd=state.phase==='gameEnd';
  const winners=gameEnd?state.gameWinners:result.winners;
  const winningNames=winners.map(i=>state.players[i].name).join(' et ');
  return `<section class="results-panel"><img class="result-seal" src="./assets/favor_token.webp" alt="" width="64" height="64"><div class="eyebrow">${gameEnd?'LA PARTIE EST REMPORTÉE':'UNE FAVEUR DE PLUS'}</div><h2>${escape(winningNames)}</h2><p>${gameEnd?`${winners.length>1?'Victoire partagée.':'La princesse a fait son choix.'}`:result.reason==='lastPlayer'?'Dernier joueur en lice.':result.winners.length>1?'Les mains les plus fortes sont à égalité.':'La main la plus forte remporte la manche.'}</p>${result.spyWinner!==null&&result.spyWinner!==undefined?`<p class="spy-result">Espionne : +1 faveur pour ${escape(state.players[result.spyWinner].name)}.</p>`:''}<div class="results-scores">${state.players.map((p,i)=>`<div class="score-row ${winners.includes(i)?'winner':''}"><span>${escape(p.name)}</span><span>${p.alive?((i===viewerIndex()||result.reason==='deckEmpty')&&Number.isInteger(p.hand[0])?`${p.hand[0]} · ${escape(cardName(p.hand[0]))}`:'En lice'):'Éliminé'}</span><strong>${p.score} / ${state.targetScore}</strong></div>`).join('')}</div>${client&&!isHost()?'<p>En attente de l’hôte.</p>':`<button class="primary-button" data-action="${gameEnd?'replay':'next-round'}" ${client?.locked?'disabled':''}>${gameEnd?'Rejouer avec cette table':'Manche suivante'}</button>`}${gameEnd&&!client?'<button class="text-button" data-action="home">Retour au salon</button>':''}</section>`;
}
function openDialog(type,title,content,footer='') {
  clearTimeout(botTimer);pauseSequence();dialogType=type;
  dialog.innerHTML=`<div class="dialog-shell"><div class="dialog-header"><h2 id="dialog-title">${title}</h2>${iconButton('close-dialog','close','Fermer')}</div><div class="dialog-body">${content}</div>${footer?`<div class="dialog-footer">${footer}</div>`:''}</div>`;
  if(!dialog.open)dialog.showModal();
}
function closeDialog() {
  dialog.close();dialogType=null;render();
  if (sequence?.frames[sequence.index]?.awaitContinue && document.activeElement?.dataset?.action !== 'continue-effect') {
    document.querySelector('[data-action="continue-effect"]')?.focus({preventScroll:true});
  }
}
function showRules() {
  openDialog('rules','Les secrets de la cour',`<div class="rules-summary"><p><strong>Piochez une carte, puis jouez-en une.</strong> Vous gardez toujours une carte en main. Résolvez son effet, puis passez au joueur suivant.</p><p>La manche s’arrête lorsqu’il ne reste qu’un joueur ou lorsque la pioche est vide après résolution du tour. La main la plus forte gagne une faveur. En cas d’égalité, chaque gagnant en reçoit une.</p><div class="rules-table"><span>Joueurs</span><b>2</b><b>3</b><b>4</b><b>5</b><b>6</b><span>Faveurs</span><b>6</b><b>5</b><b>4</b><b>3</b><b>3</b></div><p>Une carte reste secrètement en réserve. À deux joueurs, trois cartes supplémentaires sont écartées face cachée dans cette version. Le gagnant commence la manche suivante ; en cas d’égalité, l’un des gagnants est tiré au sort.</p></div><div class="rules-grid">${CARDS.map(c=>`<article class="rule-card">${imageCard(c.rank)}<div class="rule-copy"><h3>${c.rank} · ${escape(c.name)} <span>×${c.count}</span></h3><p>${escape(c.description)}</p></div></article>`).join('')}</div><div class="rules-summary"><p><strong>Protection :</strong> les cartes ne peuvent pas viser un joueur protégé par la Servante. Si tous les adversaires sont protégés, le Garde, le Prêtre, le Baron et le Roi sont joués sans effet ; le Prince doit vous cibler.</p><p><strong>Espionne :</strong> le seul joueur encore en lice qui en a joué ou défaussé une gagne une faveur supplémentaire, même sans gagner la manche. Deux Espionnes ne donnent jamais deux bonus.</p><p><strong>Prince :</strong> une carte défaussée n’applique pas son effet, sauf la Princesse qui élimine. Si la pioche est vide, prenez la carte de réserve.</p><p><strong>Chancelier :</strong> piochez jusqu’à deux cartes, gardez-en une, puis remettez les autres dessous dans l’ordre choisi. La Comtesse n’impose rien pendant ce choix.</p><p><strong>Victoire :</strong> atteindre le seuil de faveurs remporte la partie. Plusieurs joueurs peuvent gagner simultanément.</p><p><a href="https://images.zmangames.com/filer_public/5b/6c/5b6c17d7-7e0e-4b70-a311-9a6c32066010/ll-rulebook.pdf" target="_blank" rel="noopener noreferrer">Livret officiel de l’édition 2019 ↗</a></p><p class="keyboard-help">Clavier : N nouvelle partie · C nombre d’adversaires IA au salon · Q salon · Échap fermer · Entrée activer un bouton.</p></div>`);
}
function showCardInfo(rank) {
  openDialog('card',escape(cardName(rank)),`<div class="card-detail">${imageCard(rank,'secret-card')}<p>${escape(CARDS[rank].description)}</p><span>${CARDS[rank].count} exemplaire${CARDS[rank].count>1?'s':''} dans le paquet</span></div>`);
}
function showSettings() {
  openDialog('settings','Paramètres',`<div class="settings-form">${cardEditionField('settings-card-edition')}<div class="field"><label for="player-name">Votre prénom</label><input id="player-name" data-field="name" value="${escape(playerName)}" maxlength="20" autocomplete="given-name"></div><div class="field"><label for="starting-player">Premier joueur</label><select id="starting-player" data-field="starting-player"><option value="random" ${startingPlayer==='random'?'selected':''}>Au hasard</option>${Array.from({length:count},(_,i)=>`<option value="${i}" ${String(startingPlayer)===String(i)?'selected':''}>${i===0?'Vous':`IA ${i}`}</option>`).join('')}</select><small>Le prénom et le premier joueur s’appliquent à la prochaine partie.</small></div><label class="setting-row"><span><strong>Effets sonores</strong><small>Un son discret pour les cartes et les faveurs.</small></span><input type="checkbox" data-setting="sound" ${settings.sound?'checked':''}></label><label class="setting-row"><span><strong>Annonces vocales</strong><small>${'speechSynthesis' in window?'Voix françaises disponibles sur votre appareil.':'La synthèse vocale n’est pas disponible dans ce navigateur.'}</small></span><input type="checkbox" data-setting="voice" ${settings.voice?'checked':''} ${'speechSynthesis' in window?'':'disabled'}></label><div class="field"><label for="bot-speed">Rythme de la partie</label><select id="bot-speed" data-setting="speed"><option value="calm" ${settings.speed==='calm'?'selected':''}>Calme</option><option value="very-slow" ${settings.speed==='very-slow'?'selected':''}>Très lent</option></select></div><div class="field"><label for="animation-style">Transitions visuelles</label><select id="animation-style" data-setting="motion"><option value="soft" ${settings.motion==='soft'?'selected':''}>Déplacements doux</option><option value="off" ${settings.motion==='off'?'selected':''}>Sans animation</option></select></div></div>`);
}
function startGame(replay=false) {
  if(client)return;
  cancelSequence();
  let players;
  if(replay&&state){players=state.players.map((p,i)=>({name:i===0?playerName.trim()||'François':p.name,bot:i>0,difficulty:soloDifficulty}));}
  else {
    const uniqueNames=[...new Set(names)].filter(n=>n.toLowerCase()!==playerName.toLowerCase());
    for(let i=uniqueNames.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[uniqueNames[i],uniqueNames[j]]=[uniqueNames[j],uniqueNames[i]];}
    players=Array.from({length:count},(_,i)=>({name:i===0?playerName.trim()||'François':uniqueNames[i-1]||`IA ${i}`,bot:i>0,difficulty:soloDifficulty}));
  }
  state=createGame(players,startingPlayer!=='random'&&Number(startingPlayer)<players.length?{startingPlayer:Number(startingPlayer)}:{});guardTarget=null;screen='game';selected=null;chancellorKeep=null;
  if(dialog.open)dialog.close();dialogType=null;persist();render();window.scrollTo?.({top:0});tone('draw');
  speak(`Bienvenue à la cour. ${players.slice(1).map(p=>p.name).join(', ')} vous rejoignent.`);
}
function cancelSequence() {
  clearFlightAnimations();clearTimeout(sequenceTimer);sequenceTimer=null;sequence=null;sequencePaused=false;frameRemaining=0;
}
function pauseSequence() {
  flightAnimations.forEach(animation=>animation.pause());
  if(sequenceTimer!==null){clearTimeout(sequenceTimer);sequenceTimer=null;frameRemaining=Math.max(0,frameRemaining-(Date.now()-frameStarted));}
}
function resumeSequence() {
  if(!sequence||sequencePaused||sequenceTimer!==null||dialog.open||document.hidden)return;
  const f=sequence.frames[sequence.index];
  if(f.awaitContinue)return;
  flightAnimations.forEach(animation=>{if(animation.currentTime<f.travelDuration)animation.play();});
  frameStarted=Date.now();
  sequenceTimer=setTimeout(advanceSequence,frameRemaining);
}
function advanceSequence() {
  if(!sequence)return;
  clearTimeout(sequenceTimer);sequenceTimer=null;
  sequence.index++;
  if(sequence.index===sequence.frames.length){
    const wasDraw = sequence.frames[0].motion === 'turn-draw';
    state=sequence.after;sequence=null;frameRemaining=0;
    if(client)syncBoard();
    render();if(!wasDraw)tone(['roundEnd','gameEnd'].includes(state.phase)?'win':'play');return;
  }
  const frame=sequence.frames[sequence.index];
  frameRemaining=frame.duration;
  render();
  if(frame.awaitContinue)document.querySelector('[data-action="continue-effect"]')?.focus({preventScroll:true});
  if(frame.title)speak(frame.title);
}
// A turn draw already has the correct final hand layout; reserve its arriving
// slot while the card crosses from the deck. Hidden seats only show a back.
function turnDrawPresentation(before, after) {
  if (settings.tableView !== '3d' || settings.motion === 'off' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
  if (before.phase !== 'draw' || after.phase !== 'play' || before.round !== after.round ||
      before.current !== after.current || after.lastEvent?.type !== 'draw') return null;
  const seat = after.current;
  const slot = before.players[seat].hand.length;
  if (after.players[seat].hand.length !== slot + 1 || after.deck.length !== before.deck.length - 1) return null;
  const ownRank = seat === (after.viewer ?? 0) ? after.players[seat].hand[slot] : null;
  const duration = settings.speed === 'very-slow' ? 1000 : 680;
  const frame = {
    kind:'draw', stage:'draw', motion:'turn-draw', source:'deck', destination:'hand',
    actor:seat, target:seat, toHandIndex:slot, travelDuration:duration, duration,
    ...(Number.isInteger(ownRank) ? {arrivalRank:ownRank} : {}),
  };
  return {origin:after, frames:[frame], after};
}
function actionFrames(before, after, sourceIndex) {
  const frames = buildActionSequence(before, after, settings.speed, sourceIndex);
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (settings.motion === 'off' || reduced) {
    for (const frame of frames) {
      if (frame.tableReading && frame.tableReading !== 'hold') {
        frame.duration = frame.travelDuration = settings.motion === 'off' ? 1 : 120;
      }
    }
  }
  return frames;
}
function perform(mutator, sound='play', sourceIndex=selected) {
  if(sequence)return;
  const before=JSON.parse(JSON.stringify(state));
  try {
    mutator();selected=null;guardTarget=null;chancellorKeep=null;chancellorOrder=[];
    const after=state,draw=turnDrawPresentation(before,after);
    const frames=draw?.frames??actionFrames(before,after,sourceIndex);
    after.privateInfo=null;
    if(frames.length){state=draw?.origin??before;sequence={frames,index:0,after};frameRemaining=frames[0].duration;}
    render();tone(sound);
  } catch(error) {state=before;toast(error.message || 'Cette action n’est pas possible.');render();}
}
function scheduleBot() {
  if(client||screen!=='game'||!state||sequence||dialog.open||document.hidden||!state.players[state.current].bot||!['draw','play','chancellor'].includes(state.phase))return;
  const delay=settings.speed==='very-slow'?(state.phase==='draw'?2600:2400):(state.phase==='draw'?1800:1600);
  botTimer=setTimeout(()=>perform(()=>botAction(state),state.phase==='draw'?'draw':'play'),delay);
}
function chooseTarget(index) {
  if(!isHumanTurn()||selected===null||!selectTargets().includes(index))return;
  const rank=state.players[state.current].hand[selected];
  if(rank===1){
    guardTarget=index;
    render();
    // Keep the board still; the nearby help card carries the guess choices.
  } else gameMove('play',{index:selected,target:index});
}
function home() {
  cancelSequence();
  if(dialog.open)dialog.close();dialogType=null;
  disconnectOnline();menuMode='menu';screen='home';state=null;guardTarget=null;selected=null;if('speechSynthesis' in window)speechSynthesis.cancel();persist();render();window.scrollTo?.({top:0});
}
function setCount(value) {
  count=value;
  if(startingPlayer!=='random'&&Number(startingPlayer)>=count)startingPlayer='random';
  persist();render();
}
function confirmNew() {
  if(client)return;
  if(!state){startGame();return;}
  openDialog('confirm','Une nouvelle partie ?', '<p>La partie en cours sera remplacée. Vous repartirez avec zéro faveur.</p>','<button class="secondary-button" data-action="close-dialog">Continuer la partie</button><button class="primary-button" data-action="confirm-start">Nouvelle partie</button>');
}

function gameMove(type,fields={}) {
  if(client){if(type==='play')mySourceIndex=fields.index;void client.act(type,fields);return;}
  switch(type) {
    case 'draw':perform(()=>drawCard(state),'draw');break;
    case 'play':perform(()=>playCard(state,fields),'play',fields.index);break;
    case 'chancellor':perform(()=>resolveChancellor(state,fields));break;
    case 'nextRound':perform(()=>nextRound(state),'draw');break;
  }
}
function isHost() { return !!client?.room?.me && client.room.hostId===client.room.me; }
function resetChoice() { selected=null;guardTarget=null;chancellorKeep=null;chancellorOrder=[]; }
function roomUrl(code) {
  const url=new URL(window.location.href);
  url.searchParams.delete('salon');
  if(code)url.searchParams.set('salon',code);
  window.history.replaceState(null,'',url);
}
function disconnectOnline() {
  networkEpoch++;
  if(!client && !latestOnlineGame && screen!=='online')return;
  client?.stop();client=null;latestOnlineGame=null;queuedGameKey='';pendingOnlineGames.length=0;entryError='';
  if(window.location)roomUrl('');
}
async function openOnline(rawCode) {
  const epoch=++networkEpoch;
  client?.stop();client=null;state=null;latestOnlineGame=null;queuedGameKey='';pendingOnlineGames.length=0;entryError='';
  cancelSequence();resetChoice();screen='online';render();
  try {
    onlineModule ||= await import('./online.js');
    if(epoch!==networkEpoch)return;
    const code=onlineModule.normalizeCode(rawCode);
    if(code&&!/^[A-Z0-9]{4,12}$/.test(code)){
      await openOnline('');entryError='Vérifiez le code du salon.';render();return;
    }
    roomUrl(code);
    client=new onlineModule.RoomClient(code,{
      onUpdate:room=>acceptRoom(room),
      onStatus:refreshNetworkUI,
      onError:message=>{entryError=message;toast(message);},
      onLeft:clear=>{if(epoch!==networkEpoch)return;if(clear)home();else void openOnline(code);},
    });
    inputCode=code;
    render();
    if(code)void client.refresh();
  } catch { if(epoch===networkEpoch){entryError='Impossible de charger le mode en ligne. Réessayez.';render();} }
}
function refreshNetworkUI() {
  if(screen==='online')renderOnline();
  else if(screen==='game'&&client)render();
  if(dialog.open&&dialogType==='room')showRoom();
}
function acceptRoom(room) {
  if(!client)return;
  entryError='';
  if(room.me&&new URLSearchParams(window.location.search).get('salon')!==room.code)roomUrl(room.code);
  if(room.game && room.me) {
    screen='game';latestOnlineGame=room.game;syncBoard();
    if(dialog.open&&dialogType==='journal')showJournal();
  } else {
    screen='online';state=null;latestOnlineGame=null;queuedGameKey='';pendingOnlineGames.length=0;cancelSequence();resetChoice();
  }
  refreshNetworkUI();
}
function onlineSequence(before, game) {
  if(!before || before.round!==game.round || before.viewer!==game.viewer)return null;
  const previous=before.history.at(-1);
  if(previous && game.history[before.history.length-1]?.id!==previous.id)return null;
  const events=game.history.slice(before.history.length);
  if(events.length===1 && events[0].type==='draw')return turnDrawPresentation(before,game);
  const plays=events.filter(e=>Number.isInteger(e.card)&&e.type!=='chancellorResolved');
  const action=plays[0];
  const choice=before.phase==='chancellor'&&events[0]?.type==='chancellorResolved';
  // Two unresolved plays in one network gap can have changed the same hand twice.
  // Only the actual seat projections, or an unambiguous single play, supply its cards.
  if(choice && plays.length!==0)return null;
  if(!choice && (plays.length!==1 || action.actor!==before.current))return null;

  let origin=before;
  if(!choice && before.phase==='draw'){
    if(before.current===before.viewer || events[0]?.type!=='draw' || events[0].actor!==action.actor)return null;
    // The actor drew before playing. Keeping this count exact matters when the
    // Prince must use the reserve. The two hidden slots are interchangeable.
    origin={...before,phase:'play',deck:before.deck.slice(1),lastEvent:events[0],lastAction:null,
      history:[...before.history,events[0]],privateInfo:null,
      players:before.players.map((p,i)=>i===action.actor?{...p,hand:[null,null]}:p)};
    const draw=turnDrawPresentation(before,origin);
    if(draw)return draw;
  }
  if(!choice && origin.phase!=='play')return null;

  // The next player's draw can arrive in the same poll and clear lastAction.
  // Restore the exact post-play board for the animation, then commit the actual
  // snapshot (including that draw) after it. A normal draw appends to the hand.
  const bundledDraw=events.at(-1)?.type==='draw' && game.phase==='play';
  let after=game;
  if(bundledDraw){
    const history=game.history.slice(0,-1);
    const lastEvent=history.at(-1);
    after={...game,phase:'draw',deck:[null,...game.deck],history,lastEvent,
      lastAction:lastEvent?.type==='chancellorResolved'?null:action,
      privateInfo:lastEvent?.privateInfo??null,
      players:game.players.map((p,i)=>i===game.current?{...p,hand:p.hand.slice(0,1)}:p)};
  }
  const effect={...after,lastAction:action??null,privateInfo:action?.privateInfo??null};
  const frames=actionFrames(origin,effect,action?.actor===game.viewer?mySourceIndex:undefined);
  return frames.length?{origin,frames,after}:null;
}
function syncBoard(jump=false) {
  const game=latestOnlineGame;
  if(!game||!client)return;
  const key=JSON.stringify([game.round,game.history.at(-1)?.id,game.phase,game.current,
    game.players.map(p=>[p.bot,p.score,p.alive]),game.players[game.viewer].hand]);
  if(jump){
    cancelSequence();pendingOnlineGames.length=0;queuedGameKey=key;state=game;resetChoice();
    return;
  }
  if(key!==queuedGameKey){
    pendingOnlineGames.push(game);queuedGameKey=key;
  }
  while(!sequence && pendingOnlineGames.length){
    const next=pendingOnlineGames.shift(), presentation=onlineSequence(state,next);
    resetChoice();
    if(presentation){
      const {origin,frames,after}=presentation;
      if(after!==next)pendingOnlineGames.unshift(next);
      state=origin;sequence={frames,index:0,after};frameRemaining=frames[0].duration;
      tone(frames[0].motion==='turn-draw'?'draw':'play');
    }else state=next;
  }
}
function renderOnlineBar() {
  const turn=state.current===viewerIndex()?'À vous de jouer':`Au tour de ${state.players[state.current].name}`;
  const title=client.offline?'Reconnexion en cours…':client.pending?'Coup en cours d’envoi…':
    ['roundEnd','gameEnd'].includes(state.phase)?'Manche terminée':turn;
  return `<div class="room-bar"><button class="text-button" data-action="room-info">Table ${escape(client.code)}</button><strong role="status">${escape(title)}</strong><button class="text-button" data-action="journal">Historique</button></div>`;
}
function reconnectNotice() {
  return client?.offline?'<p class="network-notice" role="status">Connexion interrompue. Reconnexion automatique…</p>':'';
}
function seatList() {
  const room=client?.room;
  if(!room)return '';
  return `<ul class="room-roster">${room.seats.map(s=>{
    const tags=[s.id===room.hostId?'Hôte':'',s.id===room.me?'Votre siège':'',
      s.bot?'IA · '+difficultyNames[s.difficulty]:!s.online?'Absent':''].filter(Boolean);
    const id=escape(s.id), locked=client.locked?'disabled':'';
    const controls=isHost()&&s.bot&&room.stage==='lobby'?`<div class="roster-controls"><select aria-label="Difficulté de ${escape(s.name)}" data-seat-level="${id}" ${locked}>${difficultyOptions(s.difficulty)}</select><button class="remove-seat" data-action="room-remove" data-seat="${id}" aria-label="Retirer ${escape(s.name)}" ${locked}>×</button></div>`
      :isHost()&&!s.bot&&!s.online&&s.id!==room.me?`<button class="text-button" data-action="room-replace" data-seat="${id}" ${locked}>Confier à une IA</button>`:'';
    return `<li><span class="roster-name">${escape(s.name)}${tags.length?`<small>${escape(tags.join(' · '))}</small>`:''}</span>${controls}</li>`;
  }).join('')}</ul>`;
}
function shareControls() {
  return `<div class="invite-line"><div><span>Code du salon</span><strong>${escape(client.code)}</strong></div><button class="secondary-button" data-action="room-share">Inviter un ami</button></div>`;
}
function roomPanel() {
  const room=client.room,host=isHost();
  const add=host&&room.stage==='lobby'&&room.seats.length<6?`<div class="room-add"><label for="add-level">Nouvel adversaire IA</label><div><select id="add-level" data-field="bot-level" aria-describedby="add-level-hint">${difficultyOptions(botDifficulty)}</select><button class="secondary-button" data-action="room-add" ${client.locked?'disabled':''}>Ajouter une IA</button></div><p class="difficulty-hint" id="add-level-hint">${difficultyHints[botDifficulty]}</p></div>`:'';
  const start=room.stage!=='lobby'?'':host?`<button class="primary-button lobby-start" data-action="room-start" ${client.locked||room.seats.length<2?'disabled':''}>Lancer la partie</button>${room.seats.length<2?'<p class="lobby-note">Invitez un ami ou ajoutez une IA pour commencer.</p>':''}`:'<p class="lobby-note">L’hôte lancera la partie.</p>';
  return `${shareControls()}<div class="roster-title"><h3>À la table</h3><span>${room.seats.length} / 6</span></div>${seatList()}${add}${start}${reconnectNotice()}`;
}
function renderOnline() {
  const room=client?.room,code=client?.code,member=!!room?.me;
  const disabled=(!client||client.busy)?'disabled':'';
  const nameInput=`<div class="field"><label for="online-name">Votre pseudo</label><input id="online-name" data-field="online-name" maxlength="32" autocomplete="nickname" placeholder="Votre pseudo" value="${escape(onlineName)}" required></div>`;
  const codeInput=`<div class="field"><label for="room-code">Code du salon</label><input id="room-code" data-field="room-code" placeholder="Code d’invitation" value="${escape(inputCode)}" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>`;
  let body;
  if(member)body=roomPanel();
  else if(code) {
    const full=room?.seats?.length>=6,started=room?.stage==='playing';
    body=`<p class="lobby-note">Salon <strong class="inline-code">${escape(code)}</strong></p>${room?`<div class="roster-title"><h3>À la table</h3><span>${room.seats.length} / 6</span></div>${seatList()}`:'<p role="status">Connexion au salon…</p>'}${started||full?`<p class="network-notice">${started?'Cette partie a déjà commencé.':'La table est complète.'}</p>`:`<form data-room-form="join">${nameInput}<button class="primary-button" ${disabled||!room?'disabled':''}>Rejoindre le salon</button></form>`}${reconnectNotice()}`;
  } else body=`<form data-room-form="create">${nameInput}<button class="primary-button" ${disabled}>Créer une table privée</button></form><div class="join-by-code"><h3>Rejoindre des amis</h3><form data-room-form="lookup">${codeInput}<button class="secondary-button" ${disabled}>Ouvrir le salon</button></form></div>`;
  const focused=document.activeElement,field=focused?.dataset?.field,cursor=field?focused.selectionStart:null;
  app.innerHTML=`${header()}<main class="room-page"><section class="setup-panel room-panel"><h1>${member?'Votre salon':code?'Invitation à la table':'Jouer en ligne'}</h1>${body}${entryError?`<p class="network-notice" role="alert">${escape(entryError)}</p>`:''}<button class="text-button room-back" data-action="${member?'room-leave-confirm':'home'}">${member?'Quitter le salon':'Retour au menu'}</button></section></main>`;
  if(field&&focused?.id){
    const replacement=document.getElementById(focused.id);
    replacement?.focus({preventScroll:true});
    if(typeof cursor==='number'&&replacement?.setSelectionRange)replacement.setSelectionRange(cursor,cursor);
  }
}
function showRoom() {
  if(!client?.room?.me)return;
  openDialog('room',`Salon ${escape(client.code)}`,roomPanel()+'<p class="lobby-note">Si l’hôte quitte la table, un autre joueur connecté prend le relais. Après une interruption de 45 secondes, un siège absent peut être confié à une IA.</p>',`<button class="text-button" data-action="room-leave-confirm">Quitter le salon</button><button class="primary-button" data-action="close-dialog">Revenir ${screen==='game'?'au jeu':'au salon'}</button>`);
}
function showJournal() {
  const game=latestOnlineGame;
  if(!game)return;
  const lines=(game.history||[]).filter(e=>e.type!=='draw').slice().reverse().map(e=>{
    const info=e.privateInfo;
    let secret='';
    if(info?.kind==='priest')secret=`${game.players[info.target].name} avait ${cardName(info.card)} (${info.card}).`;
    if(info?.kind==='baron')secret=`Votre carte : ${cardName(info.ownCard)}. Carte adverse : ${cardName(info.card)}.`;
    if(info?.kind==='king')secret=`Vous avez reçu ${cardName(info.card)} et donné ${cardName(info.ownCard)}.`;
    if(info?.kind==='chancellorDraw')secret=`Cartes piochées : ${info.cards.map(cardName).join(', ')}.`;
    if(info?.kind==='chancellor')secret=`Carte gardée : ${cardName(info.card)}. Sous la pioche : ${info.order.map(cardName).join(', ')}.`;
    return `<li>${escape(e.text)}${e.type==='baron'&&Number.isInteger(e.revealed)?` <span>Carte révélée : ${cardName(e.revealed)}.</span>`:''}${secret?`<small>Pour vous · ${escape(secret)}</small>`:''}</li>`;
  }).join('');
  const prev=client.room.previousResult;
  const recap=prev?`<div class="previous-result"><strong>${prev.terminal?'Partie précédente':'Manche '+prev.round}</strong><p>${escape((prev.terminal?prev.gameWinners:prev.winners).map(i=>game.players[i].name).join(' et '))} · victoire</p><p>${escape(prev.scores.map((score,i)=>game.players[i].name+' '+score).join(' · '))} faveurs</p></div>`:'';
  openDialog('journal',`Historique · manche ${game.round}`,`${recap}<ol class="room-journal">${lines}</ol>`);
}
async function shareInvite() {
  const url=onlineModule.invitation(client.code);
  try {
    if(navigator.share){await navigator.share({title:'Love Letter',text:'Rejoins ma table de Love Letter.',url});return;}
    await navigator.clipboard.writeText(url);toast('Lien d’invitation copié.');
  } catch(error){
    if(error.name==='AbortError')return;
    openDialog('share','Inviter un ami',`<div class="field"><label for="invite-link">Lien d’invitation à copier</label><input id="invite-link" readonly value="${escape(url)}"></div><p>Votre ami peut aussi saisir le code <strong>${escape(client.code)}</strong> dans « Jouer en ligne ».</p>`);
    document.getElementById('invite-link')?.select();
  }
}
async function handleRoomAction(action,button) {
  if(!client)return;
  const seat=button.dataset.seat;
  switch(action) {
    case 'room-share':await shareInvite();break;
    case 'room-start':await client.act('start');break;
    case 'room-add':await client.act('addBot',{difficulty:botDifficulty});break;
    case 'room-remove':await client.act('removeBot',{seat});break;
    case 'room-replace': {
      const target=client.room.seats.find(s=>s.id===seat);
      if(!target)return;
      openDialog('replace',`Remplacer ${escape(target.name)} ?`,`<p>Une IA reprendra définitivement ce siège.</p><div class="field"><label for="takeover-level">Difficulté</label><select id="takeover-level">${difficultyOptions('normal')}</select></div>`,`<button class="secondary-button" data-action="close-dialog">Annuler</button><button class="primary-button" data-action="room-replace-yes" data-seat="${escape(seat)}">Confier le siège</button>`);
      break;
    }
    case 'room-replace-yes': {
      const difficulty=document.getElementById('takeover-level').value;
      closeDialog();await client.act('replace',{seat,difficulty});break;
    }
    case 'room-leave-confirm':
      openDialog('leave','Quitter la table ?',`<p>${client.room.stage==='playing'?'Votre siège pourra être repris par une IA.':'Votre place se libérera.'} Pour revenir au même siège plus tard, fermez simplement cet onglet.</p>`,'<button class="secondary-button" data-action="close-dialog">Rester</button><button class="primary-button" data-action="room-leave">Quitter la table</button>');break;
    case 'room-leave':closeDialog();await client.act('leave');break;
  }
}
document.addEventListener('submit',event=>{
  const type=event.target.dataset.roomForm;
  if(!type)return;
  event.preventDefault();
  if(type==='lookup'){
    if(!inputCode.trim()){toast('Saisissez le code du salon.');return;}
    void openOnline(inputCode);return;
  }
  if(!onlineName.trim()){toast('Saisissez votre pseudo.');return;}
  if(client)void client.enter(onlineName.trim(),type==='create');
});
document.addEventListener('change',event=>{
  if(event.target.dataset.seatLevel&&client)
    void client.act('difficulty',{seat:event.target.dataset.seatLevel,difficulty:event.target.value});
});
window.addEventListener('online',()=>{if(client)void client.refresh();});

function handleAction(event) {
  const button=event.target.closest('[data-action]');if(!button||button.disabled)return;
  const action=button.dataset.action;
  if(action==='toggle-table-view'){toggleTableView();return;}
  if(action==='room-info'){showRoom();return;}
  if(action==='journal'){showJournal();return;}
  if(action==='online-skip'){cancelSequence();syncBoard(true);render();return;}
  if(action==='continue-effect'){
    if(sequence?.frames[sequence.index].awaitContinue&&!dialog.open&&!document.hidden)advanceSequence();
    return;
  }
  if(action.startsWith('room-')){void handleRoomAction(action,button);return;}
  if(sequence&&!['home','rules','settings','toggle-voice','toggle-fullscreen','close-dialog','toggle-sequence-pause'].includes(action))return;
  switch(action) {
    case 'toggle-fullscreen':void toggleFullscreen();break;
    case 'toggle-sequence-pause':if(sequence){pauseSequence();sequencePaused=!sequencePaused;render();}break;
    case 'home':if(client?.room?.me)showRoom();else home();break;
    case 'solo':menuMode='solo';render();break;
    case 'online':void openOnline('');break;
    case 'count':setCount(Number(button.dataset.count));break;
    case 'start':confirmNew();break;
    case 'confirm-start':startGame();break;
    case 'replay':if(client)gameMove('replay');else startGame(true);break;
    case 'rules':showRules();break;
    case 'settings':showSettings();break;
    case 'toggle-voice':
      if(!('speechSynthesis' in window)){toast('Les voix ne sont pas disponibles dans ce navigateur.');break;}
      settings.voice=!settings.voice;if(!settings.voice)speechSynthesis.cancel();else speak('Les voix de la cour sont activées.');persist();render();break;
    case 'close-dialog':closeDialog();break;
    case 'card-info':showCardInfo(Number(button.dataset.rank));break;
    case 'draw':if(isHumanTurn()&&state.phase==='draw')gameMove('draw');break;
    case 'select-card': {
      const i=Number(button.dataset.index),rank=Number(button.dataset.rank);
      if(!isHumanTurn()||state.phase!=='play'){showCardInfo(rank);break;}
      if(!legalCardIndexes(state).includes(i)){toast('Vous devez jouer la Comtesse avec le Prince ou le Roi.');break;}
      if([0,4,6].includes(state.players[state.current].hand[i])){gameMove('play',{index:i});break;}
      selected=selected===i?null:i;guardTarget=null;render();break;
    }
    case 'cancel-selection':selected=null;guardTarget=null;render();break;
    case 'cancel-guess':guardTarget=null;render();break;
    case 'play-selected':if(isHumanTurn()&&selected!==null)gameMove('play',{index:selected});break;
    case 'target':chooseTarget(Number(button.dataset.player));break;
    case 'guess': {
      if(!isGuardGuessing()||Number(button.dataset.rank)===1)break;
      const target=guardTarget, index=selected, guess=Number(button.dataset.rank);
      guardTarget=null;gameMove('play',{index,target,guess});break;
    }
    case 'chancellor-keep':chancellorKeep=Number(button.dataset.index);chancellorOrder=state.players[state.current].hand.map((_,i)=>i).filter(i=>i!==chancellorKeep);render();break;
    case 'chancellor-swap':chancellorOrder.reverse();render();break;
    case 'chancellor-confirm':if(isHumanTurn()&&state.phase==='chancellor'&&chancellorKeep!==null)gameMove('chancellor',{keep:chancellorKeep,order:chancellorOrder});break;
    case 'next-round':
      if(state.phase==='roundEnd'){gameMove('nextRound');persist();}break;


  }
}
document.addEventListener('click',handleAction);
document.addEventListener('fullscreenchange',syncFullscreenButton);
document.addEventListener('input',event=>{
  const el=event.target;
  if(el.dataset.field==='card-edition')setCardEdition(el.value);
  if(el.dataset.field==='online-name')onlineName=el.value.slice(0,32);
  if(el.dataset.field==='room-code')inputCode=el.value;
  if (['solo-level','bot-level'].includes(el.dataset.field) && Object.hasOwn(difficultyNames, el.value)) {
    if (el.dataset.field === 'solo-level') soloDifficulty = el.value;
    else botDifficulty = el.value;
    const hint = document.getElementById(el.id + '-hint');
    if (hint) hint.textContent = difficultyHints[el.value];
  }
  if(el.dataset.field==='starting-player')startingPlayer=el.value;
  if(el.dataset.field==='name')playerName=el.value.slice(0,20);
  if(el.dataset.setting){settings[el.dataset.setting]=el.type==='checkbox'?el.checked:el.value;if(el.dataset.setting==='voice'&&!settings.voice&&'speechSynthesis' in window)speechSynthesis.cancel();}
  persist();
});
dialog.addEventListener('cancel',event=>{event.preventDefault();closeDialog();});
dialog.addEventListener('click',event=>{if(event.target===dialog && dialogType!=='secret')closeDialog();});
window.addEventListener('resize',()=>{if(sequence)render();});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){pauseSequence();clearTimeout(botTimer);if('speechSynthesis' in window)speechSynthesis.cancel();}
  else if(client){
    if(!sequence)syncBoard(true);
    render();void client.refresh();
  } else {resumeSequence();scheduleBot();}
});
document.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName))return;
  if(dialog.open||sequence)return;
  if(event.key==='Escape'&&guardTarget!==null){guardTarget=null;render();return;}
  if(event.key.toLowerCase()==='q'){if(client?.room?.me)showRoom();else home();}
  if(event.key.toLowerCase()==='n'){event.preventDefault();confirmNew();}
  if(event.key.toLowerCase()==='c'&&screen==='home'){setCount(count===6?2:count+1);}
});
// Keep only preferences, replacing legacy records containing a game.
persist();
const invitedRoom=window.location ? new URLSearchParams(window.location.search).get('salon') : '';
if(invitedRoom)void openOnline(invitedRoom);else render();
