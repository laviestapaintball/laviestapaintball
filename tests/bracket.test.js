import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROUNDS, TEAM_COUNT, matchId, createTournament, normalize, getMatchTeams,
  getWinner, setWinner, clearResult, countDependents, getChampion, hasResults, shuffle,
  updateTeams, resetResults,
} from '../js/bracket.js';

const names = Array.from({ length: 16 }, (_, i) => `T${i + 1}`);

/** Plays every match, the team on side 0 always wins. */
function playAll(state) {
  for (let r = 0; r < ROUNDS.length; r++) {
    for (let i = 0; i < ROUNDS[r].matches; i++) state = setWinner(state, r, i, 0);
  }
  return state;
}

test('rounds are Başlangıç → Çeyrek Final → Yarı Final → Final', () => {
  assert.deepEqual(ROUNDS.map((r) => r.name), ['Başlangıç', 'Çeyrek Final', 'Yarı Final', 'Final']);
  assert.deepEqual(ROUNDS.map((r) => r.matches), [8, 4, 2, 1]);
  assert.equal(TEAM_COUNT, 16);
  assert.equal(matchId(2, 1), '2-1');
});

test('createTournament fills empty names with "Takım N" and default title', () => {
  const s = createTournament(['A', '  ', '', 'D']);
  assert.equal(s.teams.length, 16);
  assert.equal(s.teams[0], 'A');
  assert.equal(s.teams[1], 'Takım 2');
  assert.equal(s.teams[2], 'Takım 3');
  assert.equal(s.teams[15], 'Takım 16');
  assert.equal(s.title, 'Turnuva Tablosu');
  assert.deepEqual(s.winners, {});
  assert.equal(createTournament(names, '  Kış Kupası ').title, 'Kış Kupası');
});

test('first round pairs teams 2i and 2i+1; later rounds wait for winners', () => {
  const s = createTournament(names);
  assert.deepEqual(getMatchTeams(s, 0, 0), [0, 1]);
  assert.deepEqual(getMatchTeams(s, 0, 7), [14, 15]);
  assert.deepEqual(getMatchTeams(s, 1, 0), [null, null]);
  assert.equal(getWinner(s, 0, 0), null);
});

test('winner advances to the next round on the right side', () => {
  let s = createTournament(names);
  s = setWinner(s, 0, 0, 1); // T2 wins
  s = setWinner(s, 0, 1, 0); // T3 wins
  assert.equal(getWinner(s, 0, 0), 1);
  assert.deepEqual(getMatchTeams(s, 1, 0), [1, 2]);
  s = setWinner(s, 1, 0, 1);
  assert.deepEqual(getMatchTeams(s, 2, 0), [2, null]);
});

test('setWinner does not mutate the input state', () => {
  const s = createTournament(names);
  const s2 = setWinner(s, 0, 0, 0);
  assert.deepEqual(s.winners, {});
  assert.notEqual(s, s2);
});

test('setWinner throws when an opponent is not known yet', () => {
  const s = setWinner(createTournament(names), 0, 0, 0);
  assert.throws(() => setWinner(s, 1, 0, 0), /rakibi/i);
});

test('changing a winner clears every result that depended on it', () => {
  let s = playAll(createTournament(names));
  assert.equal(getChampion(s), 0);
  assert.equal(countDependents(s, 0, 0), 3); // QF0, SF0, Final
  s = setWinner(s, 0, 0, 1); // T2 now beats T1
  assert.equal(getWinner(s, 0, 0), 1);
  assert.equal(getWinner(s, 1, 0), null);
  assert.equal(getWinner(s, 2, 0), null);
  assert.equal(getWinner(s, 3, 0), null);
  assert.equal(getChampion(s), null);
  // Unrelated branch is untouched
  assert.equal(getWinner(s, 1, 2), 8);
  assert.equal(getWinner(s, 2, 1), 8);
  assert.deepEqual(getMatchTeams(s, 1, 0), [1, 2]);
});

test('setting the same winner again keeps later results', () => {
  let s = playAll(createTournament(names));
  s = setWinner(s, 0, 0, 0);
  assert.equal(getChampion(s), 0);
});

test('clearResult removes the match result and its dependents', () => {
  let s = playAll(createTournament(names));
  s = clearResult(s, 1, 3);
  assert.equal(getWinner(s, 1, 3), null);
  assert.equal(getWinner(s, 2, 1), null);
  assert.equal(getWinner(s, 3, 0), null);
  assert.equal(getWinner(s, 0, 7), 14);
  assert.equal(countDependents(s, 0, 7), 0);
});

test('undoing the final removes the champion', () => {
  let s = playAll(createTournament(names));
  assert.equal(getChampion(s), 0);
  s = clearResult(s, 3, 0);
  assert.equal(getChampion(s), null);
  assert.equal(hasResults(s), true);
  assert.equal(hasResults(createTournament(names)), false);
});

test('champion is the final winner', () => {
  let s = createTournament(names);
  s = playAll(s);
  s = setWinner(s, 3, 0, 1);
  assert.equal(getChampion(s), 8); // T9: side-0 winner of the right half
});

test('normalize copes with Firebase-shaped data', () => {
  assert.equal(normalize(null), null);
  assert.equal(normalize(undefined), null);
  assert.equal(normalize({ winners: {} }), null); // no teams -> nothing to show
  const fromObject = normalize({ teams: { 0: 'A', 1: 'B' }, updatedAt: 5 });
  assert.equal(fromObject.teams.length, 16);
  assert.equal(fromObject.teams[1], 'B');
  assert.equal(fromObject.teams[2], 'Takım 3');
  assert.deepEqual(fromObject.winners, {});
  assert.equal(fromObject.title, 'Turnuva Tablosu');
  const bad = normalize({ teams: names, winners: { '0-0': 1, '0-1': 7, 'x': 0, '9-9': 1 } });
  assert.deepEqual(bad.winners, { '0-0': 1 });
});

test('normalize drops results whose opponents are no longer known', () => {
  const s = normalize({ teams: names, winners: { '1-0': 0 } });
  assert.deepEqual(s.winners, {});
});

test('shuffle keeps every element and does not mutate', () => {
  const arr = [1, 2, 3, 4, 5];
  let seed = 1;
  const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out = shuffle(arr, rng);
  assert.deepEqual([...out].sort(), [1, 2, 3, 4, 5]);
  assert.deepEqual(arr, [1, 2, 3, 4, 5]);
});

test('updateTeams renames teams and keeps results', () => {
  let s = playAll(createTournament(names));
  s = updateTeams(s, ['Kartallar', ''], ' Bahar Kupası ');
  assert.equal(s.teams[0], 'Kartallar');
  assert.equal(s.teams[1], 'Takım 2');
  assert.equal(s.title, 'Bahar Kupası');
  assert.equal(getChampion(s), 0);
  const fresh = updateTeams(null, ['A'], '');
  assert.equal(fresh.teams[0], 'A');
  assert.deepEqual(fresh.winners, {});
});

test('resetResults clears every result but keeps teams', () => {
  const s = resetResults(playAll(createTournament(names)));
  assert.deepEqual(s.winners, {});
  assert.equal(s.teams[5], 'T6');
});
