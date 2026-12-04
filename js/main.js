// Boot, routing and wiring between the engine, the network and the UI.

import * as R from './rules.js';
import { aiAction } from './ai.js';
import { MqttRoom, LocalRoom, getUid, randomCode, cleanCode } from './net.js';
import * as UI from './ui.js';

const params = new URLSearchParams(location.search);
const isLocal = params.get('local') === '1';
const uid = getUid();
const ROOM_TTL = 24 * 60 * 60 * 1000;
const HOST_GRACE = 10000;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const cleanName = (s, fallback) => String(s || '').trim().slice(0, 14) || fallback;
const myName = () => cleanName(store.get('twttt.name'), 'Player');

let room = null;
let mode = 'piece';
let turnKey = '';
let cpuTimer = 0;
let hostSeen = Date.now();
let wasMyTurn = false;
let deadline = 0; // when the current turn runs out, by this device's clock
let skipSent = -1;
let eventKey = null; // last board event announced on this device
const newSeed = () => Math.floor(Math.random() * 2 ** 31);

// ---- Derived facts ----------------------------------------------------------------

const mySeats = () => [0, 1, 2].filter((s) => room.seats[s] && room.seats[s].type === 'human' && room.seats[s].uid === uid);
const isHost = () => isLocal || (room.meta && room.meta.hostUid === uid);
const here = (s) => { const seat = room.seats[s]; return !!seat && (seat.type !== 'human' || room.isHere(seat.uid)); };

function seatName(s) {
  const seat = room.seats[s];
  if (!seat) return UI.COLOR_NAMES[s];
  return seat.type === 'human' ? seat.name : `${UI.COLOR_NAMES[s]} bot`;
}

// The seat whose most recent action may be taken back by this player, or -1.
function undoSeat() {
  const g = room.game;
  if (!g || g.phase !== 'playing') return -1;
  const mine = mySeats();
  let idx = -1;
  for (let k = g.log.length - 1; k >= 0; k--) if (mine.includes(g.log[k].seat) && g.log[k].kind !== 'skip') { idx = k; break; }
  if (idx < 0) return -1;
  const humans = room.seats.filter((s) => s && s.type === 'human').length;
  // With other people in the game, only the very last action can be taken back.
  if (!isLocal && humans > 1 && idx !== g.log.length - 1) return -1;
  return g.log[idx].seat;
}

// ---- Actions ------------------------------------------------------------------------

function act(seat, action) {
  const err = R.validateGame(room.game, seat, action);
  if (err) { UI.toast(err); return false; }
  room.commit(R.reduceGame(room.game, seat, action));
  return true;
}

function activeSeat() {
  const g = room.game;
  if (!g || g.phase !== 'playing' || g.st.over) return -1;
  return mySeats().includes(g.st.turn) ? g.st.turn : -1;
}

function effectiveMode() {
  const st = room.game.st;
  const seat = activeSeat();
  if (seat < 0) return 'piece';
  if (st.wallsThisTurn > 0) return 'wall';
  if (mode === 'wall' && st.walls[seat] === 0) return 'piece';
  if (mode === 'zap' && st.zaps[seat] === 0) return 'piece';
  return mode;
}

