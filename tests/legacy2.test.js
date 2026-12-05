import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_TEAMS, MAX_TEAMS, FORMAT, getStructure, getRounds, matchId, matchNumber,
  createTournament, normalize, getMatchTeams, getByeTeam, getWinner, getWinnerSide,
  setWinner, clearResult, countDependents, getChampion, hasResults, shuffle,
  updateTeams, resetResults, cleanDraw, cleanWithdrawn, setWithdrawn, countRestoreLoss,
  getResultKind, isWithdrawn,
} from '../js/legacy2.js';

const teamNames = (n) => Array.from({ length: n }, (_, i) => `T${i + 1}`);

/** Plays every match in order; `pick(r, i)` chooses the winning side (default: side 0). */
function playAll(state, pick = () => 0) {
  getRounds(state).forEach((round, r) => {
    for (let i = 0; i < round.matches; i++) state = setWinner(state, r, i, pick(r, i));
  });
  return state;
}

// Deterministic pseudo-random generator for repeatable "random" results.
function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

test('limits', () => {
  assert.equal(MIN_TEAMS, 2);
  assert.equal(MAX_TEAMS, 64);
  assert.equal(FORMAT, 2);
});

test('11 teams: one bye only in rounds with an odd number of teams', () => {
  const s = createTournament(teamNames(11));
  const rounds = getRounds(s);
  assert.deepEqual(rounds.map((r) => r.entrants), [11, 6, 3, 2]);
  assert.deepEqual(rounds.map((r) => r.matches), [5, 3, 1, 1]);
  assert.deepEqual(rounds.map((r) => r.hasBye), [true, false, true, false]);
  assert.deepEqual(rounds.map((r) => r.name), ['Başlangıç', 'Çeyrek Final', 'Yarı Final', 'Final']);
  // The last team in the list gets the first-round bye and plays the first match of the next round.
  assert.equal(getByeTeam(s, 0), 10);
  assert.deepEqual(getMatchTeams(s, 0, 4), [8, 9]);
  assert.deepEqual(getMatchTeams(s, 1, 0), [10, null]);
  const t = setWinner(s, 0, 0, 1);
  assert.deepEqual(getMatchTeams(t, 1, 0), [10, 1]);
});

test('for every team count: one bye at most per round, n-1 matches, nobody gets two byes', () => {
  for (let n = MIN_TEAMS; n <= MAX_TEAMS; n++) {
    const structure = getStructure(n);
    const rounds = structure.rounds;
    assert.equal(rounds.reduce((sum, r) => sum + r.matches.length, 0), n - 1, `n=${n} matches`);
    rounds.forEach((r) => assert.equal(r.bye !== null, r.entrants % 2 === 1, `n=${n} bye`));
    assert.equal(rounds.at(-1).entrants, 2, `n=${n} final`);

    // Play with pseudo-random winners and count byes per team.
    const random = rng(n * 7919);
    let s = createTournament(teamNames(n));
    const byes = new Map();
    getRounds(s).forEach((round, r) => {
      const byeTeam = getByeTeam(s, r);
      if (round.hasBye) {
        assert.notEqual(byeTeam, null, `n=${n} r=${r} bye team known`);
        byes.set(byeTeam, (byes.get(byeTeam) ?? 0) + 1);
      }
      for (let i = 0; i < round.matches; i++) s = setWinner(s, r, i, random() < 0.5 ? 0 : 1);
    });
    for (const [team, count] of byes) assert.equal(count, 1, `n=${n} team ${team} got ${count} byes`);
    assert.notEqual(getChampion(s), null, `n=${n} champion`);
  }
});

test('powers of two keep the original pairings and names', () => {
  const s = createTournament(teamNames(16));
  assert.deepEqual(getRounds(s).map((r) => r.name), ['Başlangıç', 'Çeyrek Final', 'Yarı Final', 'Final']);
  assert.deepEqual(getRounds(s).map((r) => r.matches), [8, 4, 2, 1]);
  assert.deepEqual(getMatchTeams(s, 0, 7), [14, 15]);
  const t = setWinner(setWinner(s, 0, 0, 1), 0, 1, 0);
  assert.deepEqual(getMatchTeams(t, 1, 0), [1, 2]);
  assert.equal(getByeTeam(s, 0), null);
});

