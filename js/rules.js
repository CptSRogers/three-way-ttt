// Pure game engine: no DOM, no network.

export const N = 9;
export const CELLS = N * N;
export const PLAYERS = 3;
export const EMPTY = -1;
export const WALL = 3;
export const VOID = 4; // outside the board's shape: never playable, breaks lines

// Board shapes are cut out of the 9x9 grid. Each test says whether (row, col) is on the board.
const mid = (N - 1) / 2;
export const SHAPES = {
  square: () => true,
  hexagon: (r, c) => Math.abs(c - mid) <= mid - Math.ceil(Math.abs(r - mid) / 2),
  diamond: (r, c) => Math.abs(r - mid) + Math.abs(c - mid) <= mid + 1,
  trapezoid: (r, c) => Math.abs(c - mid) <= mid - Math.ceil((N - 1 - r) / 3),
  triangle: (r, c) => Math.abs(c - mid) <= Math.floor(r / 2),
  cross: (r, c) => Math.abs(r - mid) <= 1 || Math.abs(c - mid) <= 1,
};
export const SHAPE_KEYS = Object.keys(SHAPES);
export function shapeMask(shape) {
  const on = SHAPES[shape] || SHAPES.square;
  return Array.from({ length: N * N }, (_, i) => !!on(Math.floor(i / N), i % N));
}
export const FREEZE = 6; // ticks: 2 laps of 3 turns
export const WALLS_PER_ROUND = 2;
export const ZAPS_PER_ROUND = 1;
export const TURN_SECONDS = 10; // default; a player who runs out of time is skipped
export const TURN_OPTIONS = [0, 5, 10, 15, 20, 30, 60]; // 0 = no timer
export const turnSeconds = (g) => (TURN_OPTIONS.includes(g.turnSeconds) ? g.turnSeconds : TURN_SECONDS);
export const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];

// Every window of 3 cells in a line, and the windows through each cell.
export const WINDOWS = [];
export const WINDOWS_AT = Array.from({ length: CELLS }, () => []);
for (let r = 0; r < N; r++) {
  for (let c = 0; c < N; c++) {
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const r2 = r + 2 * dr, c2 = c + 2 * dc;
      if (r2 < 0 || r2 >= N || c2 < 0 || c2 >= N) continue;
      const w = [r * N + c, (r + dr) * N + c + dc, r2 * N + c2];
      WINDOWS.push(w);
      for (const i of w) WINDOWS_AT[i].push(w);
    }
  }
}

// Pass a seed to get board events; without one the round has none.
export function newRound(starter = 0, seed, shape = 'square') {
  const mask = shapeMask(shape);
  const s = {
    grid: mask.map((on) => (on ? EMPTY : VOID)),
    frozen: Array(CELLS).fill(0), // frozenUntil tick per cell
    turn: starter,
    tick: 0,
    walls: Array(PLAYERS).fill(WALLS_PER_ROUND),
    zaps: Array(PLAYERS).fill(ZAPS_PER_ROUND),
    wallsThisTurn: 0,
    over: false,
    events: [], // scheduled board events: { at: tick, kind }
    meteor: null, // { cells, at } while a meteor is on its way
    bonus: [], // cells where a line scores extra
    last: null, // the most recent event, for the UI: { kind, tick, cells }
  };
  if (seed != null) {
    s.seed = seed;
    s.events = scheduleEvents(seed, mask.filter(Boolean).length);
  }
  return s;
}

export const isFrozen = (s, i) => s.grid[i] === EMPTY && s.frozen[i] > s.tick;
export const isOpen = (s, i) => s.grid[i] === EMPTY && s.frozen[i] <= s.tick;
export const lapsLeft = (s, i) => Math.ceil((s.frozen[i] - s.tick) / PLAYERS);

export function openCells(s) {
  const out = [];
  for (let i = 0; i < CELLS; i++) if (isOpen(s, i)) out.push(i);
  return out;
}

// Score is always recomputed from the whole board. A line of 3 or more of one
// player's pieces is worth its length: 3 in a row = 3, 4 = 4, and so on.
// A line through a bonus cell scores BONUS_POINTS extra.
export function countBoard(grid, bonus = []) {
  const scores = Array(PLAYERS).fill(0);
  const lines = [];
  const inside = (r, c) => r >= 0 && r < N && c >= 0 && c < N;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const v = grid[r * N + c];
      if (v < 0 || v >= PLAYERS) continue;
      for (const [dr, dc] of DIRS) {
        if (inside(r - dr, c - dc) && grid[(r - dr) * N + c - dc] === v) continue; // not the start of a line
        let len = 1, er = r, ec = c;
        let extra = bonus.includes(r * N + c) ? BONUS_POINTS : 0;
        while (inside(er + dr, ec + dc) && grid[(er + dr) * N + ec + dc] === v) {
          er += dr; ec += dc; len++;
          if (bonus.includes(er * N + ec)) extra += BONUS_POINTS;
        }
        if (len >= 3) {
          scores[v] += len + extra;
          lines.push({ p: v, a: r * N + c, c: er * N + ec, len });
        }
      }
    }
  }
  return { scores, lines };
}

