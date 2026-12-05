import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  poolRound, swapTeams, addTeamToPool, removeTeamFromPool, initialPool, benchTeams, addedTeams,
  withdrawnLeftOut, matchNumbers,
} from '../js/pairing.js';
import {
  createTournament, startRound, setWinner, setWithdrawn, suggestNextRound, validateNewRound,
  validateEdit, editLastRound, canStartNextRound, lastRound, addTeam, matchNumber, getWinnerSide,
  getMatchTeams,
} from '../js/bracket.js';

const names = (n) => Array.from({ length: n }, (_, i) => `T${i + 1}`);

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function firstRound(n) {
  let s = createTournament(names(n));
  const { pairs, bye } = suggestNextRound(s);
  return startRound(s, pairs, bye);
}

test('poolRound: pairs in order, the last team of an odd pool gets the bye', () => {
  assert.deepEqual(poolRound([4, 1, 7]), { pairs: [[4, 1]], bye: 7 });
  assert.deepEqual(poolRound([4, 1, 7, 2]), { pairs: [[4, 1], [7, 2]], bye: null });
  assert.deepEqual(poolRound([]), { pairs: [], bye: null });
});

test('swap / add / remove never lose or duplicate a team', () => {
  assert.deepEqual(swapTeams([0, 1, 2], 0, 2), [2, 1, 0]);
  assert.deepEqual(swapTeams([0, 1, 2], 0, 9), [0, 1, 2]);
  assert.deepEqual(addTeamToPool([0, 1, 2], 5), [0, 1, 2, 5]);
  assert.deepEqual(addTeamToPool([0, 1, 2], 1), [0, 1, 2]);
  assert.deepEqual(removeTeamFromPool([0, 1, 2], 1), [0, 2]);
});

test('the bye team can be swapped into a match: the other team takes the bye', () => {
  const s = createTournament(names(11));
  const pool = initialPool(s, 'new');
  const { bye } = poolRound(pool);
  assert.equal(bye, 10);
  const swapped = poolRound(swapTeams(pool, 10, 4));
  assert.equal(swapped.bye, 4);
  assert.ok(swapped.pairs.some((p) => p.includes(10)));
  assert.equal(validateNewRound(s, swapped.pairs, swapped.bye), null);
});

test('adding an eliminated team gives the bye team an opponent', () => {
  let s = firstRound(11);
  s.rounds[0].matches.forEach((_, i) => { s = setWinner(s, 0, i, 0); });
  let pool = initialPool(s, 'new'); // 6 teams: no bye
  assert.equal(poolRound(pool).bye, null);
  const bench = benchTeams(s, 'new', pool);
  assert.deepEqual(bench, [1, 3, 5, 7, 9]);
  pool = addTeamToPool(pool, 3);
  assert.equal(poolRound(pool).bye, 3);
  assert.deepEqual(addedTeams(s, 'new', pool), [3]);
  pool = addTeamToPool(pool, 7); // 8 teams: the two lucky losers play each other
  const { pairs, bye } = poolRound(pool);
  assert.equal(bye, null);
  assert.deepEqual(pairs.at(-1), [3, 7]);
  assert.equal(validateNewRound(s, pairs, bye), null);
  assert.deepEqual(benchTeams(s, 'new', pool), [1, 5, 9]);
});

test('edit: a team withdraws, its opponent plays the bye team in the same slot', () => {
  let s = firstRound(11); // [0,1] [2,3] [4,5] [6,7] [8,9], bye 10
  s = setWinner(s, 0, 0, 1);
  s = setWinner(s, 0, 2, 0);
  s = setWithdrawn(s, 2, true);
  const pool = initialPool(s, 'edit');
  assert.deepEqual(pool, [3, 10, 6, 7, 8, 9]);
  const { pairs, bye } = poolRound(pool);
  assert.equal(validateEdit(s, pairs, bye), null);
  assert.deepEqual(matchNumbers(s, 'edit', pairs.length), [2, 4, 5]);
  const next = editLastRound(s, pairs, bye);
  // Untouched matches keep their numbers.
  for (const [k, pair] of pairs.entries()) {
    const i = next.rounds[0].matches.findIndex((m) => m[0] === pair[0] && m[1] === pair[1]);
    assert.equal(matchNumber(next, 0, i), matchNumbers(s, 'edit', pairs.length)[k]);
  }
  assert.deepEqual(withdrawnLeftOut(s, 'edit'), [2]);
});

test('edit: with no bye, the team left alone goes to the bottom (bye)', () => {
  let s = firstRound(10);
  s = setWithdrawn(s, 3, true);
  const pool = initialPool(s, 'edit');
  assert.deepEqual(pool, [0, 1, 4, 5, 6, 7, 8, 9, 2]);
  const { pairs, bye } = poolRound(pool);
  assert.equal(bye, 2);
  assert.equal(validateEdit(s, pairs, bye), null);
});

test('edit bench: teams that already played this round cannot come back in it; late teams can join', () => {
  let s = firstRound(8);
  s = setWinner(s, 0, 0, 0); // T2 lost this round
  s = addTeam(s, 'Geç');
  const bench = benchTeams(s, 'edit', initialPool(s, 'edit'));
  assert.ok(!bench.includes(1));
  assert.ok(bench.includes(8));
});

test('the opening pool is always valid, in every round of random tournaments', () => {
  for (let n = 2; n <= 64; n++) {
    const random = rng(n * 101);
    let s = createTournament(names(n));
    let guard = 0;
    while (canStartNextRound(s) && guard++ < 20) {
      const pool = initialPool(s, 'new');
      if (pool.length < 2) break;
      const round = poolRound(pool);
      assert.equal(validateNewRound(s, round.pairs, round.bye), null, `n=${n} new`);
      assert.deepEqual(matchNumbers(s, 'new', round.pairs.length)[0], s.rounds.reduce((a, r) => a + r.matches.length, 0) + 1);
      s = startRound(s, round.pairs, round.bye);
      const r = lastRound(s);
      // Sometimes a team withdraws before playing: the edit screen must open valid.
      if (random() < 0.5) {
        const victim = s.rounds[r].matches[Math.floor(random() * s.rounds[r].matches.length)][Math.floor(random() * 2)];
        s = setWithdrawn(s, victim, true);
        const edit = poolRound(initialPool(s, 'edit'));
        if (edit.pairs.length) {
          assert.equal(validateEdit(s, edit.pairs, edit.bye), null, `n=${n} r=${r} edit`);
          s = editLastRound(s, edit.pairs, edit.bye);
        } else {
          s = setWithdrawn(s, victim, false);
        }
      }
      s.rounds[r].matches.forEach((_, i) => {
        if (getWinnerSide(s, r, i) !== null) return;
        const [a, b] = getMatchTeams(s, r, i);
        const side = s.withdrawn.includes(a) ? 1 : s.withdrawn.includes(b) ? 0 : random() < 0.5 ? 0 : 1;
        s = setWinner(s, r, i, side);
      });
    }
  }
});