test('round names follow the number of teams left', () => {
  const names = (n) => getRounds(createTournament(teamNames(n))).map((r) => r.name);
  assert.deepEqual(names(2), ['Final']);
  assert.deepEqual(names(3), ['Yarı Final', 'Final']);
  assert.deepEqual(names(5), ['Çeyrek Final', 'Yarı Final', 'Final']);
  assert.deepEqual(names(20), ['Başlangıç', 'Son 16', 'Çeyrek Final', 'Yarı Final', 'Final']);
  assert.deepEqual(names(64), ['Başlangıç', 'Son 32', 'Son 16', 'Çeyrek Final', 'Yarı Final', 'Final']);
});

test('match numbers run across rounds', () => {
  const s = createTournament(teamNames(11));
  assert.equal(matchNumber(s, 0, 0), 1);
  assert.equal(matchNumber(s, 1, 0), 6);
  assert.equal(matchNumber(s, 2, 0), 9);
  assert.equal(matchNumber(s, 3, 0), 10);
  assert.equal(matchId(2, 1), '2-1');
});

test('setWinner validates and does not mutate', () => {
  const s = createTournament(teamNames(11));
  assert.throws(() => setWinner(s, 1, 0, 0), /rakibi/i);
  assert.throws(() => setWinner(s, 0, 0, 2), /taraf/i);
  const t = setWinner(s, 0, 0, 0);
  assert.deepEqual(s.winners, {});
  assert.equal(getWinnerSide(t, 0, 0), 0);
  assert.equal(getWinner(t, 0, 0), 0);
});

