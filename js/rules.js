// Pure game engine: no DOM, no network.

export const N = 9;
export const CELLS = N * N;
export const PLAYERS = 3;
export const EMPTY = -1;
export const WALL = 3;
export const FREEZE = 6; // ticks: 2 laps of 3 turns
export const WALLS_PER_ROUND = 2;
export const ZAPS_PER_ROUND = 1;
export const TURN_SECONDS = 10; // a player who runs out of time is skipped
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

export function newRound(starter = 0) {
  return {
    grid: Array(CELLS).fill(EMPTY),
    frozen: Array(CELLS).fill(0), // frozenUntil tick per cell
    turn: starter,
    tick: 0,
    walls: Array(PLAYERS).fill(WALLS_PER_ROUND),
    zaps: Array(PLAYERS).fill(ZAPS_PER_ROUND),
    wallsThisTurn: 0,
    over: false,
  };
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
export function countBoard(grid) {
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
        while (inside(er + dr, ec + dc) && grid[(er + dr) * N + ec + dc] === v) { er += dr; ec += dc; len++; }
        if (len >= 3) {
          scores[v] += len;
          lines.push({ p: v, a: r * N + c, c: er * N + ec, len });
        }
      }
    }
  }
  return { scores, lines };
}

export function outcome(s) {
  const { scores } = countBoard(s.grid);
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
      if (s.grid[i] === EMPTY) return 'Pick a piece or wall to remove.';
      return null;
    default:
      return 'Unknown action.';
  }
}

function pass(s) {
  s.tick++;
  s.turn = (s.turn + 1) % PLAYERS;
  s.wallsThisTurn = 0;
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

export function replay(starter, log) {
  let s = newRound(starter);
  for (const a of log) s = apply(s, a.seat, a);
  return s;
}

// ---- Match and room-level game document -------------------------------------

export const newMatch = () => ({ wins: Array(PLAYERS).fill(0), ties: 0, starter: 0, round: 1 });

export const newGame = () => ({ seq: 0, phase: 'lobby', match: newMatch(), st: newRound(0), log: [] });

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
    case 'start':
      return { ...g, phase: 'playing', match, st: newRound(match.starter), log: [] };
    case 'newRound':
      // Mid-round this abandons the round; the starter still rotates.
      match.starter = (match.starter + 1) % PLAYERS;
      match.round++;
      return { ...g, match, st: newRound(match.starter), log: [] };
    case 'resetMatch':
      return { ...g, match: newMatch(), st: newRound(0), log: [] };
    case 'undo': {
      // Pops back to, and including, this seat's most recent action.
      const log = g.log.slice();
      while (log.length && !undoable(log.pop(), seat));
      if (g.st.over) record(match, g.st, -1);
      return { ...g, match, st: replay(match.starter, log), log };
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
