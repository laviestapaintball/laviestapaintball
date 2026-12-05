// Canlı ekran: sadece okur, her veri değişikliğinde tabloyu günceller.
import { ROUNDS, DEFAULT_TITLE, matchId, getMatchTeams, getWinner, getChampion } from './bracket.js';
import { createStore } from './store.js';

const SCREEN_W = 1920;
const SCREEN_H = 1080;
const MATCH_OFFSET = [0, 8, 12, 14]; // tur başına maç numarası başlangıcı (Maç 01–15)
const FINAL = ROUNDS.length - 1;

// 13 sütun: 7 tur sütunu + 6 bağlantı sütunu, finalin etrafında ayna.
const LAYOUT = [
  { type: 'round', round: 0, from: 0, to: 4 },
  { type: 'link', round: 0, from: 0, to: 4, dir: 'ltr' },
  { type: 'round', round: 1, from: 0, to: 2 },
  { type: 'link', round: 1, from: 0, to: 2, dir: 'ltr' },
  { type: 'round', round: 2, from: 0, to: 1 },
  { type: 'link', round: 2, from: 0, to: 1, dir: 'ltr' },
  { type: 'round', round: 3, from: 0, to: 1 },
  { type: 'link', round: 2, from: 1, to: 2, dir: 'rtl' },
  { type: 'round', round: 2, from: 1, to: 2 },
  { type: 'link', round: 1, from: 2, to: 4, dir: 'rtl' },
  { type: 'round', round: 1, from: 2, to: 4 },
  { type: 'link', round: 0, from: 4, to: 8, dir: 'rtl' },
  { type: 'round', round: 0, from: 4, to: 8 },
];

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

const cards = new Map(); // matchId → { el, status, rows, round, index }
const links = []; // { el, round, from, to, dir }
let connection = 'connecting'; // connecting | live | test | offline | error
let current = null;

const matchNo = (round, index) => MATCH_OFFSET[round] + index + 1;
const pad = (n) => String(n).padStart(2, '0');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ── Yapı (bir kez kurulur) ──────────────────────────────────────────────────
function buildMatch(round, index) {
  const article = el('article', 'match');
  const meta = el('header', 'match__meta');
  meta.append(el('span', '', `Maç ${pad(matchNo(round, index))}`));
  const status = el('span', 'match__status');
  meta.append(status);
  const list = el('ul', 'match__teams');
  const rows = [0, 1].map(() => {
    const li = el('li', 'team team--empty');
    const seed = el('span', 'team__seed', '—');
    const name = el('span', 'team__name', '—');
    const mark = el('span', 'team__mark');
    li.append(seed, name, mark);
    list.append(li);
    return { li, seed, name, mark };
  });
  article.append(meta, list);
  cards.set(matchId(round, index), { el: article, status, rows, round, index });
  return article;
}

function buildRound(col, gridColumn) {
  const section = el('section', col.round === FINAL ? 'round round--final' : 'round');
  section.style.gridColumn = String(gridColumn);
  const first = matchNo(col.round, col.from);
  const last = matchNo(col.round, col.to - 1);
  const head = el('header', 'round__head');
  head.append(el('h2', 'round__title', ROUNDS[col.round].name));
  head.append(el('span', 'round__count', first === last ? `Maç ${first}` : `Maç ${first}–${last}`));
  const matches = el('div', 'round__matches');
  for (let i = col.from; i < col.to; i++) matches.append(buildMatch(col.round, i));
  section.append(head, matches);
  return section;
}

function buildLink(col, gridColumn) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'link');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.gridColumn = String(gridColumn);
  links.push({ el: svg, ...col });
  return svg;
}

function buildBracket() {
  const bracket = $('bracket');
  LAYOUT.forEach((col, i) => {
    bracket.append(col.type === 'round' ? buildRound(col, i + 1) : buildLink(col, i + 1));
  });
}

// ── Bağlantı çizgileri (yüzde koordinatlı SVG) ──────────────────────────────
// Maçlar sütunda eşit aralıklı: k. maçın merkezi (2k+1)/(2N) yüksekliktedir.
function drawLink(link, state) {
  const n = link.to - link.from; // besleyen maç sayısı
  const fx = link.dir === 'ltr' ? 0 : 100; // besleyenlerin tarafı
  const tx = 100 - fx; // hedefin tarafı
  const feederY = (k) => ((2 * k + 1) / (2 * n)) * 100;
  const targetY = (k) => (n === 1 ? 50 : ((2 * (k >> 1) + 1) / n) * 100); // k. besleyenin hedef maçı

  let base = '';
  let hot = '';
  for (let k = 0; k < n; k++) {
    const y1 = feederY(k);
    const y2 = targetY(k);
    if (n === 1) {
      base += `M0 50H100`;
    } else {
      base += `M${fx} ${y1}H50`;
      if (k % 2 === 0) base += `M50 ${y1}V${feederY(k + 1)}M50 ${y2}H${tx}`;
    }
    const decided = state && getWinner(state, link.round, link.from + k) !== null;
    if (decided) hot += n === 1 ? 'M0 50H100' : `M${fx} ${y1}H50V${y2}H${tx}`;
  }
  link.el.replaceChildren();
  const basePath = document.createElementNS(SVG_NS, 'path');
  basePath.setAttribute('d', base);
  link.el.append(basePath);
  if (hot) {
    const hotPath = document.createElementNS(SVG_NS, 'path');
    hotPath.setAttribute('class', 'is-hot');
    hotPath.setAttribute('d', hot);
    link.el.append(hotPath);
  }
}

