// Canlı ekran: sadece okur, her veri değişikliğinde tabloyu günceller.
// Tablo, takım sayısına göre (2–64) sütun sayısını, kart genişliğini ve yoğunluğu kendisi ayarlar.
import {
  DEFAULT_TITLE, matchId, matchNumber, getRounds, getMatchTeams,
  getWinner, getWinnerSide, getChampion, isBye,
} from './bracket.js';
import { createStore } from './store.js';

const SCREEN_W = 1920;
const SCREEN_H = 1080;
const BRACKET_PAD_X = 56;
const EMPTY_TEAM_COUNT = 16; // turnuva yokken gösterilen boş tablo

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

const cards = new Map(); // matchId → { el, status, rows, round, index }
let links = []; // { el, round, from, to, dir }
let builtForCount = null; // tablonun kurulduğu takım sayısı
let connection = 'connecting'; // connecting | live | test | offline | error
let current = null;

const pad = (n) => String(n).padStart(2, '0');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ── Yerleşim ────────────────────────────────────────────────────────────────
// Sol yarı → final → sağ yarı (ayna). Her tur sütunundan sonra bir bağlantı sütunu.
function computeColumns(rounds) {
  const last = rounds.length - 1;
  if (last === 0) return [{ type: 'round', round: 0, from: 0, to: 1 }];
  const cols = [];
  for (let r = 0; r < last; r++) {
    const half = rounds[r].matches / 2;
    cols.push({ type: 'round', round: r, from: 0, to: half });
    cols.push({ type: 'link', round: r, from: 0, to: half, dir: 'ltr' });
  }
  cols.push({ type: 'round', round: last, from: 0, to: 1 });
  for (let r = last - 1; r >= 0; r--) {
    const half = rounds[r].matches / 2;
    cols.push({ type: 'link', round: r, from: half, to: rounds[r].matches, dir: 'rtl' });
    cols.push({ type: 'round', round: r, from: half, to: rounds[r].matches });
  }
  return cols;
}

function gridTemplate(cols, rounds) {
  const sides = rounds.length - 1;
  if (sides === 0) return '440px';
  const linkW = sides <= 3 ? 36 : sides === 4 ? 28 : 22;
  const finalExtra = 24;
  const avail = SCREEN_W - BRACKET_PAD_X * 2;
  const cardW = Math.min(300, Math.floor((avail - sides * 2 * linkW - finalExtra) / (sides * 2 + 1)));
  const finalIndex = sides * 2;
  return cols
    .map((c, i) => (c.type === 'link' ? `${linkW}px` : `${i === finalIndex ? cardW + finalExtra : cardW}px`))
    .join(' ');
}

// Bir yan sütundaki ilk tur maç sayısına göre yoğunluk: 0 (≤4), 1 (8), 2 (16).
function densityFor(rounds) {
  const perColumn = rounds.length > 1 ? rounds[0].matches / 2 : 1;
  return perColumn <= 4 ? 0 : perColumn <= 8 ? 1 : 2;
}

