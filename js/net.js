// Network layer. Game logic never touches the transport directly, so this file
// can be swapped for Firebase, PartyKit or anything else that offers the same
// small interface:
//
//   room.meta, room.seats[3], room.game, room.presence   current shared state
//   room.connect()         resolves once the stored room state has arrived
//   room.setMeta(meta)     room.setSeat(i, seat | null)   room.commit(game)
//   room.isHere(uid)       room.close()
//
// The default transport is MQTT over WebSocket on a free public broker.
//
// The broker is only trusted to relay live messages. A client that connects
// says "hello" and anyone already in the room answers with the full state, so a
// room lives as long as one person has it open. State is also published as
// retained messages, which helps when the broker keeps them, but public brokers
// often do not, so nothing depends on it. main.js keeps a copy in localStorage
// for the case where everyone left and someone comes back.

const BROKER_URL = 'wss://broker.emqx.io:8084/mqtt';
const PREFIX = 'three-way-ttt/v1';
const JOIN_WAIT_MS = 3500; // how long to wait for someone in the room to answer
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no look-alikes

const rand = () => Math.random().toString(36).slice(2, 10);

export function getUid() {
  try {
    let id = localStorage.getItem('twttt.uid');
    if (!id) {
      id = rand() + rand();
      localStorage.setItem('twttt.uid', id);
    }
    return id;
  } catch {
    return rand() + rand();
  }
}

