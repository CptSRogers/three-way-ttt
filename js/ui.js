// Rendering. Takes plain view models and handler callbacks; knows nothing about the network.

import { N, CELLS, EMPTY, WALL, VOID, SHAPE_KEYS, shapeMask, TURN_OPTIONS, turnSeconds, isFrozen, lapsLeft } from './rules.js';

export const COLOR_KEYS = ['red', 'yellow', 'teal'];
export const COLOR_NAMES = ['Red', 'Yellow', 'Teal'];
const MARK_NAMES = ['X', 'O', 'triangle'];

const app = () => document.getElementById('app');

// Tiny element builder. Strings always go in as text, never as markup.
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// Sticker-style marks: an ink outline under the colour stroke.
const two = (shape, w) =>
  `<g fill="none" stroke-linecap="round" stroke-linejoin="round">` +
  `<g stroke="var(--ink)" stroke-width="${w + 9}">${shape}</g>` +
  `<g stroke="currentColor" stroke-width="${w}">${shape}</g></g>`;
const MARK_SVG = [
  two('<path d="M26 26 74 74M74 26 26 74"/>', 15),
  two('<circle cx="50" cy="50" r="27"/>', 15),
  two('<path d="M50 23 79 74H21Z"/>', 14),
  '<rect x="10" y="10" width="80" height="80" rx="10" fill="var(--ink)"/>' +
    '<path d="M10 37h80M10 63h80M50 10v27M30 37v26M70 37v26M50 63v27" stroke="var(--cobalt-soft)" stroke-width="4" fill="none"/>',
];

