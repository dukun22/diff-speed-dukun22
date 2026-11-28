[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/dukun22/diff-speed-dukun22/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/dukun22/diff-speed-dukun22/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# Diff Speed — a faster drop-in for makefun-diff 1.0.0

An entry for the [make.fun bounty "Diff two texts faster, 27 November 2026"](https://make.fun/bounty/diff-speed-01-run-20261126): `solve.js` answers every case exactly as make.fun's own `makefun-diff 1.0.0` does — the same patch, byte for byte — but faster. `main.ts` is the program the harness runs: it reads every case from `/input/cases.json`, answers each with `run()` from `solve.js`, and writes `/output/answers.json`.

## How it is faster

The baseline builds a linked list of path objects on every diagonal step of its Myers search and compares lines as strings. This entry keeps the same rule (common prefix, then common suffix, then Myers's greedy search with the deletion-wins tie-break, then the hunked patch with 3 lines of context) but in a cheaper shape:

- every distinct line is interned once to a small integer id, so the whole search compares integers instead of strings;
- the Myers search keeps its V arrays in flat `Int32Array`s and records the trace, then backtracks to the edit script — no object is allocated in the hot loop;
- tokenizing scans for newlines with `indexOf` and slices lines out of the input instead of splitting and re-joining.

Nothing is cached between cases: `run()` builds everything fresh per call.

## Files

- `solve.js` — the drop-in: `run({ old, new })` returns the patch string.
- `main.ts` — the harness driver (Node 22).
- `LICENSE` — MIT.

## Correctness

Every answer is checked against `makefun-diff 1.0.0` on the kit's practice set and on generated edge cases (identical texts, empty texts, one-line texts, `\r` lines, trailing-newline vs no-newline, large repetitive texts, random texts) — byte-identical on all of them.

## Try it

```sh
MAKEFUN_INPUT_DIR=<cases dir> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

Built with Muse for the make.fun bounty — referral link: https://make.fun/r/0y8y43sq
