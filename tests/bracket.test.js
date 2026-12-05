import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FORMAT, MIN_TEAMS, MAX_TEAMS, createTournament, normalize, startRound, editLastRound, undoLastRound,
  setWinner, clearResult, setWithdrawn, addTeam, renameTeam, removeTeam, resetResults, setTitle,
  suggestNextRound, suggestPairs, nextRoundEntrants, canStartNextRound, validateNewRound, validateEdit,
  getMatchTeams, getByeTeam, getWinner, getWinnerSide, isWalkover, roundComplete, matchNumber,
  getChampion, aliveTeams, eliminatedTeams, unplacedTeams, teamStatus, openEntrants, currentOpenPairs,
  getRoundName, getPlan, lastRound, isStarted,
} from '../js/bracket.js';
import * as legacy from '../js/legacy2.js';

const names = (n) => Array.from({ length: n }, (_, i) => `T${i + 1}`);

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** Starts the next round with the suggestion and plays it (pick → side). */
function playRound(s, pick = () => 0) {
  const { pairs, bye } = suggestNextRound(s);
  s = startRound(s, pairs, bye);
  const r = lastRound(s);
  pairs.forEach((_, i) => { s = setWinner(s, r, i, pick(r, i)); });
  return s;
}

function playAll(s, pick) {
  while (canStartNextRound(s)) s = playRound(s, pick);
  return s;
}

test('11 teams with the suggestion: 5 matches + BAY, then 3, then 1 + BAY, then the final', () => {
  let s = createTournament(names(11));
  assert.equal(isStarted(s), false);
  const first = suggestNextRound(s);
  assert.deepEqual(first, { pairs: [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]], bye: 10 });
  s = playAll(s);
  assert.deepEqual(s.rounds.map((r) => r.matches.length), [5, 3, 1, 1]);
  assert.deepEqual(s.rounds.map((r) => r.bye !== null), [true, false, true, false]);
  assert.deepEqual(s.rounds.map((_, r) => getRoundName(s, r)), ['Başlangıç', 'Çeyrek Final', 'Yarı Final', 'Final']);
  assert.notEqual(getChampion(s), null);
  assert.equal(canStartNextRound(s), false);
  // The round-0 bye team plays the first match of the next round.
  assert.equal(getMatchTeams(s, 1, 0)[0], 10);
});

test('every team count finishes with n-1 matches and nobody gets two byes when possible', () => {
  for (let n = MIN_TEAMS; n <= MAX_TEAMS; n++) {
    const random = rng(n * 31);
    const s = playAll(createTournament(names(n)), () => (random() < 0.5 ? 0 : 1));
    const matches = s.rounds.reduce((sum, r) => sum + r.matches.length, 0);
    assert.equal(matches, n - 1, `n=${n} matches`);
    const byes = s.rounds.map((r) => r.bye).filter((t) => t !== null);
    assert.equal(new Set(byes).size, byes.length, `n=${n} double bye`);
    assert.notEqual(getChampion(s), null, `n=${n} champion`);
  }
});

test('the admin can pair teams freely and choose who gets the bye', () => {
  let s = createTournament(names(5));
  assert.match(validateNewRound(s, [[0, 1], [2, 3]], null), /T5 eşleşmede yok/);
  assert.match(validateNewRound(s, [[0, 1], [2, 3]], 0), /iki kez/);
  assert.match(validateNewRound(s, [[0, 1]], 2), /eşleşmede yok/);
  s = startRound(s, [[4, 0], [3, 1]], 2);
  assert.equal(getByeTeam(s, 0), 2);
  assert.deepEqual(getMatchTeams(s, 0, 0), [4, 0]);
  assert.throws(() => startRound(s, [[2, 4]], null), /sonucunu/);
});

test('results can only be changed in the last round; undoing a round unlocks the previous one', () => {
  let s = playRound(createTournament(names(4)));
  s = startRound(s, ...Object.values(suggestNextRound(s)));
  assert.throws(() => setWinner(s, 0, 0, 1), /son turu geri al/);
  assert.throws(() => clearResult(s, 0, 0), /son turu geri al/);
  s = undoLastRound(s);
  assert.equal(s.rounds.length, 1);
  s = setWinner(s, 0, 0, 1);
  assert.equal(getWinner(s, 0, 0), 1);
  s = clearResult(s, 0, 0);
  assert.equal(getWinnerSide(s, 0, 0), null);
  assert.equal(roundComplete(s, 0), false);
  assert.equal(canStartNextRound(s), false);
});

