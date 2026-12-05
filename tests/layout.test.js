import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout, CARD_HEIGHT, CANVAS_W } from '../js/layout.js';
import { getStructure, MIN_TEAMS, MAX_TEAMS } from '../js/bracket.js';

for (const champion of [false, true]) {
  test(`layout fits and never overlaps for every team count (champion=${champion})`, () => {
    for (let n = MIN_TEAMS; n <= MAX_TEAMS; n++) {
      const layout = computeLayout(n, champion);
      const { rounds } = getStructure(n);
      const where = `n=${n}`;

      // Every match appears exactly once, every bye exactly once.
      const keys = layout.nodes.map((node) => node.key);
      assert.equal(new Set(keys).size, keys.length, `${where} duplicate nodes`);
      const matchCount = rounds.reduce((sum, r) => sum + r.matches.length, 0);
      const byeCount = rounds.filter((r) => r.bye).length;
      assert.equal(layout.nodes.filter((x) => x.kind === 'match').length, matchCount, `${where} matches`);
      assert.equal(layout.nodes.filter((x) => x.kind === 'bye').length, byeCount, `${where} byes`);

      // Inside the canvas horizontally and inside the content area vertically.
      for (const node of layout.nodes) {
        const h = node.final ? CARD_HEIGHT[champion ? 'champion' : 'normal'].final[layout.density] : CARD_HEIGHT[champion ? 'champion' : 'normal'].card[layout.density];
        assert.ok(node.x >= 0 && node.x + node.w <= CANVAS_W, `${where} ${node.key} x`);
        assert.ok(node.y - h / 2 >= layout.contentTop - 0.5, `${where} ${node.key} top`);
        assert.ok(node.y + h / 2 <= layout.contentTop + layout.contentHeight + 0.5, `${where} ${node.key} bottom`);
      }

      // No two cards in the same column overlap.
      const byColumn = new Map();
      for (const node of layout.nodes) {
        if (!byColumn.has(node.column)) byColumn.set(node.column, []);
        byColumn.get(node.column).push(node);
      }
      const cardH = CARD_HEIGHT[champion ? 'champion' : 'normal'].card[layout.density];
      for (const [column, list] of byColumn) {
        list.sort((a, b) => a.y - b.y);
        for (let k = 1; k < list.length; k++) {
          assert.ok(list[k].y - list[k - 1].y >= cardH, `${where} column ${column} overlap`);
        }
      }

      // Every non-final node has exactly one edge to its parent.
      assert.equal(layout.edges.length, layout.nodes.length - 1, `${where} edges`);
    }
  });
}

test('11 teams: the first-round bye is drawn in the first column and feeds round 2 match 1', () => {
  const layout = computeLayout(11, false);
  const bye0 = layout.nodes.find((n) => n.key === 'bye:0');
  const m10 = layout.nodes.find((n) => n.key === 'match:1:0');
  assert.equal(bye0.round, 0);
  assert.ok(layout.edges.some((e) => e.child === 'bye:0' && e.parent === 'match:1:0'));
  assert.equal(bye0.side, m10.side);
});

test('2 teams: just the final, centred', () => {
  const layout = computeLayout(2, false);
  assert.equal(layout.nodes.length, 1);
  const final = layout.nodes[0];
  assert.ok(Math.abs(final.x + final.w / 2 - CANVAS_W / 2) < 1);
});
