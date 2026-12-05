import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout, CARD_HEIGHT, CANVAS_W } from '../js/layout.js';
import {
  MIN_TEAMS, MAX_TEAMS, createTournament, getPlan, startRound, setWinner, suggestNextRound,
  canStartNextRound, lastRound, setWithdrawn, eliminatedTeams, nextRoundEntrants, suggestPairs,
  byeHistory, addTeam, openEntrants, editLastRound,
} from '../js/bracket.js';

const names = (n) => Array.from({ length: n }, (_, i) => `T${i + 1}`);

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function checkLayout(plan, champion, where) {
  const layout = computeLayout(plan, champion);
  const mode = champion ? 'champion' : 'normal';
  const allCards = plan.rounds.flatMap((round) => round.cards.map((card) => card.key));
  const keys = layout.nodes.map((node) => node.key);
  assert.equal(new Set(keys).size, keys.length, `${where} duplicate nodes`);
  assert.deepEqual([...keys].sort(), [...allCards].sort(), `${where} every card placed once`);

  if (layout.density < 3) assert.equal(layout.cardHeight, CARD_HEIGHT[mode].card[layout.density], `${where} card height`);
  for (const node of layout.nodes) {
    const h = node.final ? layout.finalHeight : layout.cardHeight;
    assert.ok(node.x >= 0 && node.x + node.w <= CANVAS_W, `${where} ${node.key} x`);
    assert.ok(node.y - h / 2 >= layout.contentTop - 0.5, `${where} ${node.key} top`);
    assert.ok(node.y + h / 2 <= layout.contentTop + layout.contentHeight + 0.5, `${where} ${node.key} bottom`);
  }
  const byColumn = new Map();
  for (const node of layout.nodes) {
    if (!byColumn.has(node.column)) byColumn.set(node.column, []);
    byColumn.get(node.column).push(node);
  }
  for (const [column, list] of byColumn) {
    list.sort((a, b) => a.y - b.y);
    for (let k = 1; k < list.length; k++) {
      const h = layout.cardHeight;
      assert.ok(list[k].y - list[k - 1].y >= h - 0.01, `${where} column ${column} overlap (${list[k - 1].key} / ${list[k].key})`);
    }
  }
  // Each edge joins two placed cards in neighbouring columns.
  const byKey = new Map(layout.nodes.map((n) => [n.key, n]));
  for (const edge of layout.edges) {
    assert.ok(byKey.has(edge.child) && byKey.has(edge.parent), `${where} edge ends`);
  }
  return layout;
}

for (const champion of [false, true]) {
  test(`plain tournaments fit and never overlap (champion=${champion})`, () => {
    for (let n = MIN_TEAMS; n <= MAX_TEAMS; n++) {
      let s = createTournament(names(n));
      checkLayout(getPlan(s), champion, `n=${n} start`);
      const random = rng(n * 13);
      while (canStartNextRound(s)) {
        const { pairs, bye } = suggestNextRound(s);
        s = startRound(s, pairs, bye);
        checkLayout(getPlan(s), champion, `n=${n} r=${lastRound(s)} new`);
        pairs.forEach((_, i) => { s = setWinner(s, lastRound(s), i, random() < 0.5 ? 0 : 1); });
        checkLayout(getPlan(s), champion, `n=${n} r=${lastRound(s)} done`);
      }
    }
  });
}

test('messy tournaments (withdrawals, eliminated teams back, late teams, shuffled pairs) still fit', () => {
  for (let n = MIN_TEAMS; n <= MAX_TEAMS; n++) {
    const random = rng(n * 7919);
    let s = createTournament(names(n));
    let guard = 0;
    while (canStartNextRound(s) && guard++ < 20) {
      let entrants = nextRoundEntrants(s);
      // Sometimes bring back an eliminated team or add a late team.
      const back = eliminatedTeams(s);
      if (back.length && random() < 0.4) entrants = [...entrants, back[Math.floor(random() * back.length)]];
      if (s.rounds.length && s.teams.length < MAX_TEAMS && random() < 0.15) {
        s = addTeam(s, `Geç ${s.teams.length + 1}`);
        entrants = [...entrants, s.teams.length - 1];
      }
      if (entrants.length < 2) break;
      const order = [...entrants].sort(() => random() - 0.5);
      const { pairs, bye } = suggestPairs(order, byeHistory(s));
      s = startRound(s, pairs, bye);
      const r = lastRound(s);
      // Sometimes a team withdraws mid-round and the open part is re-paired.
      if (random() < 0.3) {
        const victim = s.rounds[r].matches[0][0];
        s = setWithdrawn(s, victim, true);
        const open = openEntrants(s);
        if (open.length >= 2) {
          const re = suggestPairs(open);
          s = editLastRound(s, re.pairs, re.bye);
        } else {
          s = setWithdrawn(s, victim, false);
        }
      }
      for (const champion of [false, true]) checkLayout(getPlan(s), champion, `n=${n} r=${r} new`);
      s.rounds[r].matches.forEach((match, i) => {
        if (s.winners[`${r}-${i}`] !== undefined) return;
        const side = s.withdrawn.includes(match[0]) ? 1 : s.withdrawn.includes(match[1]) ? 0 : random() < 0.5 ? 0 : 1;
        s = setWinner(s, r, i, side);
      });
      for (const champion of [false, true]) checkLayout(getPlan(s), champion, `n=${n} r=${r} done`);
    }
  }
});

test('2 teams: just the final, centred', () => {
  const layout = computeLayout(getPlan(createTournament(names(2))), false);
  assert.equal(layout.nodes.length, 1);
  const final = layout.nodes[0];
  assert.ok(Math.abs(final.x + final.w / 2 - CANVAS_W / 2) < 1);
});

test('11 teams: the first-round bye card feeds the first match of the next round', () => {
  let s = createTournament(names(11));
  const { pairs, bye } = suggestNextRound(s);
  s = startRound(s, pairs, bye);
  const layout = computeLayout(getPlan(s), false);
  assert.ok(layout.edges.some((e) => e.child === 'b:0' && e.parent === 's:1:0'));
});