test('a winner that skips a round through a bye still clears the right results', () => {
  // 11 teams: winner of round 1 match 2 gets the round-2 bye and goes straight to the final.
  let s = playAll(createTournament(teamNames(11)));
  assert.notEqual(getChampion(s), null);
  assert.equal(countDependents(s, 1, 2), 1); // only the final
  const before = getByeTeam(s, 2);
  s = setWinner(s, 1, 2, 1);
  assert.notEqual(getByeTeam(s, 2), before);
  assert.equal(getChampion(s), null);
  assert.equal(getWinner(s, 2, 0) !== null, true); // the other semi-final result stays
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

test('createTournament fills empty names and clamps the count', () => {
  const s = createTournament(['A', '  ', '', 'D']);
  assert.deepEqual(s.teams, ['A', 'Takım 2', 'Takım 3', 'D']);
  assert.equal(s.title, 'Turnuva Tablosu');
  assert.equal(s.format, FORMAT);
  assert.equal(createTournament(['Tek']).teams.length, 2);
  assert.equal(createTournament(teamNames(80)).teams.length, 64);
  assert.equal(createTournament(teamNames(4), '  Kış Kupası ').title, 'Kış Kupası');
});

test('updateTeams keeps results on rename, clears them when the count changes', () => {
  const played = playAll(createTournament(teamNames(11)));
  const renamed = updateTeams(played, ['Kartallar', ...teamNames(11).slice(1)], 'X');
  assert.equal(renamed.teams[0], 'Kartallar');
  assert.deepEqual(renamed.winners, played.winners);
  const grown = updateTeams(played, teamNames(12), 'X');
  assert.equal(grown.teams.length, 12);
  assert.deepEqual(grown.winners, {});
  assert.equal(updateTeams(null, ['A', 'B', 'C'], '').teams.length, 3);
});

test('normalize copes with Firebase-shaped and older data', () => {
  assert.equal(normalize(null), null);
  assert.equal(normalize({ winners: {} }), null);
  const obj = normalize({ teams: { 0: 'A', 1: 'B', 2: 'C' }, updatedAt: 5, format: FORMAT });
  assert.deepEqual(obj.teams, ['A', 'B', 'C']);
  assert.deepEqual(obj.winners, {});
  // Older 16-team data (no format field) keeps valid results; invalid ones are dropped.
  const legacy16 = normalize({ teams: teamNames(16), winners: { '0-0': 1, '0-1': 7, x: 0, '9-9': 1, '1-0': 0 } });
  assert.deepEqual(legacy16.winners, { '0-0': 1 });
  // Older data with a non-power-of-two team count used a different layout: results are dropped.
  const legacy20 = normalize({ teams: teamNames(20), winners: { '0-1': 0 } });
  assert.deepEqual(legacy20.winners, {});
  assert.equal(legacy20.format, FORMAT);
  // Current format keeps its results.
  const current = normalize({ teams: teamNames(11), winners: { '0-1': 0 }, format: FORMAT });
  assert.deepEqual(current.winners, { '0-1': 0 });
});

test('shuffle keeps every element and does not mutate', () => {
  const arr = [1, 2, 3, 4, 5];
  assert.deepEqual([...shuffle(arr, rng(1))].sort(), [1, 2, 3, 4, 5]);
  assert.deepEqual(arr, [1, 2, 3, 4, 5]);
});

test('draw places teams in the bracket without renumbering them', () => {
  // 5 teams, draw: slot 0 → team 3, slot 1 → team 0, slot 2 → team 4, slot 3 → team 1, slot 4 → team 2
  const s = createTournament(teamNames(5), 'Kura', [3, 0, 4, 1, 2]);
  assert.deepEqual(s.teams, teamNames(5)); // numbers stay as typed
  assert.deepEqual(getMatchTeams(s, 0, 0), [3, 0]);
  assert.deepEqual(getMatchTeams(s, 0, 1), [4, 1]);
  assert.equal(getByeTeam(s, 0), 2);
  const t = setWinner(s, 0, 0, 1);
  assert.equal(getWinner(t, 0, 0), 0);
  assert.deepEqual(getMatchTeams(t, 1, 0), [2, 0]); // bye team plays the first match of the next round
  assert.notEqual(getChampion(playAll(s)), null);
});

test('cleanDraw accepts permutations only', () => {
  assert.deepEqual(cleanDraw([2, 0, 1], 3), [2, 0, 1]);
  assert.deepEqual(cleanDraw({ 0: 2, 1: 0, 2: 1 }, 3), [2, 0, 1]); // Firebase may return objects
  assert.deepEqual(cleanDraw([0, 0, 1], 3), [0, 1, 2]);
  assert.deepEqual(cleanDraw([0, 1], 3), [0, 1, 2]);
  assert.deepEqual(cleanDraw([0, 1, 2, 3], 3), [0, 1, 2]);
  assert.deepEqual(cleanDraw(undefined, 3), [0, 1, 2]);
});

test('normalize keeps a valid draw and falls back to list order', () => {
  assert.deepEqual(normalize({ teams: teamNames(3), draw: [1, 2, 0], format: FORMAT }).draw, [1, 2, 0]);
  assert.deepEqual(normalize({ teams: teamNames(3), draw: [1, 1, 0], format: FORMAT }).draw, [0, 1, 2]);
  assert.deepEqual(normalize({ teams: teamNames(3) }).draw, [0, 1, 2]);
});

test('updateTeams keeps results only when the count and the draw stay the same', () => {
  const played = playAll(createTournament(teamNames(5), 'X', [4, 3, 2, 1, 0]));
  assert.deepEqual(updateTeams(played, ['Yeni', ...teamNames(5).slice(1)], 'X', [4, 3, 2, 1, 0]).winners, played.winners);
  assert.deepEqual(updateTeams(played, teamNames(5), 'X', [0, 1, 2, 3, 4]).winners, {});
});

test('a withdrawn team gives its opponent a walkover, like a bye', () => {
  // 11 teams: match 0-0 is T1 vs T2.
  let s = createTournament(teamNames(11));
  s = setWithdrawn(s, 1, true);
  assert.equal(getResultKind(s, 0, 0), 'walkover');
  assert.equal(getWinner(s, 0, 0), 0);
  assert.equal(hasResults(s), false); // walkovers are derived, not stored
  assert.deepEqual(getMatchTeams(s, 1, 0), [10, 0]); // T1 is through to the next round
});

test('withdrawing mid-tournament keeps played results; the next opponent wins when known', () => {
  let s = createTournament(teamNames(11));
  s = setWinner(s, 0, 0, 0); // T1 beats T2
  s = setWinner(s, 0, 1, 1); // T4 beats T3
  s = setWithdrawn(s, 0, true); // T1 cannot come any more
  assert.equal(getWinner(s, 0, 0), 0); // the played result stays
  assert.equal(getResultKind(s, 0, 0), 'played');
  assert.equal(getResultKind(s, 1, 0), 'walkover'); // T11 (round-0 bye) vs T1
  assert.equal(getWinner(s, 1, 0), 10);
  assert.equal(getMatchTeams(s, 2, 0)[0], 10);
});

test('a withdrawn team still waiting for its opponent is not decided yet', () => {
  let s = createTournament(teamNames(11));
  s = setWithdrawn(s, 10, true); // T11 holds the round-0 bye, plays winner of match 0-0 next
  assert.equal(getWinnerSide(s, 1, 0), null);
  s = setWinner(s, 0, 0, 1);
  assert.equal(getWinner(s, 1, 0), 1);
  assert.equal(getResultKind(s, 1, 0), 'walkover');
});

test('restoring a withdrawn team reopens its walkovers and clears results that depended on them', () => {
  let s = createTournament(teamNames(8));
  s = setWithdrawn(s, 1, true); // T2 out: T1 wins 0-0 by walkover
  s = setWinner(s, 0, 1, 0); // T3
  s = setWinner(s, 1, 0, 0); // T1 beats T3
  assert.equal(countRestoreLoss(s, 1), 1);
  const back = setWithdrawn(s, 1, false);
  assert.equal(getWinnerSide(back, 0, 0), null);
  assert.equal(getWinnerSide(back, 1, 0), null);
  assert.equal(getWinner(back, 0, 1), 2); // unrelated result stays
  assert.equal(isWithdrawn(back, 1), false);
});

test('with random withdrawals the champion is always a team that is still playing', () => {
  for (let n = MIN_TEAMS; n <= MAX_TEAMS; n++) {
    const random = rng(n * 104729);
    let s = createTournament(teamNames(n));
    // Withdraw some teams before the start and some mid-way (never all of them).
    const out = teamNames(n).map((_, t) => t).filter(() => random() < 0.25).slice(0, n - 1);
    out.slice(0, out.length >> 1).forEach((t) => { s = setWithdrawn(s, t, true); });
    getRounds(s).forEach((round, r) => {
      if (r === 1) out.slice(out.length >> 1).forEach((t) => { s = setWithdrawn(s, t, true); });
      for (let i = 0; i < round.matches; i++) {
        if (getWinnerSide(s, r, i) === null) s = setWinner(s, r, i, random() < 0.5 ? 0 : 1);
      }
    });
    const champ = getChampion(s);
    assert.notEqual(champ, null, `n=${n} champion`);
    assert.equal(isWithdrawn(s, champ) && out.slice(0, out.length >> 1).includes(champ), false, `n=${n} champion withdrew before playing`);
  }
});

test('normalize and updateTeams keep the withdrawn list', () => {
  assert.deepEqual(cleanWithdrawn([3, 1, 1, 9, -1, 'x'], 5), [1, 3]);
  assert.deepEqual(cleanWithdrawn({ 0: 2 }, 5), [2]);
  const raw = { teams: teamNames(5), withdrawn: [4, 2], format: FORMAT, winners: {} };
  assert.deepEqual(normalize(raw).withdrawn, [2, 4]);
  assert.deepEqual(normalize({ teams: teamNames(5) }).withdrawn, []);
  const s = setWithdrawn(createTournament(teamNames(5)), 4, true);
  assert.equal(getWinner(s, 1, 0), null);
  assert.deepEqual(updateTeams(s, teamNames(5), 'X', s.draw, s.withdrawn).withdrawn, [4]);
});

test('a champion who played the final stays champion even if marked withdrawn later', () => {
  let s = playAll(createTournament(teamNames(4)));
  const champ = getChampion(s);
  s = setWithdrawn(s, champ, true);
  assert.equal(getChampion(s), champ);
  // Both finalists withdrawn before the final: no champion.
  let t = playAll(createTournament(teamNames(4)), (r) => (r === 0 ? 0 : 0));
  t = clearResult(t, 1, 0);
  t = setWithdrawn(setWithdrawn(t, 0, true), 2, true);
  assert.equal(getChampion(t), null);
});
