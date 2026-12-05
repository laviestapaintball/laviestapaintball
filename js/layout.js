// Canlı ekran yerleşimi: saf hesap, DOM yok (tests/layout.test.js ile test edilir).
//
// Girdi bracket.js getPlan(): turlar (sütunlar) ve her kartın "parent"ı (kazananının oynayacağı
// sonraki kart). Bu bağlar bir ağaç oluşturur; kökü finaldir. Finalin üst kolu sola, alt kolu sağa
// çizilir; her tur bir sütundur. Yapraklar (çocuğu olmayan kartlar) eşit aralıkla dizilir, üstteki
// kart çocuklarının ortasına yerleşir. Kazananı sonraki tura geçmeyen kartlar (ör. takım çekildi)
// kendi küçük ağaçlarıyla daha az dolu tarafa eklenir.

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

// Yoğunluğa (0/1/2) göre kart yükseklikleri (css/style.css ile aynı olmalı). Yoğunluk 3'te
// satır yüksekliği sığacak kadar küçültülür (--row-h) ve kart = 2 satır + 1px.
export const CARD_HEIGHT = {
  normal: { card: [134, 94, 49], final: [154, 110, 111, 111] },
  champion: { card: [104, 62, 33], final: [120, 74, 95, 95] },
};
const MAX_ROW_H = 18;
const MIN_ROW_H = 4;

// Yoğunluk eşikleri: bir taraftaki yaprak sayısı en fazla bu kadarsa o yoğunluk kullanılır.
const DENSITY_LIMIT = [4, 8, 16];

export function computeLayout(plan, champion = false) {
  const geo = GEOMETRY[champion ? 'champion' : 'normal'];
  const contentTop = geo.padTop + geo.head;
  const contentHeight = geo.height - contentTop - geo.padBottom;
  const last = plan.rounds.length - 1;
  const root = plan.rounds[last].cards[0];

  const cards = new Map();
  plan.rounds.forEach((round) => round.cards.forEach((card) => cards.set(card.key, { ...card, kids: [] })));
  for (const [child, parent] of plan.parent) {
    if (parent && cards.has(parent) && cards.has(child)) cards.get(parent).kids.push(cards.get(child));
  }
  for (const card of cards.values()) card.kids.sort((a, b) => a.round - b.round || a.index - b.index);

  // Taraflar: finalin ilk çocuğu sola, ikincisi sağa. Sahipsiz ağaçlar sonra eklenir.
  const sides = [
    { name: 'left', nodes: [], leaves: [] },
    { name: 'right', nodes: [], leaves: [] },
  ];
  const visit = (node, side) => {
    node.side = side.name;
    node.kids.forEach((kid) => visit(kid, side));
    if (node.kids.length === 0) side.leaves.push(node);
    side.nodes.push(node); // çocuklardan sonra: ortalama hesabı için doğru sıra
  };
  const top = cards.get(root.key);
  top.side = 'center';
  top.kids.slice(0, 2).forEach((kid, s) => visit(kid, sides[s]));
  const orphans = [...cards.values()]
    .filter((card) => card !== top && !plan.parent.get(card.key))
    .sort((a, b) => a.round - b.round || a.index - b.index);
  for (const orphan of orphans) {
    if (orphan.side) continue;
    const side = sides[0].leaves.length <= sides[1].leaves.length ? sides[0] : sides[1];
    visit(orphan, side);
  }

  const mode = champion ? 'champion' : 'normal';
  const maxLeaves = Math.max(1, ...sides.map((side) => side.leaves.length));
  let density = DENSITY_LIMIT.findIndex((limit) => maxLeaves <= limit);
  let rowHeight = null;
  let cardHeight;
  if (density === -1) {
    density = DENSITY_LIMIT.length;
    rowHeight = Math.max(MIN_ROW_H, Math.min(MAX_ROW_H, Math.floor((contentHeight / maxLeaves - 1) / 2)));
    cardHeight = rowHeight * 2 + 1;
  } else {
    cardHeight = CARD_HEIGHT[mode].card[density];
  }
  const finalHeight = CARD_HEIGHT[mode].final[density];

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
  const columnOf = (node) => (node.side === 'left' ? node.round : node.side === 'right' ? 2 * sideCount - node.round : sideCount);

  // Dikey konumlar: yapraklar eşit aralıklı, üst kartlar çocuklarının ortasında.
  for (const side of sides) {
    const slot = contentHeight / Math.max(1, side.leaves.length);
    side.leaves.forEach((leaf, k) => {
      leaf.y = contentTop + (k + 0.5) * slot;
    });
    for (const node of side.nodes) {
      if (node.kids.length) node.y = node.kids.reduce((sum, kid) => sum + kid.y, 0) / node.kids.length;
    }
  }
  const finalKids = top.kids.slice(0, 2);
  top.y = finalKids.length ? finalKids.reduce((sum, kid) => sum + kid.y, 0) / finalKids.length : contentTop + contentHeight / 2;
  // Final kartı (daha büyük) içerik alanından taşmasın.
  top.y = Math.min(Math.max(top.y, contentTop + finalHeight / 2), contentTop + contentHeight - finalHeight / 2);

  const all = [...sides.flatMap((side) => side.nodes), top];
  const nodes = all.map((node) => {
    const column = columnOf(node);
    return {
      key: node.key,
      kind: node.kind,
      round: node.round,
      index: node.index,
      number: node.number,
      final: node === top,
      side: node.side,
      column,
      x: columnX[column],
      w: widths[column],
      y: node.y,
    };
  });
  const byKey = new Map(nodes.map((n) => [n.key, n]));

  const edges = [];
  for (const node of all) {
    const p = byKey.get(node.key);
    const kids = node === top ? finalKids : node.kids;
    for (const kid of kids) {
      const c = byKey.get(kid.key);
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

  return {
    density, rowHeight, cardHeight, finalHeight,
    contentTop, contentHeight, headTop: geo.padTop, headHeight: geo.head, height: geo.height,
    columns, nodes, edges,
  };
}