function mark(v, cls = 'mark') {
  const span = h('span', { class: `${cls} ${v === WALL ? 'wall' : COLOR_KEYS[v]}`, 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 100 100">${MARK_SVG[v]}</svg>`;
  return span;
}

let toastTimer = 0;
export function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

const title = () => h('h1', { class: 'title' }, h('span', {}, 'Three-Way'), ' Tic Tac Toe');

function mount(view, node) {
  const root = app();
  // Keep focus and typed text when a view is rebuilt under the player.
  const active = document.activeElement;
  const keep = active && active.id && root.contains(active)
    ? { id: active.id, value: active.value, a: active.selectionStart, b: active.selectionEnd }
    : null;
  root.replaceChildren(node);
  root.dataset.view = view;
  if (keep) {
    const el = document.getElementById(keep.id);
    if (el) {
      if (el.tagName === 'INPUT') {
        el.value = keep.value;
        try { el.setSelectionRange(keep.a, keep.b); } catch {}
      }
      el.focus();
    }
  }
}

// ---- Landing ----------------------------------------------------------------

export function renderLanding({ name, error }, on) {
  const nameInput = h('input', { id: 'name', type: 'text', maxlength: '14', value: name, autocomplete: 'nickname', placeholder: 'Your name' });
  const codeInput = h('input', {
    id: 'code', type: 'text', maxlength: '4', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABCD',
    oninput: (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); },
  });
  mount('landing', h('div', { class: 'panel landing' },
    title(),
    h('p', { class: 'lede' }, 'Three players, one 9×9 board. Three in a row scores 3, and every piece longer adds 1. Walls block, removes freeze, and the board throws in a few surprises. Turns are on a clock.'),
    error && h('p', { class: 'error', role: 'alert' }, error),
    h('label', { class: 'field', for: 'name' }, 'Your name', nameInput),
    h('button', { class: 'btn primary', type: 'button', onclick: () => on.create(nameInput.value) }, 'Create room'),
    h('form', { class: 'join', onsubmit: (e) => { e.preventDefault(); on.join(codeInput.value, nameInput.value); } },
      h('label', { class: 'field', for: 'code' }, 'Have a code?', codeInput),
      h('button', { class: 'btn', type: 'submit' }, 'Join'),
    ),
    h('a', { class: 'quiet-link', href: '?local=1' }, 'Play on this device instead'),
  ));
}

export function renderMessage({ heading, body, action, busy }, on) {
  mount('message', h('div', { class: 'panel message' },
    title(),
    h('h2', {}, heading),
    body && h('p', {}, body),
    busy && h('div', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
    action && h('button', { class: 'btn primary', type: 'button', onclick: on.action }, action),
  ));
}

// ---- Seats (lobby, and the host's settings in game) ---------------------------

function seatLabel(seat) {
  if (!seat) return 'Open seat';
  if (seat.type === 'human') return seat.name;
  return `Computer · ${seat.type}`;
}

function seatControls(vm, s, on) {
  const seat = vm.seats[s];
  const mine = vm.mySeats.includes(s);
  const out = [];
  if (mine) {
    out.push(h('input', {
      id: `seat-name-${s}`, class: 'seat-name', type: 'text', maxlength: '14', value: seat.name, 'aria-label': `${COLOR_NAMES[s]} player name`,
      onchange: (e) => on.rename(s, e.target.value),
    }));
  }
  if (!seat && !vm.local && vm.mySeats.length === 0) {
    out.push(h('button', { class: 'btn small', type: 'button', onclick: () => on.claim(s) }, 'Sit here'));
  }
  if (vm.isHost) {
    const options = vm.local
      ? [['human', 'Human'], ['easy', 'Computer · easy'], ['hard', 'Computer · hard']]
      : seat && seat.type === 'human'
        ? [['keep', mine ? 'You' : 'Player'], ['open', mine ? 'Leave seat' : 'Remove player'], ['easy', 'Computer · easy'], ['hard', 'Computer · hard']]
        : [['open', 'Open'], ['easy', 'Computer · easy'], ['hard', 'Computer · hard']];
    const current = !seat ? 'open' : seat.type === 'human' ? (vm.local ? 'human' : 'keep') : seat.type;
    const sel = h('select', {
      id: `seat-type-${s}`, 'aria-label': `${COLOR_NAMES[s]} seat`,
      onchange: (e) => { const v = e.target.value; e.target.blur(); if (v !== 'keep') on.seatType(s, v); },
    }, options.map(([v, label]) => h('option', { value: v }, label)));
    sel.value = current;
    out.push(sel);
  }
  return out;
}

function seatCard(vm, s, on) {
  const seat = vm.seats[s];
  return h('li', { class: `seat ${COLOR_KEYS[s]} ${seat ? '' : 'open'}` },
    mark(s, 'mark big'),
    h('div', { class: 'seat-body' },
      h('div', { class: 'seat-line' },
        h('strong', {}, seatLabel(seat)),
        seat && seat.type === 'human' && !vm.local && h('span', { class: `dot ${vm.here(s) ? 'on' : ''}`, title: vm.here(s) ? 'Connected' : 'Away' }),
        vm.mySeats.includes(s) && !vm.local && h('span', { class: 'tag' }, 'You'),
      ),
      h('div', { class: 'seat-controls' }, seatControls(vm, s, on)),
    ),
  );
}

const SHAPE_NAMES = { square: 'Square', hexagon: 'Hexagon', diamond: 'Diamond', trapezoid: 'Trapezoid', triangle: 'Triangle', cross: 'Cross' };

// The host picks the board shape in the lobby or between rounds. Everyone sees the preview.
function shapeControl(vm, on) {
  const g = vm.game;
  const shape = SHAPE_KEYS.includes(g.shape) ? g.shape : 'square';
  const mask = shapeMask(shape);
  const preview = h('div', { class: 'shape-preview', 'aria-hidden': 'true' }, mask.map((cellOn) => h('i', { class: cellOn ? 'on' : '' })));
  const cells = mask.filter(Boolean).length;
  if (!vm.isHost) return h('div', { class: 'shape-row' }, preview, h('p', { class: 'hint' }, `Board: ${SHAPE_NAMES[shape].toLowerCase()}, ${cells} cells`));
  const open = g.phase === 'lobby' || g.st.over;
  const sel = h('select', {
    id: 'board-shape', disabled: !open,
    onchange: (e) => { const v = e.target.value; e.target.blur(); on.setShape(v); },
  }, SHAPE_KEYS.map((k) => h('option', { value: k }, `${SHAPE_NAMES[k]} · ${shapeMask(k).filter(Boolean).length} cells`)));
  sel.value = shape;
  return h('div', { class: 'shape-row' }, preview,
    h('label', { class: 'field', for: 'board-shape' }, open ? 'Board shape' : 'Board shape (change it between rounds)', sel));
}

const timerLabel = (n) => (n ? `${n} seconds` : 'No timer');

// The host picks the turn timer in the lobby or between rounds.
function timerControl(vm, on) {
  const g = vm.game;
  const now = turnSeconds(g);
  if (!vm.isHost) return h('p', { class: 'hint' }, `Turn timer: ${timerLabel(now).toLowerCase()}`);
  const open = g.phase === 'lobby' || g.st.over;
  const sel = h('select', {
    id: 'turn-timer', disabled: !open,
    onchange: (e) => { const v = Number(e.target.value); e.target.blur(); on.setTimer(v); },
  }, TURN_OPTIONS.map((n) => h('option', { value: String(n) }, timerLabel(n))));
  sel.value = String(now);
  return h('label', { class: 'field timer-field', for: 'turn-timer' },
    open ? 'Turn timer' : 'Turn timer (change it between rounds)', sel);
}

function shareBox(vm, on) {
  if (vm.local) return null;
  return h('div', { class: 'share' },
    h('div', { class: 'code', 'aria-label': `Room code ${vm.code.split('').join(' ')}` }, vm.code.split('').map((ch) => h('span', {}, ch))),
    h('button', { class: 'btn small', type: 'button', onclick: on.share }, 'Copy invite link'),
  );
}

export function renderLobby(vm, on) {
  const full = vm.seats.every(Boolean);
  mount('lobby', h('div', { class: 'panel lobby' },
    title(),
    vm.local
      ? h('p', { class: 'lede' }, 'Everyone plays on this device. Set each seat, then start.')
      : h('p', { class: 'lede' }, 'Send friends the link or the code. Empty seats can be played by the computer.'),
    shareBox(vm, on),
    !vm.connected && h('p', { class: 'error' }, 'Reconnecting…'),
    h('ul', { class: 'seats' }, [0, 1, 2].map((s) => seatCard(vm, s, on))),
    shapeControl(vm, on),
    timerControl(vm, on),
    vm.isHost
      ? h('button', { class: 'btn primary', type: 'button', disabled: !full, onclick: on.start }, 'Start game')
      : h('p', { class: 'hint' }, vm.mySeats.length ? 'Waiting for the host to start…' : 'You are watching. Take an open seat to play.'),
    vm.isHost && !full && h('p', { class: 'hint' }, 'Fill every seat with a player or a computer to start.'),
  ));
}

// ---- Game ---------------------------------------------------------------------

const EVENT_TEXT = {
  meteor: ['Meteor incoming', 'Everything in the marked 2×2 area is destroyed in 3 turns.'],
  impact: ['Meteor strike', 'The marked area was wiped out.'],
  frost: ['Frost', 'A patch of the board froze for two laps.'],
  rubble: ['Rubble', 'A wall dropped onto the board.'],
  quake: ['Quake', 'A whole line slid one step.'],
  swap: ['Swap', 'Two pieces traded places.'],
  thaw: ['Thaw', 'The ice melted and a wall crumbled.'],
  bonus: ['Bonus cell', 'A line through it scores 2 extra.'],
  turncoat: ['Turncoat', 'A piece changed sides.'],
};

// Shows what the board just did and pulses the cells it touched.
let eventTimer = 0;
export function announceEvent(ev) {
  if (!G || !EVENT_TEXT[ev.kind]) return;
  const [name, what] = EVENT_TEXT[ev.kind];
  G.event.firstChild.textContent = name;
  G.event.lastChild.textContent = what;
  // Keep the card off the cells it is talking about.
  G.event.classList.toggle('low', (ev.cells || []).some((i) => i < 3 * N));
  G.event.classList.add('show');
  for (const cell of G.cells) cell.classList.remove('hit');
  void G.root.offsetWidth;
  for (const i of ev.cells || []) if (G.cells[i]) G.cells[i].classList.add('hit');
  clearTimeout(eventTimer);
  eventTimer = setTimeout(() => {
    G.event.classList.remove('show');
    for (const cell of G.cells) cell.classList.remove('hit');
  }, 4200);
}

// Turn countdown. `left` is seconds remaining, or null to hide it.
export function setTimer(left, total, colorKey) {
  if (!G) return;
  G.timer.hidden = left == null;
  if (left == null) return;
  const secs = Math.max(0, Math.ceil(left));
  G.timer.className = `timer ${colorKey} ${secs <= 3 ? 'low' : ''}`;
  G.timer.firstChild.style.transform = `scaleX(${Math.max(0, Math.min(1, left / total))})`;
  G.timer.lastChild.textContent = secs;
}

// The moment a turn arrives: screen flash, banner pop, chime, buzz.
let audio = null;
export function announceTurn() {
  if (G) {
    // Tint the whole screen for a moment and pop the banner; the board stays clear.
    G.flash.classList.remove('go');
    G.banner.classList.remove('pop');
    void G.flash.offsetWidth; // restart the animations
    G.flash.classList.add('go');
    G.banner.classList.add('pop');
  }
  try { navigator.vibrate && navigator.vibrate([60, 50, 60]); } catch {}
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    const t = audio.currentTime;
    [[660, 0], [880, 0.13]].forEach(([freq, at]) => {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(0.25, t + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.22);
      osc.connect(gain).connect(audio.destination);
      osc.start(t + at);
      osc.stop(t + at + 0.25);
    });
  } catch {}
}

let G = null; // persistent game DOM, so the board can animate between updates

function buildGame(on) {
  const cells = [];
  const board = h('div', { class: 'board', role: 'grid', 'aria-label': 'Game board' });
  for (let i = 0; i < CELLS; i++) {
    const cell = h('button', { class: 'cell', type: 'button', onclick: () => on.cell(i) });
    cells.push(cell);
    board.append(cell);
  }
  const strikes = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  strikes.setAttribute('class', 'strikes');
  strikes.setAttribute('viewBox', `0 0 ${N} ${N}`);
  strikes.setAttribute('aria-hidden', 'true');

  G = {
    cells, strikes, prev: null,
    flash: h('div', { class: 'screen-flash', 'aria-hidden': 'true' }),
    event: h('div', { class: 'event-card', role: 'status' }, h('strong'), h('span')),
    head: h('header', { class: 'top' }),
    rack: h('ul', { class: 'rack' }),
    banner: h('p', { class: 'banner', role: 'status', 'aria-live': 'polite' }),
    timer: h('div', { class: 'timer', hidden: true, 'aria-hidden': 'true' }, h('i'), h('span')),
    actions: h('div', { class: 'actions' }),
    settings: h('details', { class: 'settings' }),
    settingsBody: h('div', { class: 'settings-body' }),
    foot: h('p', { class: 'match-line' }),
  };
  G.settings.append(h('summary', {}, 'Room settings'), G.settingsBody);
  G.root = h('div', { class: 'game' },
    G.head,
    h('div', { class: 'side' }, G.rack, G.actions, G.settings, G.foot),
    h('div', { class: 'main' }, G.banner, G.timer, h('div', { class: 'board-frame' }, h('div', { class: 'board-inner' }, board, strikes, G.event))),
    G.flash,
  );
}

function pips(n, max, cls) {
  const row = h('span', { class: `pips ${cls}` });
  for (let k = 0; k < max; k++) row.append(h('i', { class: k < n ? 'full' : '' }));
  return row;
}

function rackCard(vm, s, on) {
  const seat = vm.seats[s];
  const st = vm.game.st;
  const onTurn = !st.over && st.turn === s;
  return h('li', { class: `card ${COLOR_KEYS[s]} ${onTurn ? 'on-turn' : ''} ${vm.winner === s ? 'winner' : ''}` },
    mark(s, 'mark big'),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-name' },
        h('strong', {}, seat ? (seat.type === 'human' ? seat.name : `${COLOR_NAMES[s]} bot`) : 'Open seat'),
        seat && seat.type === 'human' && !vm.local && h('span', { class: `dot ${vm.here(s) ? 'on' : ''}`, title: vm.here(s) ? 'Connected' : 'Away' }),
        vm.mySeats.includes(s) && !vm.local && h('span', { class: 'tag' }, 'You'),
      ),
      h('div', { class: 'card-meta' },
        h('span', { title: 'Walls left this round' }, 'Walls ', pips(st.walls[s], 2, 'walls')),
        h('span', { title: 'Remove left this round' }, 'Remove ', pips(st.zaps[s], 1, 'zaps')),
        h('span', { title: 'Rounds won' }, `Won ${vm.game.match.wins[s]}`),
      ),
      !seat && !vm.local && vm.mySeats.length === 0 && h('button', { class: 'btn small', type: 'button', onclick: () => on.claim(s) }, 'Take seat'),
    ),
    h('div', { class: 'score', 'aria-label': `${vm.scores[s]} points` }, vm.scores[s]),
  );
}

