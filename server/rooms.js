import {
  botAction, createGame, drawCard, nextRound, playCard, projectState, resolveChancellor,
} from '../dist/engine.js';

const AWAY_MS = 45_000;
const HEARTBEAT_MS = 8_000;
const BOT_STEP_MS = 400;
const ROOM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const difficulties = new Set(['easy', 'normal', 'hard']);
const botNames = ['Adèle', 'Basile', 'Clémence', 'Dorian', 'Éloïse', 'Félix', 'Gaspard'];
const encoder = new TextEncoder();
const responseHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'Vary': 'Authorization',
  'X-Content-Type-Options': 'nosniff',
};

class RoomError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
function reject(status, code, message) { throw new RoomError(status, code, message); }
function outdated() { reject(409, 'stale', 'La table a changé. Actualisez-la avant de rejouer.'); }
function denied() { reject(401, 'seat', 'Ce siège ne vous appartient plus.'); }
function reply(body, status = 200) {
  return new Response(JSON.stringify(body), {status, headers: responseHeaders});
}
function checkLevel(value = 'normal') {
  if (!difficulties.has(value)) reject(400, 'difficulty', 'Choisissez une difficulté disponible.');
  return value;
}
function nickname(raw) {
  if (typeof raw !== 'string') reject(400, 'name', 'Indiquez votre pseudo.');
  const value = raw.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  if (!value || Array.from(value).length > 32) reject(400, 'name', 'Le pseudo doit contenir de 1 à 32 caractères.');
  return value;
}
function validClaim(value) {
  return typeof value === 'string' && (
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    || /^[0-9a-f]{64}$/i.test(value)
  );
}
function claimFrom(body) {
  if (body.claim === undefined) return crypto.randomUUID();
  if (!validClaim(body.claim)) reject(400, 'claim', 'Identifiant de connexion invalide.');
  return body.claim;
}
async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}
async function seatHash(code, token) {
  const bytes = await digest('loveletter/seat/' + code + '/' + token);
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
}
function makeSeat(name, keyHash, now) {
  return {id: crypto.randomUUID(), name, bot: false, difficulty: 'normal', keyHash, joinedAt: now};
}
function online(seat, presence, now) {
  return seat.bot || (Boolean(seat.keyHash) && now - (presence.get(seat.id) ?? seat.joinedAt) < AWAY_MS);
}
function seatFor(room, hash) {
  return hash ? room.seats.find(s => s.keyHash === hash && !s.bot) : undefined;
}
function snapshot(record, presence, now, seat, unchanged = false) {
  const room = record.data;
  const index = seat ? room.seats.findIndex(s => s.id === seat.id) : -1;
  return {
    code: record.code, version: record.version,
    hostId: room.hostId, me: seat?.id ?? null, seatIndex: index < 0 ? null : index,
    seats: room.seats.map(s => ({
      id: s.id, name: s.name, bot: s.bot, difficulty: s.difficulty, online: online(s, presence, now),
    })),
    stage: room.game ? 'playing' : 'lobby',
    ...(index >= 0 && room.previousResult ? {previousResult: room.previousResult} : {}),
    ...(unchanged ? {unchanged: true} : {game: room.game && index >= 0 ? projectState(room.game, index) : null}),
  };
}

