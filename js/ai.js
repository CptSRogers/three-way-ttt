// Computer player. Pure: given a state it returns one action for the seat on turn.

import { N, CELLS, EMPTY, PLAYERS, DIRS, WINDOWS_AT, openCells, countBoard } from './rules.js';

const rivalsOf = (p) => [0, 1, 2].filter((q) => q !== p);

// Points `p` would gain by placing a piece at `i`.
export function gainAt(grid, i, p) {
  const r = Math.floor(i / N), c = i % N;
  const pts = (n) => (n >= 3 ? n : 0);
  let g = 0;
  for (const [dr, dc] of DIRS) {
    const run = (sr, sc) => {
      let n = 0, rr = r + sr, cc = c + sc;
      while (rr >= 0 && rr < N && cc >= 0 && cc < N && grid[rr * N + cc] === p) { n++; rr += sr; cc += sc; }
      return n;
    };
    const a = run(-dr, -dc), b = run(dr, dc);
    g += pts(a + b + 1) - pts(a) - pts(b);
  }
  return g;
}

// Points the best-placed rival would gain at `i` if `p` leaves it alone.
export function lossAt(grid, i, p) {
  return Math.max(...rivalsOf(p).map((r) => gainAt(grid, i, r)));
}

// Windows through `i` that already hold one of `p`'s pieces and nothing else.
function potentialAt(grid, i, p) {
  let n = 0;
  for (const w of WINDOWS_AT[i]) {
    let mine = 0, ok = true;
    for (const c of w) {
      if (c === i) continue;
      if (grid[c] === p) mine++;
      else if (grid[c] !== EMPTY) ok = false;
    }
    if (ok && mine === 1) n++;
  }
  return n;
}

function leaderAmong(scores, seat) {
  let lead = -1;
  for (const r of rivalsOf(seat)) {
    if (scores[r] > 0 && scores[r] >= scores[seat] && (lead < 0 || scores[r] > scores[lead])) lead = r;
  }
  return lead;
}

function evaluate(grid, i, seat, leader) {
  let block = 0;
  for (const r of rivalsOf(seat)) block += gainAt(grid, i, r) * (r === leader ? 1.5 : 1);
  const dist = Math.max(Math.abs(Math.floor(i / N) - 4), Math.abs((i % N) - 4));
  return 10 * gainAt(grid, i, seat) + 4 * block + 3 * potentialAt(grid, i, seat) - 0.4 * dist;
}

// Open cells where a rival would score big, worst first.
function threats(st, seat, open) {
  return open
    .map((i) => ({ i, v: lossAt(st.grid, i, seat) }))
    .filter((t) => t.v >= 6)
    .sort((a, b) => b.v - a.v);
}

export function aiAction(st, seat, level, rnd = Math.random) {
  const open = openCells(st);
  if (open.length === 0) return { kind: 'endTurn' };

  // Mid wall turn: spend the second wall on another big threat, or stop.
  if (st.wallsThisTurn > 0) {
    const t = threats(st, seat, open);
    if (st.walls[seat] > 0 && t.length) return { kind: 'wall', i: t[0].i };
    return { kind: 'endTurn' };
  }

  const { scores } = countBoard(st.grid, st.bonus);
  const leader = leaderAmong(scores, seat);

  if (level === 'easy') {
    if (rnd() < 0.4) return { kind: 'piece', i: open[Math.floor(rnd() * open.length)] };
    let best = open[0], bestV = -Infinity;
    for (const i of open) {
      const v = evaluate(st.grid, i, seat, leader) + rnd() * 30;
      if (v > bestV) { bestV = v; best = i; }
    }
    return { kind: 'piece', i: best };
  }

  // Hard
  let best = open[0], bestV = -Infinity;
  for (const i of open) {
    const v = evaluate(st.grid, i, seat, leader) + rnd() * 0.5;
    if (v > bestV) { bestV = v; best = i; }
  }

  // Two big threats at once cannot be blocked with one piece: wall both.
  if (st.walls[seat] === 2) {
    const t = threats(st, seat, open);
    if (t.length >= 2) return { kind: 'wall', i: t[0].i };
  }

  // Remove a rival piece whose loss costs them 5 or more points, when that beats placing.
  if (st.zaps[seat] > 0) {
    let zi = -1, zv = 0;
    for (let i = 0; i < CELLS; i++) {
      const r = st.grid[i];
      if (r < 0 || r >= PLAYERS || r === seat) continue;
      const without = st.grid.slice();
      without[i] = EMPTY;
      const lost = scores[r] - countBoard(without, st.bonus).scores[r];
      if (lost < 5) continue;
      const v = 10 * lost * (r === leader ? 1.3 : 1);
      if (v > zv) { zv = v; zi = i; }
    }
    if (zi >= 0 && zv > bestV) return { kind: 'zap', i: zi };
  }

  return { kind: 'piece', i: best };
}
