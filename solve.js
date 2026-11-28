// Diff Speed: a faster drop-in for makefun-diff 1.0.0.
//
// The answer must match makefun-diff byte for byte on every input, so this
// module reimplements its rule exactly (common prefix, then common suffix,
// then Myers's greedy search with the deletion-wins tie-break, then the
// hunked patch with 3 lines of context), but with a much cheaper shape:
//   - every distinct line is interned once to a small integer id, so the
//     whole search compares integers instead of strings;
//   - the Myers search keeps its V arrays in flat Int32Arrays and records
//     the trace, then backtracks to the edit script, instead of building a
//     linked list of path objects on every diagonal step;
//   - tokenizing scans for newlines with indexOf and slices lines out of
//     the input (no split plus re-join, no per-line concatenation).
// No work is cached between cases: run() builds everything fresh per call.

/** Run kinds in the edit script: a kept, a deleted and an inserted line. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Split a text into its lines (each keeping its "\n"; the last line keeps
 *  none when the text does not end in one) and intern every distinct line
 *  to an integer id shared by both texts. `ids` and `lines` grow in step. */
function tokenize(text, intern, ids, lines) {
  let start = 0;
  const end = text.length;
  while (start < end) {
    const nl = text.indexOf('\n', start);
    const stop = nl === -1 ? end : nl + 1;
    const line = text.slice(start, stop);
    let id = intern.get(line);
    if (id === undefined) {
      id = intern.size;
      intern.set(line, id);
    }
    ids.push(id);
    lines.push(line);
    start = stop;
  }
}

/** The edit script of the middle slices a and b (Int32Arrays of line ids):
 *  runs of [kind, count] in order, from Myers's greedy search with the
 *  deletion-wins tie-break. The forward search records every V array; the
 *  backtrack replays the same choice rule to recover the exact script. */
function middleRuns(a, b) {
  const n = a.length;
  const m = b.length;
  const trace = [];
  // d = 0: the snake from the first lines of both slices.
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  const v0 = new Int32Array(1);
  v0[0] = x;
  trace.push(v0);
  if (x >= n && y >= m) return x > 0 ? [[KEEP, x]] : [];

  const maxD = n + m;
  let D = -1;
  let kFinal = 0;
  outer: for (let d = 1; d <= maxD; d++) {
    const v = new Int32Array(2 * d + 1);
    const vp = trace[d - 1];
    // Edge diagonals have only one predecessor: k = -d takes only the
    // insertion from k + 1, k = d only the deletion from k - 1. Every
    // interior k has both predecessors in range, so the inner loop reads
    // them without full bounds checks.
    for (let k = -d; k <= d; k += 2) {
      const iDel = k - 1 + (d - 1);
      const iIns = k + 1 + (d - 1);
      let canDel = false;
      let canIns = false;
      let xDel = 0;
      let xIns = 0;
      if (iDel >= 0) {
        const xv = vp[iDel];
        if (xv >= 0 && xv < n) {
          canDel = true;
          xDel = xv + 1;
        }
      }
      if (iIns < 2 * d - 1) {
        const xv = vp[iIns];
        if (xv >= 0 && xv - k <= m) {
          canIns = true;
          xIns = xv;
        }
      }
      if (!canDel && !canIns) {
        v[k + d] = -1;
        continue;
      }
      let nx = canDel && (!canIns || xDel >= xIns) ? xDel : xIns;
      let ny = nx - k;
      while (nx < n && ny < m && a[nx] === b[ny]) {
        nx++;
        ny++;
      }
      v[k + d] = nx;
      if (nx >= n && ny >= m) {
        D = d;
        kFinal = k;
        trace.push(v);
        break outer;
      }
    }
    trace.push(v);
  }
  if (D < 0) throw new Error('diff: the search ended without reaching both ends');

  // Backtrack from the end: at each d the same choice rule picks the
  // predecessor, and the snake length is the gap the edit left behind.
  const rev = [];
  let k = kFinal;
  x = n;
  for (let d = D; d >= 1; d--) {
    const vp = trace[d - 1];
    const vpLen = vp.length;
    const iDel = k - 1 + (d - 1);
    const iIns = k + 1 + (d - 1);
    let canDel = false;
    let canIns = false;
    let xDel = 0;
    let xIns = 0;
    if (iDel >= 0 && iDel < vpLen) {
      const xv = vp[iDel];
      if (xv >= 0 && xv < n) {
        canDel = true;
        xDel = xv + 1;
      }
    }
    if (iIns >= 0 && iIns < vpLen) {
      const xv = vp[iIns];
      if (xv >= 0 && xv - k <= m) {
        canIns = true;
        xIns = xv;
      }
    }
    let prevK;
    let kind;
    let xAfter;
    if (canDel && (!canIns || xDel >= xIns)) {
      prevK = k - 1;
      kind = DELETE;
      xAfter = xDel;
    } else {
      prevK = k + 1;
      kind = INSERT;
      xAfter = xIns;
    }
    const snake = x - xAfter;
    if (snake > 0) rev.push([KEEP, snake]);
    rev.push([kind, 1]);
    x = vp[prevK + (d - 1)];
    k = prevK;
  }
  if (x > 0) rev.push([KEEP, x]);
  // Reverse into forward order, merging runs of the same kind.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const entry = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === entry[0]) last[1] += entry[1];
    else runs.push([entry[0], entry[1]]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a
 *  line of its own when the line had no newline of its own. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** The patch of the full texts from the runs: a header line, then hunks of
 *  up to 3 kept lines around each change run, runs at most 6 kept lines
 *  apart sharing a hunk, deletions listed before insertions in each run. */
function formatPatch(a, b, runs, n, m) {
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const kind = runs[i][0];
    const count = runs[i][1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * 3) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }: its patch
 *  of the two texts, as one string. Nothing is kept between calls. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const aIds = [];
  const aLines = [];
  const bIds = [];
  const bLines = [];
  tokenize(input.old, intern, aIds, aLines);
  tokenize(input.new, intern, bIds, bLines);
  const a = Int32Array.from(aIds);
  const b = Int32Array.from(bIds);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  const mid = middleRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix));
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push([KEEP, suffix]);
  return formatPatch(aLines, bLines, runs, n, m);
}