// Older rooms kept every played Handmaid on its owner's table. Recover the
// top of the physical pile from public turns, including a turn awaiting its draw.
function restoreGame(game) {
  if (game?.version !== 1) return;
  const protections = new Set();
  let lastMoveWasExpiry = false;
  for (const {action} of game.history || []) {
    if (action.type === 'draw' && protections.delete(action.actor)) lastMoveWasExpiry = true;
    if (action.type === 'handmaid') protections.add(action.actor);
    if (Number.isInteger(action.card) && action.card !== 4 && action.card !== 0 && action.type !== 'chancellorResolved') {
      lastMoveWasExpiry = false;
    }
  }
  if (lastMoveWasExpiry || (game.phase === 'draw' && protections.has(game.current))) game.lastDiscardCard = 4;
  for (const player of game.players) {
    const activeSlot = player.protected ? player.tableCards.lastIndexOf(4) : -1;
    player.tableCards = player.tableCards.filter((rank, i) => rank !== 4 || i === activeSlot);
  }
  game.version = 2;
}
async function lookup(db, code, now) {
  const row = await db.prepare('SELECT code, version, data, expires FROM rooms WHERE code = ? AND expires > ?')
    .bind(code, now).first();
  if (!row) return null;
  const data = JSON.parse(row.data);
  restoreGame(data.game);
  return {...row, data};
}
async function requireRoom(db, code, now) {
  const row = await lookup(db, code, now);
  if (!row) reject(404, 'missing', 'Ce salon est introuvable ou a expiré.');
  return row;
}
async function readPresence(db, record) {
  const ids = record.data.seats.filter(s => !s.bot && s.keyHash).map(s => s.id);
  if (!ids.length) return new Map();
  const slots = ids.map(() => '?').join(',');
  const rows = await db.prepare('SELECT seat, seen FROM presence WHERE code = ? AND seat IN (' + slots + ')')
    .bind(record.code, ...ids).all();
  return new Map(rows.results.map(({seat, seen}) => [seat, seen]));
}
async function heartbeat(db, code, seat, presence, now) {
  if ((presence.get(seat.id) ?? -Infinity) + HEARTBEAT_MS <= now) {
    await db.prepare(
      'INSERT INTO presence(code, seat, seen) VALUES(?, ?, ?) ON CONFLICT(code, seat) DO UPDATE SET seen = MAX(presence.seen, excluded.seen)'
    ).bind(code, seat.id, now).run();
    presence.set(seat.id, now);
  }
}
// The game, every private observation, command receipt and roster change commit together.
// The extra presence fence prevents a replacement from racing a successful reconnect.
async function save(db, record, now, replaceSeat) {
  let sql = 'UPDATE rooms SET version = version + 1, data = ?, expires = ? WHERE code = ? AND version = ?';
  const args = [JSON.stringify(record.data), now + ROOM_TTL_MS, record.code, record.version];
  if (replaceSeat?.keyHash) {
    sql += ' AND NOT EXISTS (SELECT 1 FROM presence WHERE code = ? AND seat = ? AND seen > ?)';
    args.push(record.code, replaceSeat.id, now - AWAY_MS);
  }
  const result = await db.prepare(sql).bind(...args).run();
  if (!result.meta.changes) return false;
  record.version++;
  record.expires = now + ROOM_TTL_MS;
  return true;
}
function elect(room, presence, now) {
  const old = room.hostId;
  const people = room.seats.filter(s => !s.bot && s.keyHash);
  const host = people.find(s => s.id === old);
  if (!host || !online(host, presence, now)) {
    room.hostId = people.find(s => online(s, presence, now))?.id ?? host?.id ?? people[0]?.id ?? null;
  }
  return room.hostId !== old;
}
function tick(room, now) {
  const game = room.game;
  if (!game || !['draw', 'play', 'chancellor'].includes(game.phase) ||
      !game.players[game.current].bot || now < room.botAt) return false;
  botAction(game);
  room.botAt = now + BOT_STEP_MS;
  return true;
}

