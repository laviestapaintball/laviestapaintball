// Canlı ekran yerleşimi: saf hesap, DOM yok (tests/layout.test.js ile test edilir).
//
// Tablo bir ağaçtır: kök final maçıdır; her maçın iki çocuğu, oyuncularının geldiği
// önceki tur maçları (veya önceki turdaki BAY kartı) olur. Finalin üst oyuncusunun ağacı
// sola, alt oyuncusununki sağa çizilir. Her tur bir sütundur. İlk tur kartları (yapraklar)
// eşit aralıkla dizilir; üst turdaki her kart çocuklarının tam ortasına yerleşir.

import { getStructure } from './bracket.js?v=6';

export const CANVAS_W = 1920;
const SIDE_PAD = 56;
const FINAL_EXTRA = 24;
const MAX_CARD_W = 300;
const SOLO_FINAL_W = 440;

// .lv-bracket yüksekliği ve sütun başlığı ölçüleri (css/style.css ile aynı olmalı).
export const GEOMETRY = {
  normal: { height: 960, padTop: 28, head: 64, padBottom: 36 },
  champion: { height: 660, padTop: 24, head: 52, padBottom: 24 },
};

// Yoğunluğa (0/1/2) göre kart yükseklikleri (css/style.css ile aynı olmalı).
export const CARD_HEIGHT = {
  normal: { card: [134, 94, 49], final: [154, 110, 111] },
  champion: { card: [104, 62, 33], final: [120, 74, 95] },
};

export const nodeKey = (kind, round, index) => (kind === 'bye' ? `bye:${round}` : `match:${round}:${index}`);

export function computeLayout(teamCount, champion = false) {
  const { rounds } = getStructure(teamCount);
  const last = rounds.length - 1;
  const geo = GEOMETRY[champion ? 'champion' : 'normal'];
  const contentTop = geo.padTop + geo.head;
  const contentHeight = geo.height - contentTop - geo.padBottom;

  // Bir maçın/BAY kartının çocukları: oyuncularının geldiği önceki tur kartları.
  const childOf = (r, src) => (src === rounds[r - 1].bye ? { kind: 'bye', r: r - 1, i: 0 } : { kind: 'match', r: r - 1, i: src.m });
  const childrenOf = (node) => {
    if (node.r === 0) return [];
    if (node.kind === 'match') return rounds[node.r].matches[node.i].map((src) => childOf(node.r, src));
    return [childOf(node.r, rounds[node.r].bye)];
  };

  const final = { kind: 'match', r: last, i: 0, final: true, side: 'center' };
  const sides = [];
  if (last > 0) {
    final.kids = childrenOf(final);
    final.kids.forEach((root, s) => {
      const nodes = [];
      const leaves = [];
      const visit = (node) => {
        node.side = s === 0 ? 'left' : 'right';
        node.kids = childrenOf(node);
        node.kids.forEach(visit);
        if (node.kids.length === 0) leaves.push(node);
        nodes.push(node); // çocuklardan sonra: ortalama hesabı için doğru sıra
      };
      visit(root);
      sides.push({ nodes, leaves });
    });
  } else {
    final.kids = [];
  }

  const maxLeaves = sides.length ? Math.max(...sides.map((side) => side.leaves.length)) : 1;
  const density = maxLeaves <= 4 ? 0 : maxLeaves <= 8 ? 1 : 2;

  // Sütunlar: sol turlar → final → sağ turlar (ayna). Aralarda bağlantı boşluğu.
  const sideCount = last;
  const columnCount = sideCount * 2 + 1;
  let cardW = 0;
  let linkW = 0;
  let finalW = SOLO_FINAL_W;
  if (sideCount > 0) {
    linkW = sideCount <= 3 ? 36 : sideCount === 4 ? 28 : 22;
    const avail = CANVAS_W - SIDE_PAD * 2;
    cardW = Math.min(MAX_CARD_W, Math.floor((avail - sideCount * 2 * linkW - FINAL_EXTRA) / (sideCount * 2 + 1)));
    finalW = cardW + FINAL_EXTRA;
  }
  const widths = Array.from({ length: columnCount }, (_, c) => (c === sideCount ? finalW : cardW));
  const total = widths.reduce((a, b) => a + b, 0) + (columnCount - 1) * linkW;
  const columnX = [];
  let x = (CANVAS_W - total) / 2;
  widths.forEach((w) => {
    columnX.push(x);
    x += w + linkW;
  });
  const columnOf = (node) => (node.side === 'left' ? node.r : node.side === 'right' ? 2 * sideCount - node.r : sideCount);

  // Dikey konumlar: yapraklar eşit aralıklı, üst kartlar çocuklarının ortasında.
  for (const side of sides) {
    const slot = contentHeight / side.leaves.length;
    side.leaves.forEach((leaf, k) => {
      leaf.y = contentTop + (k + 0.5) * slot;
    });
    for (const node of side.nodes) {
      if (node.kids.length) node.y = node.kids.reduce((sum, kid) => sum + kid.y, 0) / node.kids.length;
    }
  }
  final.y = final.kids.length ? (final.kids[0].y + final.kids[1].y) / 2 : contentTop + contentHeight / 2;

  const all = [...sides.flatMap((side) => side.nodes), final];
  const nodes = all.map((node) => {
    const column = columnOf(node);
    return {
      key: nodeKey(node.kind, node.r, node.i),
      kind: node.kind,
      round: node.r,
      index: node.i,
      final: Boolean(node.final),
      side: node.side,
      column,
      x: columnX[column],
      w: widths[column],
      y: node.y,
    };
  });
  const byKey = new Map(nodes.map((n) => [n.key, n]));

  const edges = [];
  for (const parent of all) {
    const p = byKey.get(nodeKey(parent.kind, parent.r, parent.i));
    for (const kid of parent.kids) {
      const c = byKey.get(nodeKey(kid.kind, kid.r, kid.i));
      const fromLeft = c.side === 'left';
      const x1 = fromLeft ? c.x + c.w : c.x;
      const x2 = fromLeft ? p.x : p.x + p.w;
      const xm = (x1 + x2) / 2;
      edges.push({
        child: c.key,
        parent: p.key,
        d: `M${x1.toFixed(1)} ${c.y.toFixed(1)}H${xm.toFixed(1)}V${p.y.toFixed(1)}H${x2.toFixed(1)}`,
      });
    }
  }

  const columns = widths.map((w, c) => ({
    column: c,
    x: columnX[c],
    w,
    side: c < sideCount ? 'left' : c > sideCount ? 'right' : 'center',
    round: c < sideCount ? c : c > sideCount ? 2 * sideCount - c : last,
  }));

  return { density, contentTop, contentHeight, headTop: geo.padTop, headHeight: geo.head, height: geo.height, columns, nodes, edges };
}