export function randomCode() {
  let s = '';
  for (let k = 0; k < 4; k++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export function cleanCode(raw) {
  const s = String(raw || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  return s.length === 4 ? s : '';
}

// Total order on game documents so every client settles on the same one even
// if two writes land at the same seq.
const newer = (a, b) => !b || a.seq > b.seq || (a.seq === b.seq && String(a.nonce) > String(b.nonce));

export class MqttRoom {
  constructor(code, uid, onChange, onStatus = () => {}) {
    this.code = code;
    this.uid = uid;
    this.onChange = onChange;
    this.onStatus = onStatus;
    this.base = `${PREFIX}/${code}`;
    this.meta = null;
    this.seats = [null, null, null];
    this.game = null;
    this.presence = {};
    this.connected = false;
    this.client = null;
    this.tag = rand(); // this connection, so two tabs of one player still sync
    this.synced = false;
    this._ready = null;
    this._replyTimer = 0;
  }

  // Resolves once the room state has arrived, or after `maxWait` if nobody answers.
  connect(maxWait = JOIN_WAIT_MS) {
    return new Promise((resolve, reject) => {
      if (!window.mqtt) return reject(new Error('The network library did not load.'));
      let settled = false;
      const fail = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error('Could not reach the game server.')); }
      }, 12000);
      const presenceTopic = `${this.base}/presence/${this.uid}`;
      const c = (this.client = window.mqtt.connect(BROKER_URL, {
        clientId: `twttt_${this.uid}_${rand()}`,
        clean: true,
        keepalive: 20,
        reconnectPeriod: 2000,
        connectTimeout: 10000,
        // If this tab vanishes, the broker clears our presence for us.
        will: { topic: presenceTopic, payload: '', qos: 1, retain: true },
      }));
      c.on('connect', () => {
        c.subscribe(`${this.base}/#`, { qos: 1 }, (err) => {
          if (err) return;
          c.publish(presenceTopic, '1', { qos: 1, retain: true });
          // Ask whoever is here for the current state (also after a reconnect).
          this.synced = false;
          this._publish('hello', { from: this.tag }, false);
          this.connected = true;
          this.onStatus(true);
          if (!settled) {
            settled = true;
            clearTimeout(fail);
            const timer = setTimeout(() => { this._ready = null; resolve(); }, maxWait);
            this._ready = () => { clearTimeout(timer); this._ready = null; setTimeout(resolve, 200); };
            this._checkReady();
          }
        });
      });
      const down = () => {
        if (this.connected) { this.connected = false; this.onStatus(false); }
      };
      c.on('close', down);
      c.on('offline', down);
      c.on('error', () => {});
      c.on('message', (topic, payload) => this._receive(topic, payload.toString()));
    });
  }

  _checkReady() {
    if (this._ready && this.meta && this.game) this._ready();
  }

  _receive(topic, text) {
    const key = topic.slice(this.base.length + 1);
    let val = null;
    if (text) {
      try { val = JSON.parse(text); } catch { return; }
    }
    if (key === 'hello') {
      // Someone arrived: tell them we are here, and hand them the room.
      if (!val || val.from === this.tag) return;
      this._publish(`presence/${this.uid}`, 1);
      if (this.meta && this.game) {
        clearTimeout(this._replyTimer);
        this._replyTimer = setTimeout(() => {
          this._publish('sync', { to: val.from, meta: this.meta, seats: this.seats, game: this.game }, false);
        }, 40 + Math.random() * 360);
      }
      return;
    }
    if (key === 'sync') {
      if (!val || !val.game || typeof val.game.seq !== 'number') return;
      // Someone else answered first with a game at least as new as ours.
      if (!newer(this.game || val.game, val.game)) clearTimeout(this._replyTimer);
      if (!this.synced) {
        this.synced = true;
        if (val.meta) this.meta = val.meta;
        if (Array.isArray(val.seats)) this.seats = [0, 1, 2].map((i) => val.seats[i] || null);
      }
      if (newer(val.game, this.game)) this.game = val.game;
      this._checkReady();
      this.onChange();
      return;
    }
    if (key === 'meta') {
      this.meta = val;
    } else if (key === 'game') {
      if (!val || typeof val.seq !== 'number') return;
      const cur = this.game;
      if (cur && cur.seq === val.seq && cur.nonce === val.nonce) return; // our own echo
      if (newer(val, cur)) {
        this.game = val;
      } else {
        // A stale write overwrote the stored copy. Whoever wrote the current one restores it.
        if (cur.by === this.uid) setTimeout(() => this.game === cur && this._publish('game', cur), 250);
        return;
      }
    } else if (key.startsWith('seats/')) {
      const i = Number(key.slice(6));
      if (i >= 0 && i < 3) this.seats[i] = val;
    } else if (key.startsWith('presence/')) {
      const who = key.slice(9);
      if (val) this.presence[who] = true;
      else {
        delete this.presence[who];
        // Another of our own tabs closed; we are still here.
        if (who === this.uid && this.connected) this._publish(`presence/${this.uid}`, 1);
      }
    } else {
      return;
    }
    this._checkReady();
    this.onChange();
  }

  _publish(key, val, retain = true) {
    if (!this.client) return;
    this.client.publish(`${this.base}/${key}`, val == null ? '' : JSON.stringify(val), { qos: 1, retain });
  }

  // Brings back a room from a saved copy when nobody else is in it.
  restore(saved) {
    this.meta = saved.meta;
    this.seats = [0, 1, 2].map((i) => (saved.seats && saved.seats[i]) || null);
    this.game = saved.game;
    this.synced = true;
    this._publish('meta', this.meta);
    this.seats.forEach((seat, i) => this._publish(`seats/${i}`, seat));
    this._publish('game', this.game);
  }

  isHere(uid) {
    return uid === this.uid ? true : !!this.presence[uid];
  }

  setMeta(meta) {
    this.meta = meta;
    this._publish('meta', meta);
    this.onChange();
  }

  setSeat(i, seat) {
    this.seats[i] = seat;
    this._publish(`seats/${i}`, seat);
    this.onChange();
  }

  // Stamps the next seq and stores the game document.
  commit(game) {
    const g = { ...game, seq: (this.game ? this.game.seq : 0) + 1, nonce: rand(), by: this.uid };
    this.game = g;
    this._publish('game', g);
    this.onChange();
  }

  close() {
    if (!this.client) return;
    try {
      this.client.publish(`${this.base}/presence/${this.uid}`, '', { qos: 1, retain: true });
      this.client.end();
    } catch {}
    this.client = null;
  }
}

// Hot-seat mode: same interface, nothing leaves the page.
export class LocalRoom {
  constructor(uid, onChange) {
    this.code = '';
    this.uid = uid;
    this.onChange = onChange;
    this.meta = null;
    this.seats = [null, null, null];
    this.game = null;
    this.presence = {};
    this.connected = true;
  }
  connect() { return Promise.resolve(); }
  restore() {}
  isHere() { return true; }
  setMeta(meta) { this.meta = meta; this.onChange(); }
  setSeat(i, seat) { this.seats[i] = seat; this.onChange(); }
  commit(game) {
    this.game = { ...game, seq: (this.game ? this.game.seq : 0) + 1 };
    this.onChange();
  }
  close() {}
}