async function readBody(request) {
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    reject(415, 'format', 'Envoyez une requête JSON.');
  }
  if (Number(request.headers.get('Content-Length')) > 4096) reject(413, 'size', 'Requête trop longue.');
  const reader = request.body?.getReader();
  if (!reader) reject(400, 'json', 'Requête vide.');
  const bytes = [];
  let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > 4096) { await reader.cancel(); reject(413, 'size', 'Requête trop longue.'); }
    bytes.push(chunk.value);
  }
  let result;
  try { result = JSON.parse(await new Blob(bytes).text()); } catch { reject(400, 'json', 'Requête JSON invalide.'); }
  if (!result || typeof result !== 'object' || Array.isArray(result)) reject(400, 'json', 'Requête JSON invalide.');
  return result;
}
async function createRoom(db, body, now) {
  const name = nickname(body.name);
  const token = claimFrom(body);
  await db.prepare('DELETE FROM rooms WHERE code IN (SELECT code FROM rooms WHERE expires <= ? LIMIT 24)').bind(now).run();
  // A retry derives the same invitation from the caller's private random claim, even
  // when the phone lost the reply containing the code. Only 35 hash bits are public.
  for (let attempt = 0; attempt < 8; attempt++) {
    const bytes = await digest('loveletter/invitation/' + attempt + '/' + token);
    const code = Array.from(bytes.subarray(0, 7), byte => alphabet[byte % 32]).join('');
    const key = await seatHash(code, token);
    const first = makeSeat(name, key, now);
    const data = {seats: [first], hostId: first.id, game: null, receipts: [], botAt: 0};
    const result = await db.prepare('INSERT INTO rooms(code, version, data, expires) VALUES (?, 1, ?, ?) ON CONFLICT(code) DO NOTHING')
      .bind(code, JSON.stringify(data), now + ROOM_TTL_MS).run();
    if (result.meta.changes) return reply({...snapshot({code, version: 1, data}, new Map(), now, first), token}, 201);
    const record = await lookup(db, code, now);
    const owner = record && seatFor(record.data, key);
    if (owner) {
      const presence = await readPresence(db, record);
      await heartbeat(db, code, owner, presence, now);
      return reply({...snapshot(record, presence, now, owner), token});
    }
  }
  reject(503, 'busy', 'Le salon n’a pas pu être créé. Réessayez.');
}
async function joinRoom(db, code, body, now) {
  const name = nickname(body.name);
  const token = claimFrom(body);
  const key = await seatHash(code, token);
  for (let attempt = 0; attempt < 6; attempt++) {
    const record = await requireRoom(db, code, now);
    const room = record.data;
    const presence = await readPresence(db, record);
    const existing = seatFor(room, key);
    if (existing) {
      await heartbeat(db, code, existing, presence, now);
      return reply({...snapshot(record, presence, now, existing), token});
    }
    if (room.game) reject(409, 'started', 'La partie a déjà commencé.');
    if (room.seats.length >= 6) reject(409, 'full', 'Les six sièges sont occupés.');
    const seat = makeSeat(name, key, now);
    room.seats.push(seat);
    elect(room, presence, now);
    if (await save(db, record, now)) return reply({...snapshot(record, presence, now, seat), token}, 201);
  }
  outdated();
}
function checkAction(body) {
  if (typeof body.id !== 'string' || !/^[a-zA-Z0-9_.-]{1,96}$/.test(body.id) ||
      !Number.isSafeInteger(body.version) || body.version < 1 || typeof body.type !== 'string') {
    reject(400, 'intent', 'L’action reçue est incomplète.');
  }
}
function change(room, seat, body, presence, now) {
  const game = room.game;
  const isHost = room.hostId === seat.id;
  const index = room.seats.indexOf(seat);
  function rememberResult() {
    room.previousResult = {
      round: game.round, terminal: game.phase === 'gameEnd',
      winners: [...game.roundResult.winners], spyWinner: game.roundResult.spyWinner,
      scores: game.players.map(p => p.score), gameWinners: [...game.gameWinners],
    };
  }
  function hostOnly() { if (!isHost) reject(403, 'host', 'Seul l’hôte peut effectuer cette action.'); }
  function lobbyOnly() { if (game) reject(409, 'started', 'La partie a déjà commencé.'); }
  function findSeat() {
    const other = room.seats.find(s => s.id === body.seat);
    if (!other) reject(400, 'seat', 'Ce siège est introuvable.');
    return other;
  }
  switch (body.type) {
    case 'addBot': {
      hostOnly(); lobbyOnly();
      if (room.seats.length >= 6) reject(409, 'full', 'Les six sièges sont occupés.');
      const name = botNames.find(name => !room.seats.some(s => s.name === name));
      room.seats.push({...makeSeat(name, null, now), bot: true, difficulty: checkLevel(body.difficulty)});
      break;
    }
    case 'removeBot':
    case 'difficulty': {
      hostOnly(); lobbyOnly();
      const other = findSeat();
      if (!other.bot) reject(409, 'human', 'Ce siège appartient à un joueur humain.');
      if (body.type === 'removeBot') room.seats.splice(room.seats.indexOf(other), 1);
      else other.difficulty = checkLevel(body.difficulty);
      break;
    }
    case 'replace': {
      hostOnly();
      const other = findSeat();
      if (other.bot || online(other, presence, now)) reject(409, 'present', 'Ce joueur est encore présent.');
      const fence = {id: other.id, keyHash: other.keyHash};
      other.bot = true;
      other.keyHash = null;
      other.difficulty = checkLevel(body.difficulty);
      if (game) {
        const player = game.players[room.seats.indexOf(other)];
        Object.assign(player, {bot: true, difficulty: other.difficulty});
        delete player.missedGuardCalls;
      }
      room.botAt = now + BOT_STEP_MS;
      return fence;
    }
    case 'start':
    case 'replay':
      hostOnly();
      if (body.type === 'start') lobbyOnly();
      if (body.type === 'replay' && game?.phase !== 'gameEnd') reject(409, 'phase', 'Terminez d’abord la partie.');
      if (room.seats.length < 2) reject(409, 'size', 'Il faut au moins deux participants.');
      if (body.type === 'replay') rememberResult();
      room.game = createGame(room.seats.map(({name, bot, difficulty}) => ({name, bot, difficulty})));
      room.botAt = now + BOT_STEP_MS;
      break;
    case 'nextRound':
      hostOnly();
      if (game?.phase !== 'roundEnd') reject(409, 'phase', 'La manche n’est pas terminée.');
      rememberResult();
      nextRound(game);
      room.botAt = now + BOT_STEP_MS;
      break;
    case 'leave':
      if (!game) room.seats.splice(index, 1);
      else seat.keyHash = null;
      elect(room, presence, now);
      break;
    case 'draw':
    case 'play':
    case 'chancellor':
      if (!game) reject(409, 'phase', 'La partie n’a pas encore commencé.');
      if (game.current !== index || game.players[index].bot) reject(403, 'turn', 'Ce n’est pas votre tour.');
      try {
        if (body.type === 'draw') drawCard(game);
        else if (body.type === 'play') playCard(game, {index: body.index, target: body.target, guess: body.guess});
        else resolveChancellor(game, {keep: body.keep, order: body.order});
      } catch (e) {
        reject(422, 'illegal', e instanceof Error ? e.message : 'Coup impossible.');
      }
      room.botAt = now + BOT_STEP_MS;
      break;
    default:
      reject(400, 'intent', 'Action inconnue.');
  }
}