test('an eliminated team can be brought back instead of giving a bye', () => {
  let s = playRound(createTournament(names(6))); // winners T1, T3, T5 → 3 teams
  assert.deepEqual(nextRoundEntrants(s), [0, 2, 4]);
  assert.deepEqual(eliminatedTeams(s), [1, 3, 5]);
  // Bring T2 back: 4 teams, no bye.
  assert.equal(validateNewRound(s, [[0, 2], [4, 1]], null), null);
  s = startRound(s, [[0, 2], [4, 1]], null);
  assert.equal(teamStatus(s, 1), 'playing');
  assert.equal(teamStatus(s, 3), 'eliminated');
  // A team that is not eliminated and not advancing cannot be added twice.
  assert.match(validateNewRound(s, [[0, 2], [4, 1]], null), /sonucunu/);
});

test('a withdrawn team is never paired automatically; the admin re-pairs or gives a walkover', () => {
  let s = createTournament(names(6));
  s = startRound(s, [[0, 1], [2, 3], [4, 5]], null);
  s = setWinner(s, 0, 0, 0);
  s = setWithdrawn(s, 3, true); // T4 cannot come
  // Nothing happens by itself.
  assert.equal(getWinnerSide(s, 0, 1), null);
  assert.throws(() => setWinner(s, 0, 1, 1), /çekildi/);
  assert.deepEqual(openEntrants(s), [2, 4, 5]);
  assert.deepEqual(currentOpenPairs(s), { pairs: [[2, 3], [4, 5]], bye: null });
  // A team that already lost in this round cannot come back in the same round.
  assert.match(validateEdit(s, [[2, 1], [4, 5]], null), /zaten oynadı/);
  // Option A: re-pair the open part: T3 plays T5, T6 gets the bye.
  assert.equal(validateEdit(s, [[2, 4]], 5), null);
  const a = editLastRound(s, [[2, 4]], 5);
  assert.deepEqual(a.rounds[0], { matches: [[0, 1], [2, 4]], bye: 5 });
  assert.equal(getWinner(a, 0, 0), 0); // played result kept in place
  // Option B: walkover for T3.
  const b = setWinner(s, 0, 1, 0, true);
  assert.equal(isWalkover(b, 0, 1), true);
  assert.equal(getWinner(b, 0, 1), 2);
  // Withdrawn teams are left out of the next round.
  let c = setWinner(b, 0, 2, 1);
  assert.deepEqual(nextRoundEntrants(setWithdrawn(c, 5, true)), [0, 2]);
});

test('editing keeps played matches in place and re-numbers nothing before them', () => {
  let s = startRound(createTournament(names(8)), [[0, 1], [2, 3], [4, 5], [6, 7]], null);
  s = setWinner(s, 0, 2, 1); // match 3 played
  s = setWithdrawn(s, 0, true);
  // Open teams: 1,2,3,6,7 (0 withdrawn) → 5 teams → pairs + bye
  assert.equal(validateEdit(s, [[1, 2], [3, 6]], 7), null);
  const e = editLastRound(s, [[1, 2], [3, 6]], 7);
  assert.deepEqual(e.rounds[0].matches, [[1, 2], [3, 6], [4, 5]]);
  assert.equal(getWinner(e, 0, 2), 5);
  assert.equal(getByeTeam(e, 0), 7);
  assert.match(validateEdit(s, [[4, 1], [2, 3]], 7), /zaten oynadı/);
  assert.match(validateEdit(s, [[1, 2], [3, 6]], null), /T8 eşleşmede yok/);
});

test('teams can be added, renamed and removed; played teams cannot be removed', () => {
  let s = createTournament(names(3), 'Kupa');
  s = addTeam(s, '  Yeni  ');
  assert.equal(s.teams[3], 'Yeni');
  s = renameTeam(s, 0, 'Kartallar');
  s = removeTeam(s, 1);
  assert.deepEqual(s.teams, ['Kartallar', 'T3', 'Yeni']);
  s = startRound(s, [[0, 1]], 2);
  assert.throws(() => removeTeam(s, 0), /silinemez/);
  s = addTeam(s, 'Geç gelen');
  assert.deepEqual(unplacedTeams(s), [3]);
  assert.equal(teamStatus(s, 3), 'new');
  s = removeTeam(s, 3);
  assert.equal(s.teams.length, 3);
  assert.equal(setTitle(s, '  ').title, 'Turnuva Tablosu');
});

test('a team added mid-tournament joins the next round', () => {
  let s = playRound(createTournament(names(4))); // winners T1, T3
  s = addTeam(s, 'T5');
  assert.deepEqual(nextRoundEntrants(s), [0, 2, 4]);
  const { pairs, bye } = suggestNextRound(s);
  s = startRound(s, pairs, bye);
  assert.equal(getByeTeam(s, 1), 4);
});

