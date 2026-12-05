import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_TEAMS, MAX_TEAMS, bracketSize, getRounds, getSlots, matchId, matchNumber,
  createTournament, normalize, getMatchTeams, isBye, getWinner, getWinnerSide,
  setWinner, clearResult, countDependents, getChampion, hasResults, shuffle,
  updateTeams, resetResults,
} from '../js/bracket.js';

const teamNames = (n) => Array.from({ length: n }, (_, i) => `T${i + 1}`);

/** Plays every playable match; the team on side 0 always wins. */
function playAll(state) {
  getRounds(state).forEach((round, r) => {
    for (let i = 0; i < round.matches; i++) {
      if (!isBye(state, r, i)) state = setWinner(state, r, i, 0);
    }
  });
  return state;
}

test('limits and bracket sizes', () => {
  assert.equal(MIN_TEAMS, 2);
  assert.equal(MAX_TEAMS, 64);
  assert.deepEqual([2, 3, 4, 5, 8, 9, 16, 17, 20, 32, 33, 64].map(bracketSize), [2, 4, 4, 8, 8, 16, 16, 32, 32, 32, 64, 64]);
});

test('16 teams keep the original rounds and pairings', () => {
  const s = createTournament(teamNames(16));
  assert.deepEqual(getRounds(s).map((r) => r.name), ['Başlangıç', 'Çeyrek Final', 'Yarı Final', 'Final']);
  assert.deepEqual(getRounds(s).map((r) => r.matches), [8, 4, 2, 1]);
  assert.deepEqual(getMatchTeams(s, 0, 0), [0, 1]);
  assert.deepEqual(getMatchTeams(s, 0, 7), [14, 15]);
  assert.equal(isBye(s, 0, 3), false);
});

test('round names follow the team count', () => {
  const names = (n) => getRounds(createTournament(teamNames(n))).map((r) => r.name);
  assert.deepEqual(names(2), ['Final']);
  assert.deepEqual(names(4), ['Yarı Final', 'Final']);
  assert.deepEqual(names(8), ['Çeyrek Final', 'Yarı Final', 'Final']);
  assert.deepEqual(names(20), ['Başlangıç', 'Son 16', 'Çeyrek Final', 'Yarı Final', 'Final']);
  assert.deepEqual(names(64), ['Başlangıç', 'Son 32', 'Son 16', 'Çeyrek Final', 'Yarı Final', 'Final']);
});

test('byes: every team is placed once, no match has two byes, byes spread over both halves', () => {
  for (let n = MIN_TEAMS; n <= MAX_TEAMS; n++) {
    const slots = getSlots(n);
    const size = bracketSize(n);
    assert.equal(slots.length, size);
    assert.deepEqual(slots.filter((t) => t !== null).sort((a, b) => a - b), [...Array(n).keys()]);
    for (let m = 0; m < size / 2; m++) assert.ok(slots[2 * m] !== null || slots[2 * m + 1] !== null, `n=${n} m=${m}`);
    const byes = size - n;
    const leftByes = slots.slice(0, size / 2).filter((t) => t === null).length;
    assert.ok(Math.abs(leftByes - (byes - leftByes)) <= 1, `n=${n} unbalanced byes`);
  }
});

test('20 teams: 32 bracket, 12 bye matches that advance automatically', () => {
  const s = createTournament(teamNames(20));
  const first = getRounds(s)[0].matches;
  let byeCount = 0;
  for (let i = 0; i < first; i++) {
    if (isBye(s, 0, i)) {
      byeCount++;
      const [a, b] = getMatchTeams(s, 0, i);
      assert.equal(b, null);
      assert.equal(getWinner(s, 0, i), a);
      assert.equal(getWinnerSide(s, 0, i), 0);
    }
  }
  assert.equal(byeCount, 12);
  assert.throws(() => setWinner(s, 0, 0, 0), /BAY/);
  // Two bye matches feed the same second-round match → it is ready to play
  const [a, b] = getMatchTeams(s, 1, 0);
  assert.ok(a !== null && b !== null);
});