async function visit(db, code, request, body, now, since) {
  let key;
  const auth = request.headers.get('Authorization');
  if (auth !== null) {
    const token = auth.match(/^Bearer (\S+)$/i)?.[1];
    if (!validClaim(token)) denied();
    key = await seatHash(code, token);
  } else if (body) denied();
  for (let attempt = 0; attempt < 6; attempt++) {
    const record = await requireRoom(db, code, now);
    const room = record.data;
    const presence = await readPresence(db, record);
    const seat = seatFor(room, key);
    if (!key) return reply(snapshot(record, presence, now));
    if (!seat) {
      if (body?.type === 'leave' && room.receipts.some(r => r.departure === key && body.id === r.id)) {
        return reply(snapshot(record, presence, now));
      }
      denied();
    }
    await heartbeat(db, code, seat, presence, now);
    const hostChanged = elect(room, presence, now);
    if (!body) {
      const botMoved = tick(room, now);
      const refreshExpiry = record.expires < now + ROOM_TTL_MS / 2;
      if ((hostChanged || botMoved || refreshExpiry) && !await save(db, record, now)) continue;
      if (since === String(record.version)) return reply(snapshot(record, presence, now, seat, true));
      return reply(snapshot(record, presence, now, seat));
    }
    if (room.receipts.some(r => r.seat === seat.id && r.id === body.id)) return reply(snapshot(record, presence, now, seat));
    if (record.version !== body.version) outdated();
    const fence = change(room, seat, body, presence, now);
    const receipt = {seat: seat.id, id: body.id};
    if (body.type === 'leave') receipt.departure = key;
    room.receipts.push(receipt);
    if (room.receipts.length > 128) room.receipts.shift();
    if (await save(db, record, now, fence)) return reply(snapshot(record, presence, now, body.type === 'leave' ? undefined : seat));
  }
  outdated();
}
/** Same-origin private rooms. The production Worker supplies env.DB and its own clock. */
export async function handleRooms(request, env, {now: clock = Date.now} = {}) {
  try {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/rooms(?:\/([a-z2-9]{7})(?:\/(join|action))?)?\/?$/i);
    if (!match) reject(404, 'route', 'Salon introuvable.');
    const code = match[1]?.toUpperCase();
    const route = match[2]?.toLowerCase();
    if (request.method === 'GET' && code && !route) {
      return await visit(env.DB, code, request, null, clock(), url.searchParams.get('since'));
    }
    if (request.method !== 'POST' || (code && !route)) reject(405, 'method', 'Méthode non autorisée.');
    const body = await readBody(request);
    const now = clock();
    if (!code) return await createRoom(env.DB, body, now);
    if (route === 'join') return await joinRoom(env.DB, code, body, now);
    checkAction(body);
    return await visit(env.DB, code, request, body, now, null);
  } catch (error) {
    if (error instanceof RoomError) return reply({error: error.message, code: error.code}, error.status);
    // Infrastructure and implementation details, including raw state, never reach a client.
    console.error('Love Letter room operation failed', error?.name ?? 'Error');
    return reply({error: 'Le salon est momentanément indisponible.', code: 'unavailable'}, 503);
  }
}