async function share() {
  const url = `${location.origin}${location.pathname}?room=${room.code}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: 'Three-Way Tic Tac Toe', text: `Join my game. Room code ${room.code}.`, url });
      return;
    }
    await navigator.clipboard.writeText(url);
    UI.toast('Invite link copied.');
  } catch {
    UI.toast(`Share this link: ${url}`);
  }
}

const handlers = {
  cell(i) {
    const seat = activeSeat();
    if (seat < 0) {
      if (mySeats().length && !room.game.st.over) UI.toast('It is not your turn.');
      return;
    }
    const m = effectiveMode();
    act(seat, { kind: m === 'zap' ? 'zap' : m, i });
  },
  mode(m) { mode = m; render(); },
  endTurn() { const s = activeSeat(); if (s >= 0) act(s, { kind: 'endTurn' }); },
  undo() { const s = undoSeat(); if (s >= 0) act(s, { kind: 'undo' }); },
  newRound() {
    if (!room.game.st.over && !confirm('Abandon this round? Nobody scores it, and the next player starts.')) return;
    act(-1, { kind: 'newRound', seed: newSeed() });
  },
  resetMatch() {
    if (confirm('Reset the match? Wins and ties go back to zero.')) act(-1, { kind: 'resetMatch', seed: newSeed() });
  },
  start() {
    if (room.seats.every(Boolean)) act(-1, { kind: 'start', seed: newSeed() });
  },
  share,
  setShape(shape) { if (isHost()) act(-1, { kind: 'setShape', shape }); },
  setTimer(seconds) { if (isHost()) act(-1, { kind: 'setTimer', seconds }); },
  claim(s) {
    if (room.seats[s] || mySeats().length) return;
    room.setSeat(s, { uid, name: myName(), type: 'human' });
  },
  rename(s, value) {
    const seat = room.seats[s];
    if (!seat || seat.type !== 'human') return;
    const name = cleanName(value, UI.COLOR_NAMES[s]);
    if (!isLocal) store.set('twttt.name', name);
    if (name !== seat.name) room.setSeat(s, { ...seat, name });
    else render();
  },
  seatType(s, v) {
    if (!isHost()) return;
    if (v === 'open') room.setSeat(s, null);
    else if (v === 'human') room.setSeat(s, { uid, name: UI.COLOR_NAMES[s], type: 'human' });
    else room.setSeat(s, { uid: null, name: 'Computer', type: v });
  },
};

// ---- Computer seats -------------------------------------------------------------------

// The host's browser plays the computer seats. If the host has been away for
// 10 s, the connected human in the lowest seat takes over.
function iAmCpuRunner() {
  if (isLocal) return true;
  const host = room.meta && room.meta.hostUid;
  if (host === uid) return true;
  if (room.isHere(host)) { hostSeen = Date.now(); return false; }
  if (Date.now() - hostSeen < HOST_GRACE) return false;
  const stand = room.seats.find((s) => s && s.type === 'human' && room.isHere(s.uid));
  return !!stand && stand.uid === uid;
}

function cpuDue() {
  const g = room && room.game;
  if (!g || g.phase !== 'playing' || g.st.over) return null;
  const seat = room.seats[g.st.turn];
  if (!seat || seat.type === 'human') return null;
  return iAmCpuRunner() ? seat : null;
}

function scheduleCpu() {
  if (cpuTimer || !cpuDue()) return;
  const seq = room.game.seq;
  cpuTimer = setTimeout(() => {
    cpuTimer = 0;
    const seat = cpuDue();
    if (seat && room.game.seq === seq) {
      const st = room.game.st;
      act(st.turn, aiAction(st, st.turn, seat.type));
    } else {
      scheduleCpu();
    }
  }, 450 + Math.random() * 250);
}

// ---- Turn timer -----------------------------------------------------------------------

// Each device counts 10 s from when it saw the turn begin. The player on turn
// skips themselves at zero; if they are gone, whoever runs the computer seats
// skips them a moment later.
function tickTimer() {
  const g = room && room.game;
  const seat = g && g.phase === 'playing' && !g.st.over ? room.seats[g.st.turn] : null;
  const total = g ? R.turnSeconds(g) : 0;
  if (!seat || seat.type !== 'human' || !total) return UI.setTimer(null);
  const left = (deadline - Date.now()) / 1000;
  UI.setTimer(left, total, UI.COLOR_KEYS[g.st.turn]);
  if (skipSent === g.seq) return;
  const mine = mySeats().includes(g.st.turn);
  if ((mine && left <= 0) || (!mine && left <= -2.5 && iAmCpuRunner())) {
    skipSent = g.seq;
    if (mine) UI.toast('Out of time. Your turn was skipped.');
    act(g.st.turn, { kind: 'skip' });
  }
}

// ---- Render ---------------------------------------------------------------------------

function bannerFor(g, seat) {
  const st = g.st;
  if (st.over) {
    const { winner, top } = R.outcome(st);
    return winner < 0
      ? { text: `Round tied at ${top}`, tone: 'over' }
      : { text: `${seatName(winner)} wins the round with ${top}`, tone: `over ${UI.COLOR_KEYS[winner]}` };
  }
  const turnSeat = room.seats[st.turn];
  const tone = UI.COLOR_KEYS[st.turn];
  if (!turnSeat) return { text: `Waiting for someone to take the ${UI.COLOR_NAMES[st.turn]} seat…`, tone };
  if (seat >= 0) {
    const m = effectiveMode();
    if (st.wallsThisTurn > 0) return { text: 'Wall placed. Place your second wall or end your turn.', tone };
    if (m === 'wall') return { text: 'Tap an open cell to build a wall.', tone };
    if (m === 'zap') return { text: 'Tap any piece or wall to remove it. The cell freezes for two laps.', tone };
    return { text: isLocal ? `${seatName(seat)}, your turn` : 'Your turn', tone: `${tone} mine` };
  }
  if (turnSeat.type !== 'human') return { text: `${seatName(st.turn)} is thinking…`, tone };
  return { text: `Waiting for ${seatName(st.turn)}…`, tone };
}

function render() {
  if (!room || !room.game) return;
  const g = room.game;
  const base = {
    local: isLocal, code: room.code, connected: room.connected, isHost: isHost(),
    seats: room.seats, mySeats: mySeats(), here, game: g,
  };
  if (g.phase === 'lobby') {
    UI.renderLobby(base, handlers);
    return;
  }
  const seat = activeSeat();
  const { scores, lines } = R.countBoard(g.st.grid, g.st.bonus);
  const b = bannerFor(g, seat);
  UI.renderGame({
    ...base, scores, lines,
    activeSeat: seat,
    mode: effectiveMode(),
    winner: g.st.over ? R.outcome(g.st).winner : -1,
    banner: b.text, bannerTone: b.tone,
    canUndo: undoSeat() >= 0,
  }, handlers);
}

// A copy of the room on this device, used to bring it back if everyone left.
function saveRoom() {
  if (isLocal || !room.meta) return;
  try {
    store.set('twttt.room', JSON.stringify({ code: room.code, at: Date.now(), meta: room.meta, seats: room.seats, game: room.game }));
  } catch {}
}

function savedRoom(code) {
  try {
    const s = JSON.parse(store.get('twttt.room'));
    return s && s.code === code && s.meta && s.game && Date.now() - s.at < ROOM_TTL ? s : null;
  } catch {
    return null;
  }
}

function onChange() {
  if (!room || !room.game) return;
  saveRoom();
  const g = room.game;
  const key = `${g.match.round}:${g.st.tick}:${g.phase}`;
  if (key !== turnKey) { turnKey = key; mode = 'piece'; deadline = Date.now() + R.turnSeconds(g) * 1000; }
  render();
  // Announce a board event once, but not one that was already there on arrival.
  const last = g.st.last;
  const ek = last ? `${g.match.round}:${last.tick}:${last.kind}` : '';
  if (ek && ek !== eventKey && eventKey !== null) UI.announceEvent(last);
  eventKey = ek;
  tickTimer();
  // Make the arrival of a turn hard to miss when playing online.
  const mine = !isLocal && activeSeat() >= 0;
  if (mine && !wasMyTurn) UI.announceTurn();
  wasMyTurn = mine;
  document.title = mine ? 'Your turn! · Three-Way Tic Tac Toe' : 'Three-Way Tic Tac Toe';
  scheduleCpu();
}

// ---- Boot -----------------------------------------------------------------------------

function landing(error) {
  UI.renderLanding({ name: store.get('twttt.name') || '', error }, {
    create(name) { store.set('twttt.name', cleanName(name, 'Player')); createRoom(); },
    join(code, name) {
      store.set('twttt.name', cleanName(name, 'Player'));
      const c = cleanCode(code);
      if (!c) return landing('Room codes are 4 letters.');
      location.search = `?room=${c}`;
    },
  });
}

const connectError = () => UI.renderMessage(
  { heading: 'Could not connect', body: 'The game server did not answer. Check your connection and try again.', action: 'Try again' },
  { action: () => location.reload() },
);

function adopt(r) {
  room = r;
  addEventListener('pagehide', () => r.close());
  // A page restored from the back/forward cache has a closed connection.
  addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
  setInterval(scheduleCpu, 3000);
  setInterval(tickTimer, 200);
  onChange();
}

async function createRoom() {
  UI.renderMessage({ heading: 'Setting up your room…', busy: true }, {});
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = randomCode();
      const r = new MqttRoom(code, uid, () => room === r && onChange(), () => room === r && render());
      await r.connect(1500);
      const taken = r.meta && r.meta.hostUid !== uid && Date.now() - r.meta.createdAt < ROOM_TTL;
      if (taken) { r.close(); continue; }
      history.replaceState(null, '', `?room=${code}`);
      r.setMeta({ hostUid: uid, createdAt: Date.now() });
      r.setSeat(0, { uid, name: myName(), type: 'human' });
      r.setSeat(1, null);
      r.setSeat(2, null);
      r.commit(R.newGame());
      adopt(r);
      return;
    }
    landing('Could not find a free room code. Try again.');
  } catch {
    connectError();
  }
}

async function joinRoom(code) {
  UI.renderMessage({ heading: `Joining room ${code}…`, busy: true }, {});
  const r = new MqttRoom(code, uid, () => room === r && onChange(), () => room === r && render());
  try {
    await r.connect();
  } catch {
    return connectError();
  }
  if (!r.meta || !r.game) {
    const saved = savedRoom(code);
    if (saved) r.restore(saved);
  }
  if (!r.meta || !r.game) {
    r.close();
    return UI.renderMessage(
      { heading: `Nobody is in room ${code}`, body: 'A room stays open while at least one player has it on screen. Check the code, ask your host to reopen their link, or start a room of your own.', action: 'Back to start' },
      { action: () => { location.search = ''; } },
    );
  }
  room = r;
  // New arrivals take the first open seat while the room is still in the lobby.
  if (r.game.phase === 'lobby' && mySeats().length === 0) {
    const open = r.seats.findIndex((s) => !s);
    if (open >= 0) r.setSeat(open, { uid, name: myName(), type: 'human' });
  }
  adopt(r);
}

function startLocal() {
  const r = new LocalRoom(uid, () => room === r && onChange());
  r.meta = { hostUid: uid, createdAt: Date.now() };
  r.seats = [0, 1, 2].map((s) => ({ uid, name: UI.COLOR_NAMES[s], type: 'human' }));
  r.game = R.newGame();
  room = r;
  setInterval(tickTimer, 200);
  onChange();
}

const code = cleanCode(params.get('room'));
if (isLocal) startLocal();
else if (code) joinRoom(code);
else landing(params.get('room') ? 'Room codes are 4 letters.' : '');
