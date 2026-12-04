// The room invitation contains only its public code. Seat credentials stay on this device.
const key = code => 'loveletter-seat-' + code;
const memory = new Map();
function read(code) {
  try { return JSON.parse(localStorage.getItem(key(code)) || 'null') || memory.get(code) || {}; }
  catch { return memory.get(code) || {}; }
}
function save(code, value) {
  memory.set(code, value);
  try { localStorage.setItem(key(code), JSON.stringify(value)); }
  catch { /* An ephemeral seat still works in a tab without writable storage. */ }
}

function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}

class HttpError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function request(path, {token, body} = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const headers = {Accept:'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch('/api/rooms' + path, {
      method:body ? 'POST' : 'GET', headers, body:body ? JSON.stringify(body) : undefined,
      signal:controller.signal, cache:'no-store', credentials:'same-origin',
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new HttpError(value.error || 'Le salon est momentanément indisponible.', response.status);
    if (!value.code && !value.left) throw new Error('Réponse du salon indisponible.');
    return value;
  } finally { clearTimeout(timeout); }
}

export function invitation(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('salon', code);
  return url.href;
}
export function normalizeCode(input) {
  let value = input.trim();
  if (/^https?:\/\//i.test(value)) {
    try { value = new URL(value).searchParams.get('salon') || ''; }
    catch { return ''; }
  }
  return value.trim().toUpperCase();
}
export class RoomClient {
  constructor(code, {onUpdate,onStatus,onError,onLeft}) {
    this.code = code;
    this.onUpdate = onUpdate;
    this.onStatus = onStatus;
    this.onError = onError;
    this.onLeft = onLeft;
    this.closed = false;
    this.busy = false;
    this.offline = false;
    this.timer = null;
    this.reading = false;
    this.room = null;
    this.stamp = 0;
    this.path = code ? '/' + encodeURIComponent(code) : '';
    const stored = code ? read(code) : {};
    this.token = stored.token;
    this.pending = stored.pending;
  }
  get locked() { return this.busy || !!this.pending || this.offline; }
  stop() { this.closed = true; clearTimeout(this.timer); }
  remember() { save(this.code,{token:this.token,pending:this.pending}); }
  status(offline) {
    if (this.offline === offline) return;
    this.offline = offline;
    this.onStatus();
  }
  receive(snapshot) {
    if (this.closed || (this.room && this.room.version > snapshot.version)) return;
    if (snapshot.token) {
      this.token = snapshot.token;
      this.code = snapshot.code;
      this.path = '/' + encodeURIComponent(this.code);
      this.remember();
    }
    const {token,...room} = snapshot;
    const changed = !this.room || this.room.version !== room.version ||
      this.room.me !== room.me || this.room.hostId !== room.hostId ||
      JSON.stringify(this.room.seats) !== JSON.stringify(room.seats);
    this.room = room;
    if (changed) this.onUpdate(room);
  }
  schedule(delay = 1100) {
    clearTimeout(this.timer);
    if (!this.closed && this.code && !document.hidden) this.timer = setTimeout(() => this.refresh(),delay);
  }
  async refresh() {
    if (this.closed || !this.code || this.reading || this.busy) return;
    if (this.pending && this.token) { await this.sendPending(); return; }
    this.reading = true;
    const stamp = this.stamp;
    try {
      const since = this.token && this.room?.me ? '?since=' + this.room.version : '';
      let room = await request(this.path + since,{token:this.token});
      if (room.unchanged) room = {...this.room,...room,game:this.room.game};
      if (this.closed || stamp !== this.stamp) return;
      this.status(false);
      this.receive(room);
    } catch (error) {
      if (this.closed || stamp !== this.stamp) return;
      if (error.status === 401 || error.status === 403) {
        this.token = null;
        this.pending = null;
        this.remember();
        this.room = null;
        this.onError('Votre siège n’est plus disponible.');
        this.onLeft(false);
      } else if (error.status === 404) {
        this.stop();
        this.onError('Ce salon est introuvable ou a expiré.');
        this.onLeft(true);
      } else this.status(true);
    } finally {
      this.reading = false;
      this.schedule(this.offline ? 2500 : 1100);
    }
  }
  async enter(name, create) {
    if (this.busy || this.closed) return;
    this.busy = true;
    this.stamp++;
    this.onStatus();
    const entryKey = 'loveletter-entry-' + (create ? 'create' : this.code);
    let entry;
    try { entry = JSON.parse(sessionStorage.getItem(entryKey)); } catch {}
    if (!entry || entry.name !== name) entry = {name,claim:newId()};
    try { sessionStorage.setItem(entryKey,JSON.stringify(entry)); } catch {}
    try {
      const room = await request(create ? '' : this.path + '/join', {body:entry});
      if (this.closed) return;
      this.status(false);
      this.receive(room);
      try { sessionStorage.removeItem(entryKey); } catch {}
    } catch (error) {
      if (error.status && error.status < 500) {
        try { sessionStorage.removeItem(entryKey); } catch {}
      }
      if (!this.closed) this.onError(error.status ? error.message : 'Connexion impossible. Réessayez lorsque le réseau est disponible.');
    } finally {
      this.busy = false;
      if (!this.closed) { this.onStatus(); this.schedule(); }
    }
  }
  act(type, fields = {}) {
    if (!this.room?.me || this.locked || this.closed) return;
    this.pending = {type,...fields,version:this.room.version,id:newId()};
    this.remember();
    return this.sendPending();
  }
  async sendPending() {
    if (this.busy || !this.pending || this.closed) return;
    this.busy = true;
    this.stamp++;
    this.onStatus();
    const intent = this.pending;
    try {
      const result = await request(this.path + '/action',{token:this.token,body:intent});
      if (this.closed) return;
      this.pending = null;
      if (intent.type === 'leave') {
        this.token = null;
        this.remember();
        this.stop();
        this.onLeft(true);
        return;
      }
      this.remember();
      this.status(false);
      this.receive(result);
    } catch (error) {
      if (this.closed) return;
      if (error.status && error.status < 500) {
        this.pending = null;
        this.remember();
        this.onError(error.message);
      } else this.status(true);
    } finally {
      this.busy = false;
      if (!this.closed) { this.onStatus(); this.schedule(this.pending ? 2000 : 100); }
    }
  }
}
