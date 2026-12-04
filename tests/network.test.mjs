import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalDB } from '../scripts/local-db.mjs';
import { handleRooms } from '../server/rooms.js';
import { CARD_COUNTS, createGame, legalCardIndexes, validTargets } from '../dist/engine.js';

// Each client has only its own bearer credential. All game assertions use the
// parsed HTTP response, including the snapshots used by the animation and log.
async function table(t, names = ['Alice', 'Benoît', 'Chloé'], filename) {
  const db = createLocalDB(filename);
  t.after(() => db.close());
  const env = { DB: db };
  let clock = 1800000000000;
  let sequence = 0;
  const options = { now: () => clock };

  async function request(path, token, payload) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const method = payload === undefined ? 'GET' : 'POST';
    const req = new Request('https://example.test/api/rooms' + path, {
      method, headers, body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const response = await handleRooms(req, env, options);
    assert.match(response.headers.get('Cache-Control'), /no-store/i);
    assert.match(response.headers.get('Vary'), /Authorization/i);
    return { status: response.status, data: await response.json() };
  }

  function success(result) {
    assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
    return result.data;
  }

  const host = success(await request('', null, { name: names[0] }));
  const path = '/' + host.code;
  const people = [host];
  for (const name of names.slice(1)) people.push(success(await request(path + '/join', null, { name })));

  const read = async (person) => success(await request(path, person?.token));
  async function submit(person, type, fields = {}, version, id) {
    version ??= (await read(person)).version;
    return request(path + '/action', person.token, {
      ...fields, type, version, id: id ?? 'net-test-' + String(++sequence).padStart(10, '0'),
    });
  }
  const act = async (...args) => success(await submit(...args));

  // Controlled deals are installed directly in this test-only database.
  // Every subsequent read, mutation, response and conflict goes through HTTP.
  const checkpoint = async () => db.prepare('SELECT data,version FROM rooms WHERE code=?').bind(host.code).first();
  async function restore(record) {
    await db.prepare('UPDATE rooms SET data=?, version=? WHERE code=?').bind(record.data, record.version, host.code).run();
  }
  async function deal({ hands, top, removed }) {
    const record = await checkpoint();
    const saved = JSON.parse(record.data);
    const game = createGame(saved.game.players, { startingPlayer: 0, seed: 8843 });
    const pool = CARD_COUNTS.flatMap((count, rank) => Array(count).fill(rank));
    function take(rank) {
      const index = pool.indexOf(rank);
      assert.notEqual(index, -1, 'Invalid fixture, no copy left of ' + rank);
      return pool.splice(index, 1)[0];
    }
    hands.forEach((rank, seat) => { game.players[seat].hand = [take(rank)]; });
    const first = top.map(take);
    game.publicRemoved = (removed ?? (hands.length === 2 ? [0, 1, 1] : [])).map(take);
    game.reserve = pool.pop();
    game.deck = first.concat(pool);
    saved.game = game;
    await restore({ version: record.version, data: JSON.stringify(saved) });
  }
  return { db, people, read, act, submit, success, request, path, checkpoint, restore, deal, advance: ms => { clock += ms; } };
}

function privateInfo(game, kind) {
  const entry = game.history.findLast(event => event.privateInfo?.kind === kind);
  assert.ok(entry, 'Le journal du bon siège contient le renseignement du ' + kind);
  return entry.privateInfo;
}

function allHidden(values) {
  assert.ok(Array.isArray(values) && values.every(value => value === null));
}

test('Deux sièges, invitation publique et double appui concurrent', async t => {
  const f = await table(t, ['Alice', 'Benoît']);
  const [a,b] = f.people;
  assert.notEqual(a.token,b.token);
  assert.notEqual(a.me,b.me);
  const lobby = await f.read();
  assert.deepEqual(lobby.seats.map(s => s.name), ['Alice','Benoît']);
  assert.equal(lobby.game,null);
  assert.equal(lobby.me,null);
  assert.ok(!JSON.stringify(lobby).includes(a.token));
  assert.ok(!JSON.stringify(lobby).includes(b.token));
  await f.act(a,'start');
  await f.deal({ hands:[8,9], top:[2,0] });
  const publicMatch = await f.read();
  assert.equal(publicMatch.game,null);
  const first = await f.read(a);
  // Two valid deals differing only in three hidden removed cards, the reserve
  // and deck cannot change a single byte of the parsed player response.
  const row = await f.checkpoint();
  const raw = JSON.parse(row.data);
  const game = raw.game;
  [game.publicRemoved[0], game.reserve] = [game.reserve, game.publicRemoved[0]];
  [game.publicRemoved[1], game.deck[1]] = [game.deck[1], game.publicRemoved[1]];
  await f.restore({version:row.version,data:JSON.stringify(raw)});
  assert.deepEqual(await f.read(a), first);
  allHidden(first.game.deck);
  allHidden(first.game.publicRemoved);
  assert.equal(first.game.publicRemoved.length,3);
  assert.deepEqual(first.game.players[0].hand,[8]);
  allHidden(first.game.players[1].hand);
  const forged = await f.submit(b,'draw',{seat:a.me},first.version);
  assert.ok([403,409].includes(forged.status));
  assert.deepEqual(await f.read(a), first);
  const duplicate = await Promise.all([
    f.submit(a,'draw',{},first.version,'double-draw-0001'),
    f.submit(a,'draw',{},first.version,'double-draw-0001'),
  ]);
  duplicate.forEach(r => f.success(r));
  const drawn = await f.read(a);
  assert.equal(drawn.game.players[0].hand.length,2);
  assert.equal(drawn.game.deck.length,first.game.deck.length - 1);
  assert.equal(drawn.version,first.version + 1);
  assert.equal((await f.submit(a,'draw',{},first.version)).status,409);
  const action = { index:1,target:1 };
  f.success(await f.submit(a,'play',action,drawn.version,'double-play-0001'));
  f.success(await f.submit(a,'play',action,drawn.version,'double-play-0001'));
  const after = await f.read(a);
  assert.equal(after.version,drawn.version+1);
  assert.deepEqual(after.game.players[0].discard,[2]);
  assert.equal(after.game.current,1);
});

test('Prêtre, Garde, Roi et Baron filtrent chaque réponse, le journal et les animations', async t => {
  const cases = [
    { name:'Prêtre', card:2, hands:[4,9,1], alternative:[4,8,1], type:'priest' },
    { name:'Garde manqué', card:1, hands:[4,9,2], alternative:[4,8,2], type:'guard', guess:5 },
    { name:'Roi', card:7, hands:[2,9,1], alternative:[2,8,1], type:'king' },
    { name:'Baron', card:3, hands:[8,4,1], alternative:[7,4,1], type:'baron' },
  ];
  for (const fixture of cases) await t.test(fixture.name, async t => {
    const f = await table(t);
    const [a,b,c] = f.people;
    await f.act(a,'start');
    const clean = await f.checkpoint();
    async function run(hands) {
      await f.restore(clean);
      await f.deal({ hands, top:[fixture.card] });
      await f.act(a,'draw');
      const actor = await f.act(a,'play',{ index:1, target:1, guess:fixture.guess });
      const result = {
        a:actor.game, b:(await f.read(b)).game, observer:await f.read(c),
      };
      assert.deepEqual((await f.read(a)).game, result.a);
      assert.equal(result.observer.game.lastAction.type, fixture.type);
      return result;
    }
    const x = await run(fixture.hands);
    const y = await run(fixture.alternative);
    // Compare the ENTIRE snapshot, including nested animation and log fields,
    // for a player who did not see either alternative.
    assert.deepEqual(x.observer,y.observer);
    assert.equal(x.observer.game.privateInfo,null);
    assert.ok(x.observer.game.history.every(e => !e.privateInfo));
    allHidden(x.observer.game.players[0].hand);
    allHidden(x.observer.game.players[1].hand);
    if (fixture.type === 'priest') {
      assert.equal(x.a.privateInfo.card,9);
      assert.equal(privateInfo(x.a,'priest').card,9);
      assert.equal(x.b.privateInfo,null);
      assert.ok(x.b.history.every(e => !e.privateInfo));
    }
    if (fixture.type === 'guard') {
      assert.equal(x.observer.game.lastAction.guess,5);
      assert.equal(x.observer.game.lastAction.correct,false);
      assert.equal(x.a.privateInfo,null);
    }
    if (fixture.type === 'king') {
      assert.deepEqual(x.a.players[0].hand,[9]);
      assert.deepEqual(x.b.players[1].hand,[2]);
      assert.equal(privateInfo(x.a,'king').card,9);
      assert.equal(privateInfo(x.b,'king').card,2);
    }
    if (fixture.type === 'baron') {
      assert.equal(privateInfo(x.a,'baron').card,4);
      assert.equal(privateInfo(x.b,'baron').card,8);
      assert.equal(x.observer.game.lastAction.loser,1);
      assert.deepEqual(x.observer.game.players[1].discard,[4]);
    }
  });
});

test('Reconnexion pendant le Chancelier et confidentialité de l’ordre choisi', async t => {
  const f = await table(t);
  const [a,b,c] = f.people;
  await f.act(a,'start');
  const clean = await f.checkpoint();
  async function run(top, keep, order) {
    await f.restore(clean);
    await f.deal({ hands:[4,0,1], top:[6,...top] });
    await f.act(a,'draw');
    const choosing = await f.act(a,'play',{ index:1 });
    assert.equal(choosing.game.phase,'chancellor');
    assert.deepEqual(choosing.game.players[0].hand,[4,...top]);
    // A fresh request has no JS/UI state or cached hand.
    const resumed = await f.read({token:a.token});
    assert.deepEqual(resumed.game,choosing.game);
    assert.equal(resumed.me,a.me);
    const before = await Promise.all([f.read(b),f.read(c)]);
    before.forEach(s => { allHidden(s.game.players[0].hand); });
    const wrong = await f.submit(b,'chancellor',{ keep, order },resumed.version);
    assert.ok([403,409].includes(wrong.status));
    assert.equal((await f.read(a)).version,resumed.version);
    const resolved = await f.act(a,'chancellor',{keep,order},resumed.version);
    const info = privateInfo(resolved.game,'chancellor');
    const hand = [4,...top];
    assert.equal(info.card,hand[keep]);
    assert.deepEqual(info.order,order.map(i => hand[i]));
    const after = await Promise.all([f.read(b),f.read(c)]);
    return { before, after };
  }
  const original = await run([9,8],1,[2,0]);
  const changedCards = await run([7,5],1,[2,0]);
  const changedChoice = await run([9,8],2,[0,1]);
  assert.deepEqual(original, changedCards);
  assert.deepEqual(original, changedChoice);
});

test('Capacité de six sièges, réglages du salon et réservation réessayée', async t => {
  const f = await table(t,['Alice']);
  const [host] = f.people;
  const claim = crypto.randomUUID();
  const first = f.success(await f.request('',null,{name:'Élisabeth',claim}));
  const retry = f.success(await f.request('',null,{name:'Élisabeth',claim}));
  assert.equal(retry.me,first.me);
  assert.equal(retry.code,first.code);
  const joinClaim = crypto.randomUUID();
  const joined = f.success(await f.request(f.path+'/join',null,{name:'Daniel',claim:joinClaim}));
  const retried = f.success(await f.request(f.path+'/join',null,{name:'Daniel',claim:joinClaim}));
  assert.equal(joined.me,retried.me);
  assert.equal(joined.token,retried.token);
  assert.equal(retried.seats.length,2);
  assert.equal((await f.submit(joined,'addBot',{difficulty:'hard'})).status,403);
  await f.act(joined,'leave');
  const one = await f.read(host);
  assert.equal(one.seats.length,1);
  assert.ok((await f.submit(host,'start',{},one.version)).status >= 400);
  await f.act(host,'addBot',{difficulty:'easy'});
  const two = await f.read(host);
  const bot = two.seats.find(s => s.bot).id;
  const changed = await f.act(host,'difficulty',{seat:bot,difficulty:'hard'});
  assert.equal(changed.seats.find(s => s.id === bot).difficulty,'hard');
  await f.act(host,'removeBot',{seat:bot});
  let full;
  for (let i = 0; i < 5; i++) full = await f.act(host,'addBot',{difficulty:'normal'});
  assert.equal(full.seats.length,6);
  assert.ok((await f.submit(host,'addBot',{difficulty:'easy'})).status >= 400);
  assert.ok((await f.request(f.path+'/join',null,{name:'Septième'})).status >= 400);
  const started = await f.act(host,'start');
  assert.equal(started.game.players.length,6);
  assert.equal(started.game.players.filter(p => p.bot).length,5);
});

test('Perte du réseau de l’hôte, succession puis remplacement explicite et révocation', async t => {
  const f = await table(t);
  const [a,b,c] = f.people;
  await f.act(a,'start');
  await f.deal({ hands:[1,9,6], top:[2] });
  const first = await f.read(b);
  assert.equal(first.hostId,a.me);
  const early = await f.submit(a,'replace',{seat:b.me,difficulty:'hard'});
  assert.ok(early.status >= 400);
  let present;
  for (let i=0;i<6;i++) {
    f.advance(10000);
    present = await f.read(b);
    await f.read(c);
  }
  assert.equal(present.hostId,b.me);
  assert.equal(present.seats.find(s => s.id === a.me).online,false);
  assert.equal(present.game.players[0].bot,false);
  assert.equal(present.game.phase,'draw');
  assert.equal(present.game.current,0);
  const replaced = await f.act(b,'replace',{seat:a.me,difficulty:'hard'});
  assert.equal(replaced.game.players[0].bot,true);
  assert.equal(replaced.game.players[0].difficulty,'hard');
  const revoked = await f.request(f.path,a.token);
  assert.ok(revoked.status >= 400 || revoked.data.game == null);
  const left = await f.submit(b,'leave');
  f.success(left);
  const successor = await f.read(c);
  assert.equal(successor.hostId,c.me);
  assert.equal(successor.seats.find(s => s.id===b.me).online,false);
  assert.equal(successor.game.players[1].bot,false);
  const continuePlaying = await f.act(c,'replace',{seat:b.me,difficulty:'normal'});
  assert.equal(continuePlaying.game.players[1].bot,true);
});

test('Une partie complète à deux humains et deux IA, scores communs et revanche', async t => {
  const f = await table(t,['Alice','Benoît']);
  const [a,b] = f.people;
  await f.act(a,'addBot',{difficulty:'normal'});
  await f.act(a,'addBot',{difficulty:'hard'});
  await f.act(a,'start');
  let rounds = 0;
  for (let actions=0; actions<4000; actions++) {
    f.advance(1000);
    const first = await f.read(a);
    const second = await f.read(b);
    const game = second.game;
    assert.equal(first.version,second.version);
    assert.deepEqual(first.game.players.map(p => p.score),game.players.map(p => p.score));
    if (game.phase === 'roundEnd' || game.phase === 'gameEnd') {
      rounds++;
      assert.deepEqual(first.game.roundResult.tokens,game.roundResult.tokens);
      if (game.phase === 'gameEnd') {
        assert.ok(rounds > 1);
        assert.deepEqual(first.game.gameWinners,game.gameWinners);
        const rematch = await f.act(a,'replay',{},second.version);
        assert.deepEqual(rematch.seats.map(p => p.id),second.seats.map(p => p.id));
        assert.equal(rematch.game.round,1);
        assert.ok(rematch.game.players.every(p => p.score===0));
        return;
      }
      await f.act(a,'nextRound',{},second.version);
      continue;
    }
    const actor = game.current;
    if (game.players[actor].bot) continue;
    const person = f.people[actor];
    const mine = actor === 0 ? first : second;
    if (game.phase === 'draw') {
      await f.act(person,'draw',{},mine.version);
    } else if (game.phase === 'chancellor') {
      const hand = mine.game.players[actor].hand;
      const keep = hand.indexOf(Math.max(...hand));
      await f.act(person,'chancellor',{keep,order:hand.map((_,i)=>i).filter(i=>i!==keep)},mine.version);
    } else {
      assert.equal(game.phase,'play');
      const hand = mine.game.players[actor].hand;
      const legal = legalCardIndexes(mine.game);
      const index = legal.find(i => hand[i] !== 9) ?? legal[0];
      const targets = validTargets(mine.game,hand[index]);
      const target = targets.find(i=>i!==actor) ?? targets[0];
      await f.act(person,'play',{index,target,guess:hand[index]===1?9:undefined},mine.version);
    }
  }
  assert.fail('La partie en ligne n’a pas atteint la fin.');
});

test('Deux commandes distinctes concurrentes ne peuvent pas jouer deux cartes', async t => {
  const f = await table(t,['Alice','Benoît']);
  const [a] = f.people;
  await f.act(a,'start');
  await f.deal({hands:[2,9],top:[0]});
  const drawn = await f.act(a,'draw');
  const replies = await Promise.all([
    f.submit(a,'play',{index:0,target:1},drawn.version,'race-play-left-0001'),
    f.submit(a,'play',{index:1},drawn.version,'race-play-right-0001'),
  ]);
  assert.equal(replies.filter(r => r.status >= 200 && r.status < 300).length,1);
  assert.equal(replies.filter(r => r.status === 409).length,1);
  const after = await f.read(a);
  assert.equal(after.version,drawn.version+1);
  assert.equal(after.game.players[0].hand.length,1);
  assert.equal(after.game.players[0].discard.length,1);
  assert.equal(after.game.current,1);
});

test('Chaque siège voit repartir la bonne Servante, tandis que les deux Espionnes restent en place', async t => {
  const f = await table(t);
  const [a,b,c] = f.people;
  await f.act(a,'start');
  await f.deal({hands:[6,3,1],top:[0,4,4,0]});
  async function playDrawn(person) {
    const drawn = await f.act(person,'draw');
    return f.act(person,'play',{index:1},drawn.version);
  }
  const first = await playDrawn(a);
  assert.deepEqual(first.game.players[0].tableCards,[0]);
  const protectedB = await playDrawn(b);
  assert.ok(protectedB.game.players[1].protected);
  const both = await playDrawn(c);
  assert.deepEqual(both.game.players.map(p => p.tableCards),[[0],[4],[4]]);
  const double = await playDrawn(a);
  assert.equal(double.game.players[1].protected,false);
  assert.equal(double.game.players[2].protected,true);
  for (const person of [a,b,c]) {
    const state = (await f.read(person)).game;
    assert.deepEqual(state.players.map(p => p.tableCards),[[0,0],[],[4]]);
    assert.deepEqual(state.players.map(p => p.discard),[[0,0],[4],[4]]);
    assert.equal(state.lastDiscardCard,4);
  }
  // Reopen the same position as saved by the previous release, including its
  // obsolete visible pile and expired card. Every client's first view is repaired.
  const record = await f.checkpoint();
  const saved = JSON.parse(record.data);
  saved.game.version = 1;
  saved.game.players[1].tableCards.push(4);
  saved.game.lastDiscardCard = null;
  await f.restore({version:record.version,data:JSON.stringify(saved)});
  for (const person of [a,b,c]) {
    const state = (await f.read(person)).game;
    assert.deepEqual(state.players.map(p => p.tableCards),[[0,0],[],[4]]);
    assert.equal(state.lastDiscardCard,4);
  }
  await f.deal({hands:[6,3,1],top:[0,0]});
  await playDrawn(a);
  await playDrawn(b);
  for (const person of [a,b,c]) {
    const state = (await f.read(person)).game;
    assert.deepEqual(state.players.map(p => p.tableCards),[[0],[0],[]]);
  }
});

test('Égalité du Baron et relecture du journal après le tour suivant', async t => {
  const f = await table(t);
  const [a,b,c] = f.people;
  await f.act(a,'start');
  const clean = await f.checkpoint();
  async function sameRank(rank) {
    await f.restore(clean);
    await f.deal({hands:[rank,rank,1],top:[3,0]});
    await f.act(a,'draw');
    const shown = await f.act(a,'play',{index:1,target:1});
    assert.equal(shown.game.lastAction.loser,null);
    assert.equal(shown.game.privateInfo.card,rank);
    await f.act(b,'draw');
    const ownHistory = (await f.read(b)).game.history;
    assert.equal(ownHistory.find(e => e.type==='baron').privateInfo.card,rank);
    const spectator = await f.read(c);
    assert.ok(spectator.game.history.every(e => !e.privateInfo));
    return spectator;
  }
  // Different possible pairs of equal cards must have the same public trace.
  assert.deepEqual(await sameRank(2),await sameRank(5));
});

test('Un autre Worker peut restituer le choix privé depuis la base rouverte', async t => {
  const dir = await mkdtemp(join(tmpdir(),'loveletter-db-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const filename = join(dir,'local.db');
  const f = await table(t,['Alice','Benoît'],filename);
  const [a,b] = f.people;
  await f.act(a,'start');
  await f.deal({hands:[3,2],top:[6,8,7]});
  await f.act(a,'draw');
  const pending = await f.act(a,'play',{index:1});
  const otherConnection = createLocalDB(filename);
  try {
    for (const who of [a,b]) {
      const req = new Request('https://example.test/api/rooms'+f.path,{
        headers:{ Authorization:'Bearer '+who.token }
      });
      const response = await handleRooms(req,{DB:otherConnection},{now:()=>1800000000000});
      assert.equal(response.status,200);
      const recovered = await response.json();
      assert.equal(recovered.me,who.me);
      assert.equal(recovered.version,pending.version);
      assert.equal(recovered.game.phase,'chancellor');
      if (who===a) assert.deepEqual(recovered.game,pending.game);
      else {
        allHidden(recovered.game.players[0].hand);
        assert.ok(recovered.game.history.every(e => !e.privateInfo));
      }
    }
  } finally {
    otherConnection.close();
  }
});