test('a full tournament can be played for every team count', () => {
  for (const n of [2, 3, 5, 9, 16, 20, 33, 64]) {
    const s = playAll(createTournament(teamNames(n)));
    assert.equal(getChampion(s), 0, `n=${n}`);
  }
});

test('match numbers run across rounds', () => {
  const s = createTournament(teamNames(16));
  assert.equal(matchNumber(s, 0, 0), 1);
  assert.equal(matchNumber(s, 1, 0), 9);
  assert.equal(matchNumber(s, 2, 1), 14);
  assert.equal(matchNumber(s, 3, 0), 15);
  assert.equal(matchId(2, 1), '2-1');
});

test('createTournament fills empty names and clamps the count', () => {
  const s = createTournament(['A', '  ', '', 'D']);
  assert.deepEqual(s.teams, ['A', 'Takım 2', 'Takım 3', 'D']);
  assert.equal(s.title, 'Turnuva Tablosu');
  assert.equal(createTournament(['Tek']).teams.length, 2);
  assert.equal(createTournament(teamNames(80)).teams.length, 64);
  assert.equal(createTournament(teamNames(4), '  Kış Kupası ').title, 'Kış Kupası');
});

test('winner advances; setWinner does not mutate', () => {
  const s = createTournament(teamNames(16));
  let t = setWinner(s, 0, 0, 1);
  t = setWinner(t, 0, 1, 0);
  assert.deepEqual(s.winners, {});
  assert.deepEqual(getMatchTeams(t, 1, 0), [1, 2]);
  assert.throws(() => setWinner(createTournament(teamNames(16)), 1, 0, 0), /rakibi/i);
});

test('changing a winner clears dependent results only', () => {
  let s = playAll(createTournament(teamNames(16)));
  assert.equal(countDependents(s, 0, 0), 3);
  s = setWinner(s, 0, 0, 1);
  assert.equal(getWinner(s, 1, 0), null);
  assert.equal(getChampion(s), null);
  assert.equal(getWinner(s, 1, 2), 8);
});

test('clearResult and resetResults', () => {
  let s = playAll(createTournament(teamNames(16)));
  s = clearResult(s, 3, 0);
  assert.equal(getChampion(s), null);
  assert.equal(hasResults(s), true);
  assert.deepEqual(resetResults(s).winners, {});
  assert.equal(hasResults(createTournament(teamNames(16))), false);
});

test('updateTeams keeps results on rename, clears them when the count changes', () => {
  const played = playAll(createTournament(teamNames(16)));
  const renamed = updateTeams(played, ['Kartallar', ...teamNames(16).slice(1)], 'X');
  assert.equal(renamed.teams[0], 'Kartallar');
  assert.equal(getChampion(renamed), 0);
  const grown = updateTeams(played, teamNames(18), 'X');
  assert.equal(grown.teams.length, 18);
  assert.deepEqual(grown.winners, {});
  const fresh = updateTeams(null, ['A', 'B', 'C'], '');
  assert.equal(fresh.teams.length, 3);
});

test('normalize copes with Firebase-shaped and legacy data', () => {
  assert.equal(normalize(null), null);
  assert.equal(normalize({ winners: {} }), null);
  const obj = normalize({ teams: { 0: 'A', 1: 'B', 2: 'C' }, updatedAt: 5 });
  assert.deepEqual(obj.teams, ['A', 'B', 'C']);
  assert.deepEqual(obj.winners, {});
  const legacy = normalize({ teams: teamNames(16), winners: { '0-0': 1, '0-1': 7, x: 0, '9-9': 1, '1-0': 0 } });
  assert.deepEqual(legacy.winners, { '0-0': 1 });
  // A stored result on a bye match is ignored
  const withBye = normalize({ teams: teamNames(20), winners: { '0-0': 1 } });
  assert.deepEqual(withBye.winners, {});
});

test('shuffle keeps every element and does not mutate', () => {
  const arr = [1, 2, 3, 4, 5];
  let seed = 1;
  const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  assert.deepEqual([...shuffle(arr, rng)].sort(), [1, 2, 3, 4, 5]);
  assert.deepEqual(arr, [1, 2, 3, 4, 5]);
});