export function outcome(s) {
  const { scores } = countBoard(s.grid, s.bonus);
  const top = Math.max(...scores);
  const leaders = scores.map((v, p) => (v === top ? p : -1)).filter((p) => p >= 0);
  return { scores, top, winner: leaders.length === 1 ? leaders[0] : -1 };
}

// Returns null when the action is legal, otherwise a message for the player.
export function validate(s, seat, a) {
  if (s.over) return 'The round is over.';
  if (seat !== s.turn) return 'It is not your turn.';
  const i = a.i;
  const cellOk = Number.isInteger(i) && i >= 0 && i < CELLS;
  switch (a.kind) {
    case 'piece':
      if (!cellOk) return 'Pick a cell.';
      if (s.wallsThisTurn > 0) return 'You placed a wall this turn. Place another wall or end your turn.';
      if (isFrozen(s, i)) return 'That cell is frozen.';
      if (!isOpen(s, i)) return 'That cell is taken.';
      return null;
    case 'wall':
      if (!cellOk) return 'Pick a cell.';
      if (s.walls[seat] <= 0) return 'You have no walls left this round.';
      if (isFrozen(s, i)) return 'That cell is frozen.';
      if (!isOpen(s, i)) return 'That cell is taken.';
      return null;
    case 'endTurn':
      if (s.wallsThisTurn === 0) return 'You can only end the turn after placing a wall.';
      return null;
    case 'skip': // out of time
      return null;
    case 'zap':
      if (!cellOk) return 'Pick a cell.';
      if (s.zaps[seat] <= 0) return 'You have already used your remove this round.';
      if (s.wallsThisTurn > 0) return 'You placed a wall this turn. Place another wall or end your turn.';
      if (s.grid[i] === EMPTY || s.grid[i] === VOID) return 'Pick a piece or wall to remove.';
      return null;
    default:
      return 'Unknown action.';
  }
}

// ---- Board events ---------------------------------------------------------------
// The board disrupts the game by itself a few times a round. Events fire between
// turns, so they never cost anyone a turn. Everything is derived from the round's
// seed, so every device computes the same events and a replay reproduces them.

export const EVENT_KINDS = ['meteor', 'frost', 'rubble', 'quake', 'swap', 'thaw', 'bonus', 'turncoat'];
export const EVENT_FIRST_TURN = 18;
export const EVENT_LAST_TURN = 50;
export const BONUS_POINTS = 2;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 2 to 4 events, each on its own turn between 18 and 50. Smaller boards have
// shorter rounds, so the window shrinks in proportion to the number of cells.
export function scheduleEvents(seed, cells = CELLS) {
  const r = rng(seed);
  const count = 2 + Math.floor(r() * 3);
  const first = Math.round((EVENT_FIRST_TURN * cells) / CELLS), last = Math.round((EVENT_LAST_TURN * cells) / CELLS);
  const span = last - first + 1;
  const ticks = new Set();
  while (ticks.size < count) ticks.add(first + Math.floor(r() * span));
  return [...ticks].sort((a, b) => a - b).map((at) => ({ at, kind: EVENT_KINDS[Math.floor(r() * EVENT_KINDS.length)] }));
}

const pick = (arr, r) => arr[Math.floor(r() * arr.length)];
const isPiece = (v) => v >= 0 && v < PLAYERS;
function cellsWhere(s, test) {
  const out = [];
  for (let i = 0; i < CELLS; i++) if (test(s.grid[i], i)) out.push(i);
  return out;
}