// ── Yapı (takım sayısı değişince yeniden kurulur) ───────────────────────────
function buildMatch(state, round, index) {
  const article = el('article', 'match');
  const meta = el('header', 'match__meta');
  meta.append(el('span', '', `Maç ${pad(matchNumber(state, round, index))}`));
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

function buildRound(state, rounds, col, gridColumn) {
  const isFinal = col.round === rounds.length - 1;
  const section = el('section', isFinal ? 'round round--final' : 'round');
  section.style.gridColumn = String(gridColumn);
  const first = matchNumber(state, col.round, col.from);
  const last = matchNumber(state, col.round, col.to - 1);
  const head = el('header', 'round__head');
  head.append(el('h2', 'round__title', rounds[col.round].name));
  head.append(el('span', 'round__count', first === last ? `Maç ${first}` : `Maç ${first}–${last}`));
  const matches = el('div', 'round__matches');
  for (let i = col.from; i < col.to; i++) matches.append(buildMatch(state, col.round, i));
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

function buildBracket(state) {
  const rounds = getRounds(state);
  const cols = computeColumns(rounds);
  const bracket = $('bracket');
  bracket.replaceChildren();
  cards.clear();
  links = [];
  bracket.style.gridTemplateColumns = gridTemplate(cols, rounds);
  cols.forEach((col, i) => {
    bracket.append(col.type === 'round' ? buildRound(state, rounds, col, i + 1) : buildLink(col, i + 1));
  });
  $('screen').dataset.density = String(densityFor(rounds));
  builtForCount = state.teams.length;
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
      base += 'M0 50H100';
    } else {
      base += `M${fx} ${y1}H50`;
      if (k % 2 === 0) base += `M50 ${y1}V${feederY(k + 1)}M50 ${y2}H${tx}`;
    }
    const advanced = state && getWinner(state, link.round, link.from + k) !== null;
    if (advanced) hot += n === 1 ? 'M0 50H100' : `M${fx} ${y1}H50V${y2}H${tx}`;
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
function nameClass(name) {
  const len = [...name].length;
  return `team__name${len > 14 ? ' team__name--xlong' : len > 10 ? ' team__name--long' : ''}`;
}

function updateMatch(card, state) {
  const teams = state ? getMatchTeams(state, card.round, card.index) : [null, null];
  const bye = Boolean(state) && isBye(state, card.round, card.index);
  const side = state && !bye ? getWinnerSide(state, card.round, card.index) : null;
  const decided = side !== null;
  const known = teams.map((t) => Boolean(state) && t !== null);

  card.rows.forEach((row, s) => {
    const t = teams[s];
    const has = known[s];
    const name = has ? state.teams[t] : bye ? 'BAY' : '—';
    row.seed.textContent = has ? pad(t + 1) : '—';
    row.name.textContent = name;
    row.name.className = nameClass(name);
    row.li.title = has ? name : '';
    let cls = 'team';
    if (!has) cls += bye ? ' team--empty team--bye' : ' team--empty';
    else if (decided) cls += side === s ? ' team--won' : ' team--lost';
    if (row.li.className !== cls) row.li.className = cls; // aynı sınıf = animasyon tekrar etmez
    const label = has && decided ? (side === s ? 'Kazandı' : 'Elendi') : '';
    row.mark.replaceChildren();
    if (label) row.mark.append(el('span', 'sr-only', label));
  });

  const ready = !bye && known[0] && known[1] && !decided;
  const waiting = !bye && !decided && !ready;
  card.el.className = `match${ready ? ' match--ready' : ''}${waiting ? ' match--waiting' : ''}${bye ? ' match--bye' : ''}`;
  card.status.textContent = bye ? 'BAY geçti' : ready ? 'Hazır' : waiting ? 'Bekleniyor' : '';
}

function nextReadyMatch(state) {
  const rounds = getRounds(state);
  for (let r = 0; r < rounds.length; r++) {
    for (let i = 0; i < rounds[r].matches; i++) {
      if (isBye(state, r, i)) continue;
      const [a, b] = getMatchTeams(state, r, i);
      if (a !== null && b !== null && !(matchId(r, i) in state.winners)) return matchNumber(state, r, i);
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
  const layoutState = state ?? { teams: Array(EMPTY_TEAM_COUNT).fill(''), winners: {} };
  if (builtForCount !== layoutState.teams.length) buildBracket(layoutState);

  const title = state?.title || DEFAULT_TITLE;
  $('eventName').textContent = title;
  for (const card of cards.values()) updateMatch(card, state);
  links.forEach((link) => drawLink(link, state));

  const champ = state ? getChampion(state) : null;
  const screen = $('screen');
  if (champ !== null) {
    const finalRound = getRounds(state).length - 1;
    const [a, b] = getMatchTeams(state, finalRound, 0);
    $('championName').textContent = state.teams[champ];
    $('factEvent').textContent = title;
    $('factFinal').textContent = `Maç ${matchNumber(state, finalRound, 0)}`;
    $('factRunnerUp').textContent = state.teams[champ === a ? b : a];
    screen.classList.add('screen--champion');
  } else {
    screen.classList.remove('screen--champion');
  }

  if (!state) setNextInfo(['Takımlar yakında açıklanacak']);
  else if (champ !== null) {
    const finalNo = matchNumber(state, getRounds(state).length - 1, 0);
    setNextInfo(['Final ', el('strong', '', `Maç ${finalNo}`), ' tamamlandı']);
  } else {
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
