// Engine and AI test cases. Framework-free so they run under `node --test`
// (see rules.test.js) and in a browser (see browser.html).

import * as R from '../js/rules.js';
import { aiAction, gainAt } from '../js/ai.js';

const eq = (a, b, msg = '') => {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error(`${msg} expected ${y}, got ${x}`);
};
const ok = (v, msg = 'expected truthy') => { if (!v) throw new Error(msg); };
const at = (r, c) => r * R.N + c;

// Builds a state with pieces dropped straight onto the grid.
function board(pieces, extra = {}) {
  const s = R.newRound(0);
  for (const [r, c, v] of pieces) s.grid[at(r, c)] = v;
  return Object.assign(s, extra);
}

// Seeded RNG so the property tests are repeatable.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function playOut(seed, levels, shape = 'square') {
  const rnd = rng(seed);
  let g = R.reduceGame(R.newGame(), -1, { kind: 'setShape', shape });
  g = R.reduceGame(g, -1, { kind: 'start', seed: seed * 7919 });
  let guard = 0;
  while (!g.st.over) {
    if (++guard > 600) throw new Error('game did not finish');
    const seat = g.st.turn;
    g = R.reduceGame(g, seat, aiAction(g.st, seat, levels[seat], rnd));
  }
  return g;
}

export const cases = [
  ['there are 224 windows of three', () => eq(R.WINDOWS.length, 224)],

  ['a line scores its length: 3, 4, 5, with no cap', () => {
    eq(R.countBoard(board([[0, 0, 0], [0, 1, 0], [0, 2, 0]]).grid).scores, [3, 0, 0]);
    eq(R.countBoard(board([[0, 0, 1], [0, 1, 1], [0, 2, 1], [0, 3, 1]]).grid).scores, [0, 4, 0]);
    eq(R.countBoard(board([[4, 2, 2], [4, 3, 2], [4, 4, 2], [4, 5, 2], [4, 6, 2]]).grid).scores, [0, 0, 5]);
    eq(R.countBoard(board([0, 1, 2, 3, 4, 5, 6, 7, 8].map((c) => [8, c, 0])).grid).scores, [9, 0, 0]);
    // Two in a row is nothing; crossing lines both count.
    eq(R.countBoard(board([[0, 0, 0], [0, 1, 0]]).grid).scores, [0, 0, 0]);
    eq(R.countBoard(board([[4, 3, 0], [4, 4, 0], [4, 5, 0], [3, 4, 0], [5, 4, 0]]).grid).scores, [6, 0, 0]);
  }],

  ['verticals, both diagonals and board edges score', () => {
    eq(R.countBoard(board([[6, 8, 0], [7, 8, 0], [8, 8, 0]]).grid).scores, [3, 0, 0]);
    eq(R.countBoard(board([[0, 0, 1], [1, 1, 1], [2, 2, 1]]).grid).scores, [0, 3, 0]);
    eq(R.countBoard(board([[0, 8, 2], [1, 7, 2], [2, 6, 2]]).grid).scores, [0, 0, 3]);
    // No wrap-around across the edge.
    eq(R.countBoard(board([[0, 7, 0], [0, 8, 0], [1, 0, 0]]).grid).scores, [0, 0, 0]);
  }],

  ['walls and mixed lines do not score, and lines are reported', () => {
    const s = board([[0, 0, 3], [0, 1, 3], [0, 2, 3], [1, 0, 0], [1, 1, 1], [1, 2, 0], [2, 0, 2], [2, 1, 2], [2, 2, 2]]);
    const { scores, lines } = R.countBoard(s.grid);
    eq(scores, [0, 0, 3]);
    eq(lines, [{ p: 2, a: at(2, 0), c: at(2, 2), len: 3 }]);
  }],

  ['placing a piece passes the turn and ticks', () => {
    const s = R.apply(R.newRound(1), 1, { kind: 'piece', i: 40 });
    eq([s.grid[40], s.turn, s.tick], [1, 2, 1]);
    ok(R.validate(s, 1, { kind: 'piece', i: 0 }), 'wrong seat must be refused');
    ok(R.validate(s, 2, { kind: 'piece', i: 40 }), 'taken cell must be refused');
  }],

  ['a single wall keeps the turn until End turn; no piece that turn', () => {
    let s = R.apply(R.newRound(0), 0, { kind: 'wall', i: 10 });
    eq([s.grid[10], s.turn, s.walls[0], s.wallsThisTurn], [R.WALL, 0, 1, 1]);
    ok(R.validate(s, 0, { kind: 'piece', i: 11 }), 'piece after wall must be refused');
    ok(R.validate(s, 0, { kind: 'zap', i: 10 }), 'remove after wall must be refused');
    s = R.apply(s, 0, { kind: 'endTurn' });
    eq([s.turn, s.tick, s.wallsThisTurn], [1, 1, 0]);
    ok(R.validate(s, 1, { kind: 'endTurn' }), 'end turn without a wall must be refused');
  }],

  ['the last wall passes the turn automatically', () => {
    let s = R.apply(R.newRound(0), 0, { kind: 'wall', i: 10 });
    s = R.apply(s, 0, { kind: 'wall', i: 11 });
    eq([s.turn, s.walls[0], s.wallsThisTurn], [1, 0, 0]);
    // One wall now, the other on a later turn: that one auto-passes too.
    let t = R.apply(R.newRound(0), 0, { kind: 'wall', i: 0 });
    t = R.apply(t, 0, { kind: 'endTurn' });
    t = R.apply(t, 1, { kind: 'piece', i: 1 });
    t = R.apply(t, 2, { kind: 'piece', i: 2 });
    t = R.apply(t, 0, { kind: 'wall', i: 3 });
    eq([t.turn, t.walls[0]], [1, 0]);
    ok(R.validate(R.apply(R.apply(t, 1, { kind: 'piece', i: 4 }), 2, { kind: 'piece', i: 5 }), 0, { kind: 'wall', i: 6 }), 'no walls left');
  }],

  ['remove takes any piece or wall, costs the turn and freezes the cell for two laps', () => {
    let s = R.apply(R.newRound(0), 0, { kind: 'piece', i: 40 });
    s = R.apply(s, 1, { kind: 'zap', i: 40 });
    eq([s.grid[40], s.zaps[1], s.turn], [R.EMPTY, 0, 2]);
    ok(R.isFrozen(s, 40) && !R.isOpen(s, 40));
    eq(R.lapsLeft(s, 40), 2);
    ok(R.validate(s, 2, { kind: 'piece', i: 40 }), 'frozen cell must be refused');
    ok(R.validate(s, 2, { kind: 'wall', i: 40 }), 'frozen cell must refuse walls');
    const laps = [];
    for (let k = 0; k < 5; k++) { s = R.apply(s, s.turn, { kind: 'piece', i: k }); laps.push(R.isFrozen(s, 40) ? R.lapsLeft(s, 40) : 0); }
    eq(laps, [2, 1, 1, 1, 0]);
    eq(R.validate(s, s.turn, { kind: 'piece', i: 40 }), null);
    ok(R.validate(s, 1, { kind: 'zap', i: 0 }) , 'one remove per round');
  }],

  ['removing a piece breaks its line', () => {
    let s = board([[0, 0, 0], [0, 1, 0], [0, 2, 0]]);
    eq(R.countBoard(s.grid).scores[0], 3);
    s = R.apply(s, 0, { kind: 'zap', i: at(0, 1) });
    eq(R.countBoard(s.grid).scores[0], 0);
  }],

  ['the round ends when no open cell is left, even with frozen cells', () => {
    const s = R.newRound(0);
    for (let i = 0; i < R.CELLS; i++) s.grid[i] = R.WALL;
    s.grid[0] = R.EMPTY;
    s.grid[1] = R.EMPTY;
    s.frozen[1] = 99;
    const done = R.apply(s, 0, { kind: 'piece', i: 0 });
    ok(done.over, 'round should be over');
    ok(R.validate(done, 1, { kind: 'piece', i: 1 }), 'no moves after the round ends');
  }],

  ['a round win is recorded, ties count separately, and the starter rotates', () => {
    const almost = (pieces) => {
      const st = board(pieces);
      for (let i = 0; i < R.CELLS; i++) if (st.grid[i] === R.EMPTY && i !== 80) st.grid[i] = R.WALL;
      return { ...R.newGame(), phase: 'playing', st };
    };
    let g = R.reduceGame(almost([[0, 0, 1], [0, 1, 1], [0, 2, 1]]), 0, { kind: 'piece', i: 80 });
    ok(g.st.over);
    eq([g.match.wins, g.match.ties], [[0, 1, 0], 0]);
    g = R.reduceGame(g, -1, { kind: 'newRound' });
    eq([g.match.starter, g.match.round, g.st.turn, g.log.length], [1, 2, 1, 0]);

    let t = R.reduceGame(almost([]), 0, { kind: 'piece', i: 80 });
    eq([t.match.wins, t.match.ties], [[0, 0, 0], 1]);
    // Taking back the final move un-records the result.
    t = R.reduceGame(t, 0, { kind: 'undo' });
    eq([t.match.ties, t.st.over], [0, false]);
  }],

  ['abandoning a round still rotates the starter; reset zeroes the match', () => {
    let g = R.reduceGame(R.newGame(), -1, { kind: 'start' });
    g = R.reduceGame(g, 0, { kind: 'piece', i: 3 });
    g = R.reduceGame(g, -1, { kind: 'newRound' });
    eq([g.match.starter, g.st.turn, g.match.wins], [1, 1, [0, 0, 0]]);
    g = R.reduceGame(g, -1, { kind: 'resetMatch' });
    eq(g.match, R.newMatch());
  }],

  ['take-back pops to the author’s last action and replays the log', () => {
    let g = R.reduceGame(R.newGame(), -1, { kind: 'start' });
    g = R.reduceGame(g, 0, { kind: 'piece', i: 0 });
    g = R.reduceGame(g, 1, { kind: 'piece', i: 1 });
    g = R.reduceGame(g, 2, { kind: 'piece', i: 2 });
    const one = R.reduceGame(g, 2, { kind: 'undo' });
    eq([one.log.length, one.st.turn, one.st.grid[2]], [2, 2, R.EMPTY]);
    const deep = R.reduceGame(g, 0, { kind: 'undo' });
    eq([deep.log.length, deep.st.turn, deep.st.tick], [0, 0, 0]);
    // A wall can be taken back before End turn.
    let w = R.reduceGame(deep, 0, { kind: 'wall', i: 9 });
    w = R.reduceGame(w, 0, { kind: 'undo' });
    eq([w.st.walls[0], w.st.wallsThisTurn, w.st.grid[9]], [2, 0, R.EMPTY]);
    ok(R.validateGame(w, 0, { kind: 'undo' }), 'nothing left to take back');
  }],

  ['a timed-out player is skipped, and a skip cannot be taken back', () => {
    let g = R.reduceGame(R.newGame(), -1, { kind: 'start' });
    g = R.reduceGame(g, 0, { kind: 'skip' });
    eq([g.st.turn, g.st.tick, g.log], [1, 1, [{ seat: 0, kind: 'skip' }]]);
    ok(R.validateGame(g, 0, { kind: 'undo' }), 'a skip is not undoable');
    ok(R.validateGame(g, 2, { kind: 'skip' }), 'only the seat on turn can be skipped');
    // Timing out after a wall just ends the turn.
    g = R.reduceGame(g, 1, { kind: 'wall', i: 5 });
    g = R.reduceGame(g, 1, { kind: 'skip' });
    eq([g.st.turn, g.st.walls[1], g.st.grid[5]], [2, 1, R.WALL]);
    eq(R.replay(g.match.starter, g.log), g.st);
  }],

  ['a round gets 4 to 6 board events between turns 18 and 50; none without a seed', () => {
    eq(R.newRound(0).events, []);
    const kinds = new Set();
    for (let seed = 1; seed <= 400; seed++) {
      const ev = R.scheduleEvents(seed);
      ok(ev.length >= 4 && ev.length <= 6, `seed ${seed}: ${ev.length} events`);
      for (const cells of [57, 51, 45, 41]) { const n = R.scheduleEvents(seed, cells).length; ok(n >= 4 && n <= 6, `seed ${seed}, ${cells} cells: ${n} events`); }
      ok(ev.every((e) => e.at >= 18 && e.at <= 50), `seed ${seed}: turn out of range`);
      ok(new Set(ev.map((e) => e.at)).size === ev.length, `seed ${seed}: two events on one turn`);
      ev.forEach((e) => kinds.add(e.kind));
      eq(R.scheduleEvents(seed), ev);
    }
    eq(kinds.size, R.EVENT_KINDS.length, 'every event kind turns up:');
  }],

  ['an event fires between turns and nobody loses a turn', () => {
    let g = R.reduceGame(R.newGame(), -1, { kind: 'start', seed: 5 });
    const first = g.st.events[0];
    let i = 0;
    while (g.st.tick < first.at) { g = R.reduceGame(g, g.st.turn, { kind: 'piece', i: R.openCells(g.st)[0] }); i++; }
    eq([g.st.tick, g.st.turn], [first.at, first.at % 3]);
    ok(g.st.last && g.st.last.tick === first.at, 'the event should have fired');
  }],

  ['meteor marks a 2x2 area around a piece and wipes it out one lap later', () => {
    for (const [r, c] of [[4, 4], [0, 0], [8, 8], [0, 8]]) {
      let s = R.withEvent(board([[r, c, 1]], { seed: 3 + r }), 'meteor');
      const area = s.meteor.cells;
      eq([area.length, s.meteor.at], [4, 3]);
      ok(area.includes(at(r, c)), 'the area should cover the piece');
      eq([area[1] - area[0], area[2] - area[0], area[3] - area[0]], [1, 9, 10], 'a 2x2 block inside the board:');
      ok(area[0] % 9 < 8 && area[0] < 72, 'block must not wrap an edge');
      // A wall and a late piece inside the area go too.
      const [wallAt, lateAt] = area.filter((i) => i !== at(r, c));
      s.grid[wallAt] = R.WALL;
      const outside = R.openCells(s).filter((i) => !area.includes(i));
      s = R.apply(s, s.turn, { kind: 'piece', i: outside[0] });
      s = R.apply(s, s.turn, { kind: 'piece', i: lateAt });
      eq(s.grid[at(r, c)], 1, 'not yet:');
      s = R.apply(s, s.turn, { kind: 'piece', i: outside[1] });
      eq([area.map((i) => s.grid[i]), s.meteor, s.last.kind], [[-1, -1, -1, -1], null, 'impact']);
    }
  }],

  ['bonus cell adds 2 to a line through it', () => {
    const s = R.withEvent(board([[0, 0, 0], [0, 1, 0]], { seed: 9 }), 'bonus');
    eq(s.bonus.length, 1);
    const g = board([[0, 0, 0], [0, 1, 0], [0, 2, 0], [5, 5, 1], [5, 6, 1], [5, 7, 1]]);
    eq(R.countBoard(g.grid, [at(0, 2)]).scores, [5, 3, 0]);
    eq(R.countBoard(g.grid, [at(8, 8)]).scores, [3, 3, 0]);
  }],

  ['rubble, frost, thaw, swap, turncoat and quake do what they say', () => {
    const base = board([[4, 4, 0], [4, 5, 1], [2, 2, 3]], { seed: 11 });
    const count = (s, v) => s.grid.filter((x) => x === v).length;

    const rubble = R.withEvent(base, 'rubble');
    eq(count(rubble, R.WALL), 2);

    const frost = R.withEvent(base, 'frost');
    ok(frost.last.cells.length >= 2 && frost.last.cells.every((i) => R.isFrozen(frost, i)), 'frost should freeze its cells');

    const thaw = R.withEvent(frost, 'thaw');
    eq([count(thaw, R.WALL), thaw.grid.some((_, i) => R.isFrozen(thaw, i))], [0, false]);

    const swap = R.withEvent(base, 'swap');
    eq([swap.grid[at(4, 4)], swap.grid[at(4, 5)]], [1, 0]);

    const turn = R.withEvent(base, 'turncoat');
    eq(count(turn, 0) + count(turn, 1) + count(turn, 2), 2);
    ok(turn.grid[turn.last.cells[0]] !== base.grid[turn.last.cells[0]], 'the piece should change owner');

    const quake = R.withEvent(base, 'quake');
    eq([count(quake, 0), count(quake, 1), count(quake, R.WALL)], [1, 1, 1]);
    ok(quake.grid.join() !== base.grid.join(), 'the board should move');
    // Events never touch the original state.
    eq(base.grid, board([[4, 4, 0], [4, 5, 1], [2, 2, 3]]).grid);
  }],

  ['the turn timer can be changed in the lobby and between rounds only', () => {
    let g = R.newGame();
    eq(R.turnSeconds(g), 10);
    g = R.reduceGame(g, -1, { kind: 'setTimer', seconds: 30 });
    eq(R.turnSeconds(g), 30);
    ok(R.validateGame(g, -1, { kind: 'setTimer', seconds: 7 }), 'only listed times');
    g = R.reduceGame(g, -1, { kind: 'start' });
    ok(R.validateGame(g, -1, { kind: 'setTimer', seconds: 0 }), 'not mid-round');
    g = { ...g, st: { ...g.st, over: true } };
    g = R.reduceGame(g, -1, { kind: 'setTimer', seconds: 0 });
    eq(R.turnSeconds(g), 0);
    g = R.reduceGame(g, -1, { kind: 'newRound' });
    eq(R.turnSeconds(g), 0, 'kept for the next round:');
    eq(R.turnSeconds({}), 10, 'older rooms default to 10:');
  }],

  ['board shapes: sizes, symmetry, and cells off the board are never playable', () => {
    const sizes = Object.fromEntries(R.SHAPE_KEYS.map((k) => [k, R.shapeMask(k).filter(Boolean).length]));
    eq(sizes, { square: 81, hexagon: 57, diamond: 57, trapezoid: 51, triangle: 41, cross: 45 });
    for (const k of R.SHAPE_KEYS) {
      const m = R.shapeMask(k);
      for (let i = 0; i < R.CELLS; i++) eq(m[i], m[Math.floor(i / 9) * 9 + 8 - (i % 9)], `${k} mirror:`);
    }
    const s = R.newRound(0, undefined, 'cross');
    eq([s.grid[at(0, 0)], s.grid[at(0, 4)], R.openCells(s).length], [R.VOID, R.EMPTY, 45]);
    ok(R.validate(s, 0, { kind: 'piece', i: at(0, 0) }), 'no piece off the board');
    ok(R.validate(s, 0, { kind: 'wall', i: at(0, 0) }), 'no wall off the board');
    ok(R.validate(s, 0, { kind: 'zap', i: at(0, 0) }), 'nothing to remove off the board');
    // Lines stop at the edge of the shape.
    for (const c of [3, 4, 5]) s.grid[at(0, c)] = 0;
    eq(R.countBoard(s.grid).scores, [3, 0, 0]);
  }],

  ['the shape is set before a round, kept across rounds, and survives events', () => {
    let g = R.reduceGame(R.newGame(), -1, { kind: 'setShape', shape: 'hexagon' });
    eq(R.openCells(g.st).length, 57, 'lobby preview:');
    ok(R.validateGame(g, -1, { kind: 'setShape', shape: 'star' }), 'unknown shape');
    g = R.reduceGame(g, -1, { kind: 'start', seed: 4 });
    ok(R.validateGame(g, -1, { kind: 'setShape', shape: 'square' }), 'not mid-round');
    ok(g.st.events.every((e) => e.at >= 13 && e.at <= 35), 'event window scales with the board');
    g = R.reduceGame(g, -1, { kind: 'newRound', seed: 5 });
    eq(R.openCells(g.st).length, 57);
    const voids = (st) => st.grid.map((v, i) => (v === R.VOID ? i : -1)).filter((i) => i >= 0);
    let st = R.newRound(0, 7, 'triangle');
    st.grid[at(8, 0)] = 0; st.grid[at(8, 1)] = 1; st.grid[at(4, 4)] = 3;
    const before = voids(st);
    for (const kind of R.EVENT_KINDS) for (let k = 0; k < 6; k++) { st = { ...R.withEvent(st, kind), tick: st.tick + 1 }; eq(voids(st), before, `${kind}:`); }
    if (st.meteor) { st = R.apply({ ...st, tick: st.meteor.at - 1, turn: 0 }, 0, { kind: 'skip' }); eq(voids(st), before, 'impact:'); }
  }],

  ['computer games finish on every board shape', () => {
    for (const shape of R.SHAPE_KEYS) {
      const g = playOut(21, ['hard', 'easy', 'hard'], shape);
      eq(R.openCells(g.st).length, 0, `${shape}:`);
      eq(R.replay(g.match.starter, g.log, g.st.seed, g.shape), g.st, `${shape} replay:`);
    }
  }],

  ['gainAt is the points a piece would add', () => {
    const s = board([[4, 3, 0], [4, 5, 0], [3, 4, 0], [5, 4, 0]]);
    eq(gainAt(s.grid, at(4, 4), 0), 6);
    eq(gainAt(s.grid, at(4, 4), 1), 0);
    // Extending a line of 3 to 4 is worth 1 more; joining 3 and 1 into 5 is worth 2 more.
    eq(gainAt(board([[0, 0, 0], [0, 1, 0], [0, 2, 0]]).grid, at(0, 3), 0), 1);
    eq(gainAt(board([[0, 0, 0], [0, 1, 0], [0, 2, 0], [0, 4, 0]]).grid, at(0, 3), 0), 2);
  }],

  ['hard computer takes a point when one is on offer', () => {
    const s = board([[2, 2, 0], [2, 3, 0], [6, 6, 1]]);
    const a = aiAction(s, 0, 'hard', rng(1));
    eq(a.kind, 'piece');
    ok(a.i === at(2, 1) || a.i === at(2, 4), 'should complete the line');
  }],

  ['hard computer removes the piece that costs a rival the most', () => {
    const s = board([[4, 2, 1], [4, 3, 1], [4, 4, 1], [4, 5, 1], [4, 6, 1], [3, 4, 1], [5, 4, 1]]);
    const a = aiAction(s, 0, 'hard', rng(2));
    eq(a, { kind: 'zap', i: at(4, 4) });
  }],

  ['random computer games always finish with no open cells, and replay matches', () => {
    const mixes = [['hard', 'hard', 'hard'], ['easy', 'easy', 'easy'], ['hard', 'easy', 'hard']];
    for (let seed = 1; seed <= 12; seed++) {
      const g = playOut(seed, mixes[seed % 3]);
      eq(R.openCells(g.st).length, 0, `seed ${seed}:`);
      eq(R.replay(g.match.starter, g.log, g.st.seed, g.shape), g.st, `seed ${seed} replay:`);
      const { winner } = R.outcome(g.st);
      eq(g.match.wins.reduce((a, b) => a + b, 0) + g.match.ties, 1, `seed ${seed} result:`);
      if (winner >= 0) eq(g.match.wins[winner], 1);
    }
  }],
];