// Each event mutates `s` and returns the cells it touched, or null if it had no target.
const EVENTS = {
  // Marks a 2x2 area around a piece; everything standing there one lap later is destroyed.
  meteor(s, r) {
    if (s.meteor) return EVENTS.rubble(s, r);
    const pieces = cellsWhere(s, isPiece);
    const i = pieces.length ? pick(pieces, r) : Math.floor(r() * CELLS);
    const corner = (x) => Math.min(N - 2, Math.max(0, x - (r() < 0.5 ? 1 : 0)));
    const r0 = corner(Math.floor(i / N)), c0 = corner(i % N);
    const cells = [r0 * N + c0, r0 * N + c0 + 1, (r0 + 1) * N + c0, (r0 + 1) * N + c0 + 1].filter((j) => s.grid[j] !== VOID);
    s.meteor = { cells, at: s.tick + PLAYERS };
    return cells;
  },
  // Freezes the empty cells of a 2x2 patch for two laps.
  frost(s, r) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const r0 = Math.floor(r() * (N - 1)), c0 = Math.floor(r() * (N - 1));
      const cells = [r0 * N + c0, r0 * N + c0 + 1, (r0 + 1) * N + c0, (r0 + 1) * N + c0 + 1].filter((i) => s.grid[i] === EMPTY);
      if (cells.length < 2) continue;
      for (const i of cells) s.frozen[i] = s.tick + FREEZE;
      return cells;
    }
    return null;
  },
  // Drops a wall on an open cell.
  rubble(s, r) {
    const open = openCells(s);
    if (!open.length) return null;
    const i = pick(open, r);
    s.grid[i] = WALL;
    return [i];
  },
  // Slides one row or column a step, wrapping around the edge.
  quake(s, r) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const across = r() < 0.5, k = Math.floor(r() * N), dir = r() < 0.5 ? 1 : -1;
      // Only cells on the board move, so the shape stays put.
      const line = Array.from({ length: N }, (_, j) => (across ? k * N + j : j * N + k)).filter((i) => s.grid[i] !== VOID);
      if (line.length < 2 || !line.some((i) => s.grid[i] !== EMPTY)) continue;
      const g = line.map((i) => s.grid[i]), f = line.map((i) => s.frozen[i]);
      line.forEach((cell, j) => {
        const from = (j - dir + line.length) % line.length;
        s.grid[cell] = g[from];
        s.frozen[cell] = f[from];
      });
      return line;
    }
    return null;
  },
  // Two pieces of different players trade places.
  swap(s, r) {
    const pieces = cellsWhere(s, isPiece);
    if (pieces.length < 2) return null;
    const a = pick(pieces, r);
    const others = pieces.filter((i) => s.grid[i] !== s.grid[a]);
    if (!others.length) return null;
    const b = pick(others, r);
    [s.grid[a], s.grid[b]] = [s.grid[b], s.grid[a]];
    return [a, b];
  },
  // Melts all ice and crumbles one wall.
  thaw(s, r) {
    const cells = cellsWhere(s, (v, i) => v === EMPTY && s.frozen[i] > s.tick);
    for (const i of cells) s.frozen[i] = 0;
    const walls = cellsWhere(s, (v) => v === WALL);
    if (walls.length) {
      const w = pick(walls, r);
      s.grid[w] = EMPTY;
      cells.push(w);
    }
    return cells.length ? cells : null;
  },
  // Marks an empty cell; a line through it scores extra for the rest of the round.
  bonus(s, r) {
    const empty = cellsWhere(s, (v, i) => v === EMPTY && !s.bonus.includes(i));
    if (!empty.length) return null;
    const i = pick(empty, r);
    s.bonus = [...s.bonus, i];
    return [i];
  },
  // One piece changes to another player's colour.
  turncoat(s, r) {
    const pieces = cellsWhere(s, isPiece);
    if (!pieces.length) return null;
    const i = pick(pieces, r);
    s.grid[i] = (s.grid[i] + 1 + Math.floor(r() * (PLAYERS - 1))) % PLAYERS;
    return [i];
  },
};

function fire(s, kind) {
  const cells = EVENTS[kind](s, rng(((s.seed || 0) ^ Math.imul(s.tick + 1, 2654435761)) >>> 0));
  if (cells) s.last = { kind, tick: s.tick, cells };
}

function runEvents(s) {
  if (s.meteor && s.tick >= s.meteor.at) {
    const cells = s.meteor.cells;
    for (const i of cells) s.grid[i] = EMPTY;
    s.meteor = null;
    s.last = { kind: 'impact', tick: s.tick, cells };
  }
  for (const ev of s.events || []) if (ev.at === s.tick) fire(s, ev.kind);
}

// For tests and tools: the state after one event of `kind` fires right now.
export function withEvent(s, kind) {
  const n = { ...s, grid: s.grid.slice(), frozen: s.frozen.slice(), bonus: (s.bonus || []).slice() };
  fire(n, kind);
  return n;
}

function pass(s) {
  s.tick++;
  s.turn = (s.turn + 1) % PLAYERS;
  s.wallsThisTurn = 0;
  runEvents(s);
  if (openCells(s).length === 0) s.over = true;
}