export function renderGame(vm, on) {
  if (!G) buildGame(on);
  if (app().firstChild !== G.root) {
    app().replaceChildren(G.root);
    app().dataset.view = 'game';
    G.prev = null;
  }
  const st = vm.game.st;
  const seat = vm.activeSeat;

  G.head.replaceChildren(
    title(),
    h('div', { class: 'top-right' },
      vm.local
        ? h('span', { class: 'chip' }, 'Hot seat')
        : h('button', { class: 'chip', type: 'button', onclick: on.share, title: 'Copy invite link' }, 'Room ', h('b', {}, vm.code)),
      !vm.local && vm.mySeats.length === 0 && h('span', { class: 'chip watching' }, 'Watching'),
      !vm.local && !vm.connected && h('span', { class: 'chip offline' }, 'Reconnecting…'),
    ),
  );

  G.rack.replaceChildren(...[0, 1, 2].map((s) => rackCard(vm, s, on)));

  G.banner.className = `banner ${vm.bannerTone || ''}`;
  G.banner.textContent = vm.banner;

  // Board
  const bonus = st.bonus || [], meteor = st.meteor;
  for (let i = 0; i < CELLS; i++) {
    const cell = G.cells[i];
    const v = st.grid[i];
    const frozen = isFrozen(st, i);
    const key = `${v}:${frozen ? lapsLeft(st, i) : 0}`;
    const r = Math.floor(i / N) + 1, c = (i % N) + 1;
    if (cell.dataset.key !== key) {
      cell.dataset.key = key;
      cell.replaceChildren();
      cell.classList.toggle('void', v === VOID);
      cell.disabled = v === VOID;
      if (v === VOID) cell.setAttribute('aria-hidden', 'true'); else cell.removeAttribute('aria-hidden');
      if (v !== EMPTY && v !== VOID) cell.append(mark(v));
      else if (frozen) cell.append(h('span', { class: 'ice' }, lapsLeft(st, i)));
      const was = G.prev ? G.prev[i] : v;
      cell.classList.toggle('drop', v !== EMPTY && v !== VOID && was !== v);
      cell.classList.toggle('melt', v === EMPTY && was !== EMPTY && was !== VOID);
      const what = v === EMPTY ? (frozen ? `frozen for ${lapsLeft(st, i)} more laps` : 'empty') : v === WALL ? 'wall' : `${COLOR_NAMES[v]} ${MARK_NAMES[v]}`;
      cell.setAttribute('aria-label', `Row ${r}, column ${c}, ${what}`);
    }
    cell.classList.toggle('frozen', frozen);
    cell.classList.toggle('bonus', bonus.includes(i));
    const doomed = !!meteor && Array.isArray(meteor.cells) && meteor.cells.includes(i);
    cell.classList.toggle('doomed', doomed);
    if (doomed) cell.dataset.count = Math.max(1, meteor.at - st.tick);
    else delete cell.dataset.count;
    const target = seat >= 0 && (vm.mode === 'zap' ? v !== EMPTY && v !== VOID : v === EMPTY && !frozen);
    cell.classList.toggle('target', target);
  }
  G.prev = st.grid.slice();
  G.root.dataset.mode = seat >= 0 ? vm.mode : 'idle';
  G.root.dataset.seat = seat >= 0 ? COLOR_KEYS[seat] : '';
  G.root.classList.toggle('my-turn', seat >= 0);

  // Strike-through lines, drawn centre to centre in the owner's colour.
  const ns = 'http://www.w3.org/2000/svg';
  G.strikes.replaceChildren(...vm.lines.map((l) => {
    const line = document.createElementNS(ns, 'line');
    const x1 = (l.a % N) + 0.5, y1 = Math.floor(l.a / N) + 0.5, x2 = (l.c % N) + 0.5, y2 = Math.floor(l.c / N) + 0.5;
    const len = Math.hypot(x2 - x1, y2 - y1), ex = ((x2 - x1) / len) * 0.3, ey = ((y2 - y1) / len) * 0.3;
    line.setAttribute('x1', x1 - ex); line.setAttribute('y1', y1 - ey);
    line.setAttribute('x2', x2 + ex); line.setAttribute('y2', y2 + ey);
    line.setAttribute('class', COLOR_KEYS[l.p]);
    return line;
  }));

  // Actions
  const kids = [];
  if (st.over) {
    if (vm.mySeats.length || vm.isHost) kids.push(h('button', { class: 'btn primary', type: 'button', onclick: on.newRound }, 'Next round'));
  } else if (seat >= 0) {
    const walling = st.wallsThisTurn > 0;
    const modeBtn = (m, label, n, disabled) => h('button', {
      class: `btn mode ${vm.mode === m ? 'active' : ''}`, type: 'button', 'aria-pressed': String(vm.mode === m), disabled, onclick: () => on.mode(m),
    }, label, n != null && h('span', { class: 'count' }, `×${n}`));
    kids.push(h('div', { class: 'modes', role: 'group', 'aria-label': 'What to do this turn' },
      modeBtn('piece', 'Piece', null, walling),
      modeBtn('wall', 'Wall', st.walls[seat], st.walls[seat] === 0),
      modeBtn('zap', 'Remove', st.zaps[seat], st.zaps[seat] === 0 || walling),
    ));
    if (walling) kids.push(h('button', { class: 'btn primary', type: 'button', onclick: on.endTurn }, 'End turn'));
  }
  if (vm.canUndo) kids.push(h('button', { class: 'btn', type: 'button', onclick: on.undo }, 'Take back'));
  G.actions.replaceChildren(...kids);

  // Host settings. Skip the rebuild while the host is using a control in it.
  G.settings.hidden = !vm.isHost;
  if (vm.isHost && !G.settingsBody.contains(document.activeElement)) {
    G.settingsBody.replaceChildren(
      h('ul', { class: 'seats compact' }, [0, 1, 2].map((s) => seatCard(vm, s, on))),
      shapeControl(vm, on),
      timerControl(vm, on),
      h('div', { class: 'settings-buttons' },
        !st.over && h('button', { class: 'btn small', type: 'button', onclick: on.newRound }, 'Abandon round'),
        h('button', { class: 'btn small danger', type: 'button', onclick: on.resetMatch }, 'Reset match'),
      ),
    );
  }

  const m = vm.game.match;
  G.foot.textContent = `Round ${m.round} · ${m.ties} tied`;
}