test('suggestPairs avoids giving a second bye', () => {
  assert.deepEqual(suggestPairs([1, 2, 3], new Set([3])), { pairs: [[1, 3]], bye: 2 });
  assert.deepEqual(suggestPairs([1, 2, 3], new Set([1, 2, 3])), { pairs: [[1, 2]], bye: 3 });
  assert.deepEqual(suggestPairs([1, 2]), { pairs: [[1, 2]], bye: null });
});

test('match numbers run across rounds; alive and status follow the last round', () => {
  let s = playAll(createTournament(names(11)));
  assert.equal(matchNumber(s, 0, 0), 1);
  assert.equal(matchNumber(s, 1, 0), 6);
  assert.equal(matchNumber(s, 3, 0), 10);
  const champ = getChampion(s);
  assert.equal(teamStatus(s, champ), 'champion');
  assert.deepEqual(aliveTeams(s), [champ]);
});

test('resetResults keeps teams and withdrawn teams', () => {
  let s = setWithdrawn(playAll(createTournament(names(5))), 1, true);
  const r = resetResults(s);
  assert.deepEqual(r.rounds, []);
  assert.deepEqual(r.winners, {});
  assert.deepEqual(r.withdrawn, [1]);
  assert.equal(r.teams.length, 5);
});

test('normalize: Firebase shapes, bad data and the champion survive a round trip', () => {
  const s = playAll(createTournament(names(7), 'Kupa'));
  const back = normalize(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(back.rounds, s.rounds);
  assert.deepEqual(back.winners, s.winners);
  assert.equal(getChampion(back), getChampion(s));
  // Firebase drops nulls and may return arrays as objects.
  const fb = { format: FORMAT, teams: { 0: 'A', 1: 'B', 2: 'C' }, rounds: { 0: { matches: { 0: { 0: 0, 1: 1 } }, bye: 2 } }, winners: { '0-0': 1 } };
  const n = normalize(fb);
  assert.deepEqual(n.rounds, [{ matches: [[0, 1]], bye: 2 }]);
  assert.equal(getWinner(n, 0, 0), 1);
  // A broken round and anything after it is dropped.
  const bad = normalize({ format: FORMAT, teams: names(4), rounds: [{ matches: [[0, 0], [2, 3]] }] });
  assert.deepEqual(bad.rounds, []);
  // A round cannot exist before the previous one is complete.
  const early = normalize({ format: FORMAT, teams: names(4), rounds: [{ matches: [[0, 1], [2, 3]] }, { matches: [[0, 2]] }], winners: { '0-0': 0 } });
  assert.equal(early.rounds.length, 1);
  assert.equal(normalize(null), null);
  assert.equal(normalize({ format: FORMAT, teams: [] }), null);
});

test('old fixed-bracket data is converted with its results', () => {
  let old = legacy.createTournament(names(11), 'Eski', [10, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  old = legacy.setWinner(old, 0, 0, 0);
  old = legacy.setWinner(old, 0, 1, 1);
  old = legacy.setWithdrawn(old, 4, true); // walkover in match 0-2? T5 vs T4 → slots 4,5 = teams 3,4
  const s = normalize(JSON.parse(JSON.stringify(old)));
  assert.equal(s.format, FORMAT);
  assert.equal(s.title, 'Eski');
  assert.deepEqual(getMatchTeams(s, 0, 0), [10, 0]);
  assert.equal(getWinner(s, 0, 0), 10);
  assert.equal(getWinner(s, 0, 1), 2);
  assert.equal(getWinner(s, 0, 2), 3);
  assert.equal(isWalkover(s, 0, 2), true);
  assert.deepEqual(s.withdrawn, [4]);
  assert.equal(s.rounds.length, 1); // round 0 not finished yet
  // Untouched old data (no draw, no results) is not started.
  assert.equal(normalize(legacy.createTournament(names(5))).rounds.length, 0);
});

test('plan: projected rounds follow the suggestion and end in one final card', () => {
  for (let n = MIN_TEAMS; n <= MAX_TEAMS; n++) {
    let s = createTournament(names(n));
    const check = (st, where) => {
      const plan = getPlan(st);
      assert.equal(plan.rounds.at(-1).cards.length, 1, `${where} one final card`);
      for (const round of plan.rounds) for (const card of round.cards) assert.ok(plan.parent.has(card.key), `${where} parent of ${card.key}`);
    };
    check(s, `n=${n} start`);
    const random = rng(n);
    while (canStartNextRound(s)) {
      s = playRound(s, () => (random() < 0.5 ? 0 : 1));
      check(s, `n=${n} r=${lastRound(s)}`);
    }
  }
});