// Applies a legal action and returns the new state. Does not mutate `s`.
export function apply(s, seat, a) {
  const err = validate(s, seat, a);
  if (err) throw new Error(err);
  const n = { ...s, grid: s.grid.slice(), frozen: s.frozen.slice(), walls: s.walls.slice(), zaps: s.zaps.slice() };
  switch (a.kind) {
    case 'piece':
      n.grid[a.i] = seat;
      pass(n);
      break;
    case 'wall':
      n.grid[a.i] = WALL;
      n.walls[seat]--;
      n.wallsThisTurn++;
      if (n.walls[seat] === 0 || openCells(n).length === 0) pass(n);
      break;
    case 'endTurn':
    case 'skip':
      pass(n);
      break;
    case 'zap':
      n.grid[a.i] = EMPTY;
      n.frozen[a.i] = n.tick + FREEZE;
      n.zaps[seat]--;
      pass(n);
      break;
  }
  return n;
}

export function replay(starter, log, seed, shape) {
  let s = newRound(starter, seed, shape);
  for (const a of log) s = apply(s, a.seat, a);
  return s;
}

// ---- Match and room-level game document -------------------------------------

export const newMatch = () => ({ wins: Array(PLAYERS).fill(0), ties: 0, starter: 0, round: 1 });

export const newGame = () => ({ seq: 0, phase: 'lobby', turnSeconds: TURN_SECONDS, shape: 'square', match: newMatch(), st: newRound(0), log: [] });

function record(match, st, sign) {
  const { winner } = outcome(st);
  if (winner < 0) match.ties += sign;
  else match.wins[winner] += sign;
}

const PLAY_KINDS = ['piece', 'wall', 'endTurn', 'zap', 'skip'];
// Being skipped is not something a player can take back.
const undoable = (e, seat) => e.seat === seat && e.kind !== 'skip';

export function validateGame(g, seat, a) {
  if (a.kind === 'start') return g.phase === 'lobby' ? null : 'The game has already started.';
  if (a.kind === 'setShape') {
    if (!SHAPE_KEYS.includes(a.shape)) return 'Pick one of the listed shapes.';
    return g.phase === 'lobby' || g.st.over ? null : 'The board shape can only be changed between rounds.';
  }
  if (a.kind === 'setTimer') {
    if (!TURN_OPTIONS.includes(a.seconds)) return 'Pick one of the listed times.';
    return g.phase === 'lobby' || g.st.over ? null : 'The turn timer can only be changed between rounds.';
  }
  if (g.phase !== 'playing') return 'The game has not started yet.';
  if (a.kind === 'newRound' || a.kind === 'resetMatch') return null;
  if (a.kind === 'undo') return g.log.some((e) => undoable(e, seat)) ? null : 'Nothing to take back.';
  if (PLAY_KINDS.includes(a.kind)) return validate(g.st, seat, a);
  return 'Unknown action.';
}

// Returns the next game document. Does not mutate `g`.
export function reduceGame(g, seat, a) {
  const err = validateGame(g, seat, a);
  if (err) throw new Error(err);
  const match = { ...g.match, wins: g.match.wins.slice() };
  switch (a.kind) {
    case 'setTimer':
      return { ...g, turnSeconds: a.seconds };
    case 'setShape':
      // In the lobby the empty board updates straight away as a preview.
      return g.phase === 'lobby' ? { ...g, shape: a.shape, st: newRound(match.starter, undefined, a.shape) } : { ...g, shape: a.shape };
    case 'start':
      return { ...g, phase: 'playing', match, st: newRound(match.starter, a.seed, g.shape), log: [] };
    case 'newRound':
      // Mid-round this abandons the round; the starter still rotates.
      match.starter = (match.starter + 1) % PLAYERS;
      match.round++;
      return { ...g, match, st: newRound(match.starter, a.seed, g.shape), log: [] };
    case 'resetMatch':
      return { ...g, match: newMatch(), st: newRound(0, a.seed, g.shape), log: [] };
    case 'undo': {
      // Pops back to, and including, this seat's most recent action.
      const log = g.log.slice();
      while (log.length && !undoable(log.pop(), seat));
      if (g.st.over) record(match, g.st, -1);
      return { ...g, match, st: replay(match.starter, log, g.st.seed, g.shape), log };
    }
    default: {
      const st = apply(g.st, seat, a);
      if (st.over) record(match, st, +1);
      const entry = { seat, kind: a.kind };
      if (a.kind !== 'endTurn' && a.kind !== 'skip') entry.i = a.i;
      return { ...g, match, st, log: [...g.log, entry] };
    }
  }
}