// ── Güncelleme ──────────────────────────────────────────────────────────────
function updateMatch(card, state) {
  const id = matchId(card.round, card.index);
  const teams = state ? getMatchTeams(state, card.round, card.index) : [null, null];
  const side = state ? state.winners[id] : undefined;
  const decided = side === 0 || side === 1;
  const known = teams.map((t) => t !== null && Boolean(state));

  card.rows.forEach((row, s) => {
    const t = teams[s];
    const has = known[s];
    row.seed.textContent = has ? pad(t + 1) : '—';
    const name = has ? state.teams[t] : '—';
    row.name.textContent = name;
    const len = [...name].length;
    row.name.className = `team__name${len > 14 ? ' team__name--xlong' : len > 10 ? ' team__name--long' : ''}`;
    row.li.title = has ? state.teams[t] : '';
    let cls = 'team';
    if (!has) cls += ' team--empty';
    else if (decided) cls += side === s ? ' team--won' : ' team--lost';
    if (row.li.className !== cls) row.li.className = cls; // aynı sınıf = animasyon tekrar etmez
    const label = has && decided ? (side === s ? 'Kazandı' : 'Elendi') : '';
    row.mark.replaceChildren();
    if (label) row.mark.append(el('span', 'sr-only', label));
  });

  const ready = known[0] && known[1] && !decided;
  const waiting = !decided && !ready;
  card.el.className = `match${ready ? ' match--ready' : ''}${waiting ? ' match--waiting' : ''}`;
  card.status.textContent = ready ? 'Hazır' : waiting ? 'Bekleniyor' : '';
  return ready ? matchNo(card.round, card.index) : null;
}

function nextReadyMatch(state) {
  if (!state) return null;
  for (let r = 0; r < ROUNDS.length; r++) {
    for (let i = 0; i < ROUNDS[r].matches; i++) {
      const [a, b] = getMatchTeams(state, r, i);
      if (a !== null && b !== null && !(matchId(r, i) in state.winners)) return matchNo(r, i);
    }
  }
  return null;
}

function setNextInfo(parts) {
  const p = $('nextInfo');
  p.replaceChildren();
  parts.forEach((part) => p.append(typeof part === 'string' ? document.createTextNode(part) : part));
}

function update(state) {
  current = state;
  const title = state?.title || DEFAULT_TITLE;
  $('eventName').textContent = title;

  for (const card of cards.values()) updateMatch(card, state);
  links.forEach((link) => drawLink(link, state));

  const champ = state ? getChampion(state) : null;
  const screen = $('screen');
  const wasChampion = screen.classList.contains('screen--champion');
  if (champ !== null) {
    const [a, b] = getMatchTeams(state, FINAL, 0);
    $('championName').textContent = state.teams[champ];
    $('factEvent').textContent = title;
    $('factRunnerUp').textContent = state.teams[champ === a ? b : a];
    if (!wasChampion) screen.classList.add('screen--champion');
  } else if (wasChampion) {
    screen.classList.remove('screen--champion');
  }

  if (!state) setNextInfo(['Takımlar yakında açıklanacak']);
  else if (champ !== null) setNextInfo(['Final ', el('strong', '', 'Maç 15'), ' tamamlandı']);
  else {
    const next = nextReadyMatch(state);
    setNextInfo(next ? ['Sıradaki ', el('strong', '', `Maç ${next}`)] : []);
  }
  renderLiveLabel();
}

function renderLiveLabel() {
  const label = $('liveLabel');
  const done = current && getChampion(current) !== null;
  const map = {
    connecting: ['BAĞLANIYOR', 'is-muted'],
    live: [done ? 'TAMAMLANDI' : 'CANLI', ''],
    test: ['TEST MODU', 'is-muted'],
    offline: ['BAĞLANTI YOK', 'is-error'],
    error: ['ERİŞİM HATASI', 'is-error'],
  };
  const [text, cls] = map[connection];
  label.textContent = text;
  label.className = `lv-live${cls ? ` ${cls}` : ''}`;
}

function setConnection(next) {
  connection = next;
  renderLiveLabel();
}

// ── Ekrana sığdırma (1920×1080 tuval) ───────────────────────────────────────
function fit() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const portraitPhone = vw < 1000 && vw / vh < 1.2;
  const scale = portraitPhone ? Math.min(1, vh / SCREEN_H) : Math.min(vw / SCREEN_W, vh / SCREEN_H);
  $('stage').classList.toggle('is-scroll', portraitPhone);
  $('sizer').style.width = `${SCREEN_W * scale}px`;
  $('sizer').style.height = `${SCREEN_H * scale}px`;
  $('screen').style.transform = `scale(${scale})`;
}

// ── Başlat ──────────────────────────────────────────────────────────────────
async function init() {
  buildBracket();
  update(null);
  setNextInfo([]);
  fit();
  window.addEventListener('resize', fit);

  // TV'ye bağlı bilgisayarda ekranın uyumasını engelle; çift tıkla tam ekran.
  const keepAwake = () => navigator.wakeLock?.request('screen').catch(() => {});
  keepAwake();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && keepAwake());
  document.addEventListener('dblclick', () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  });

  try {
    const store = await createStore();
    if (store.mode === 'local') {
      setConnection('test');
    } else {
      let everConnected = false;
      store.onConnection((ok) => {
        everConnected ||= ok;
        if (connection === 'error') return;
        setConnection(ok ? 'live' : everConnected ? 'offline' : 'connecting');
      });
    }
    store.subscribe(update, (err) => {
      console.error(err);
      setConnection('error');
    });
  } catch (err) {
    console.error(err);
    setConnection('offline');
  }
}

init();
