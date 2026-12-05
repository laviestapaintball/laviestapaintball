// Canlı ekran: sadece okur, her veri değişikliğinde tabloyu günceller.
// Yerleşim (kart konumları, bağlantı çizgileri, yoğunluk) js/layout.js'te hesaplanır.
import {
  DEFAULT_TITLE, getStructure, getMatchTeams, getByeTeam, getWinner, getWinnerSide, getChampion,
  getResultKind, isWithdrawn,
} from './bracket.js?v=8';
import { computeLayout, CANVAS_W } from './layout.js?v=8';
import { createStore } from './store.js?v=8';

const SCREEN_W = 1920;
const SCREEN_H = 1080;
const EMPTY_TEAM_COUNT = 16; // turnuva yokken gösterilen boş tablo

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

const cards = new Map(); // düğüm anahtarı → { el, status, rows, kind, round, index }
let edges = []; // { el, child }
let builtKey = null; // `${takımSayısı}|${şampiyonModu}`
let connection = 'connecting'; // connecting | live | test | offline | error
let current = null;

const pad = (n) => String(n).padStart(2, '0');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Tur başına maç numarası başlangıçları. */
function matchOffsets(teamCount) {
  const offsets = [];
  let n = 0;
  for (const round of getStructure(teamCount).rounds) {
    offsets.push(n);
    n += round.matches.length;
  }
  return offsets;
}

// ── Yapı (takım sayısı veya şampiyon modu değişince yeniden kurulur) ────────
function buildCard(node, offsets) {
  const article = el('article', node.final ? 'match match--final lv-node' : 'match lv-node');
  article.style.left = `${node.x}px`;
  article.style.top = `${node.y}px`;
  article.style.width = `${node.w}px`;
  const meta = el('header', 'match__meta');
  meta.append(el('span', '', node.kind === 'bye' ? 'BAY' : `Maç ${pad(offsets[node.round] + node.index + 1)}`));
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
  cards.set(node.key, { el: article, status, rows, kind: node.kind, round: node.round, index: node.index });
  return article;
}

function buildHeader(column, layout, rounds, offsets) {
  const head = el('header', 'round__head lv-col-head');
  head.style.left = `${column.x}px`;
  head.style.top = `${layout.headTop}px`;
  head.style.width = `${column.w}px`;
  head.append(el('h2', 'round__title', rounds[column.round].name));
  const inColumn = layout.nodes.filter((n) => n.column === column.column);
  const numbers = inColumn.filter((n) => n.kind === 'match').map((n) => offsets[n.round] + n.index + 1);
  const hasBye = inColumn.some((n) => n.kind === 'bye');
  let label = '';
  if (numbers.length) {
    const lo = Math.min(...numbers);
    const hi = Math.max(...numbers);
    label = lo === hi ? `Maç ${lo}` : `Maç ${lo}–${hi}`;
  }
  if (hasBye) label = label ? `${label} · BAY` : 'BAY';
  head.append(el('span', 'round__count', label));
  return head;
}

function build(teamCount, champion) {
  const layout = computeLayout(teamCount, champion);
  const { rounds } = getStructure(teamCount);
  const offsets = matchOffsets(teamCount);
  const bracket = $('bracket');
  bracket.replaceChildren();
  cards.clear();
  edges = [];
  $('screen').dataset.density = String(layout.density);

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'lv-links');
  svg.setAttribute('width', String(CANVAS_W));
  svg.setAttribute('height', String(layout.height));
  svg.setAttribute('viewBox', `0 0 ${CANVAS_W} ${layout.height}`);
  svg.setAttribute('aria-hidden', 'true');
  for (const edge of layout.edges) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', edge.d);
    svg.append(path);
    edges.push({ el: path, child: edge.child });
  }
  bracket.append(svg);

  layout.columns.forEach((column) => bracket.append(buildHeader(column, layout, rounds, offsets)));
  layout.nodes.forEach((node) => bracket.append(buildCard(node, offsets)));
  builtKey = `${teamCount}|${champion}`;
}

// ── Güncelleme ──────────────────────────────────────────────────────────────
function nameClass(name) {
  const len = [...name].length;
  return `team__name${len > 14 ? ' team__name--xlong' : len > 10 ? ' team__name--long' : ''}`;
}

function setRow(row, state, team, label, cls) {
  const has = team !== null && Boolean(state);
  const name = has ? state.teams[team] : label;
  row.seed.textContent = has ? pad(team + 1) : '—';
  row.name.textContent = name;
  row.name.className = nameClass(name);
  row.li.title = has ? name : '';
  if (row.li.className !== cls) row.li.className = cls; // aynı sınıf = animasyon tekrar etmez
}

const OUT_CLASS = ' team--lost team--withdrawn'; // çekilen takım: üstü kırmızı çizili

function updateCard(card, state) {
  if (card.kind === 'bye') {
    const team = state ? getByeTeam(state, card.round) : null;
    const out = Boolean(state) && isWithdrawn(state, team);
    setRow(card.rows[0], state, team, '—', team === null ? 'team team--empty' : out ? `team${OUT_CLASS}` : 'team');
    setRow(card.rows[1], state, null, 'BAY', 'team team--empty team--bye');
    card.rows.forEach((row) => row.mark.replaceChildren());
    card.el.className = card.el.className.replace(/ match--(ready|waiting|bye)/g, '') + ' match--bye';
    card.status.textContent = team === null ? 'Bekleniyor' : out ? 'Çekildi' : 'Geçti';
    return;
  }
  const teams = state ? getMatchTeams(state, card.round, card.index) : [null, null];
  const known = teams.map((t) => t !== null && Boolean(state));
  const side = state ? getWinnerSide(state, card.round, card.index) : null;
  const kind = state ? getResultKind(state, card.round, card.index) : null;
  const decided = side !== null && known[0] && known[1];
  card.rows.forEach((row, s) => {
    // Çekilmeden önce oynanmış maçta takım normal gösterilir; sonrasında üstü çizili.
    const out = known[s] && kind !== 'played' && isWithdrawn(state, teams[s]);
    let cls = 'team';
    if (!known[s]) cls += ' team--empty';
    else if (out) cls += OUT_CLASS;
    else if (decided) cls += side === s ? ' team--won' : ' team--lost';
    setRow(row, state, known[s] ? teams[s] : null, '—', cls);
    row.mark.replaceChildren();
    if (out) row.mark.append(el('span', 'sr-only', 'Çekildi'));
    else if (known[s] && decided) row.mark.append(el('span', 'sr-only', side === s ? 'Kazandı' : 'Elendi'));
  });
  const ready = known[0] && known[1] && !decided;
  const base = card.el.className.replace(/ match--(ready|waiting|bye)/g, '');
  card.el.className = base + (ready ? ' match--ready' : decided ? '' : ' match--waiting');
  card.status.textContent = ready ? 'Hazır' : kind === 'walkover' ? 'Hükmen' : decided ? '' : 'Bekleniyor';
}

function advanced(state, key) {
  if (!state) return false;
  const card = cards.get(key);
  if (!card) return false;
  return card.kind === 'bye' ? getByeTeam(state, card.round) !== null : getWinner(state, card.round, card.index) !== null;
}

function nextReadyMatch(state) {
  const { rounds } = getStructure(state.teams.length);
  let number = 0;
  for (let r = 0; r < rounds.length; r++) {
    for (let i = 0; i < rounds[r].matches.length; i++) {
      number++;
      const [a, b] = getMatchTeams(state, r, i);
      if (a !== null && b !== null && getWinnerSide(state, r, i) === null) return number;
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
  const teamCount = state ? state.teams.length : EMPTY_TEAM_COUNT;
  const champ = state ? getChampion(state) : null;
  const championMode = champ !== null;
  const screen = $('screen');
  screen.classList.toggle('screen--champion', championMode);
  if (builtKey !== `${teamCount}|${championMode}`) build(teamCount, championMode);

  const title = state?.title || DEFAULT_TITLE;
  $('eventName').textContent = title;
  for (const card of cards.values()) updateCard(card, state);
  for (const edge of edges) edge.el.classList.toggle('is-hot', advanced(state, edge.child));

  const { rounds } = getStructure(teamCount);
  const finalNumber = rounds.reduce((sum, r) => sum + r.matches.length, 0);
  if (championMode) {
    const [a, b] = getMatchTeams(state, rounds.length - 1, 0);
    $('championName').textContent = state.teams[champ];
    fitChampionName();
    $('factEvent').textContent = title;
    $('factFinal').textContent = `Maç ${finalNumber}`;
    const runnerUp = champ === a ? b : a;
    $('factRunnerUp').textContent = `${state.teams[runnerUp]}${isWithdrawn(state, runnerUp) ? ' (çekildi)' : ''}`;
  }

  if (!state) setNextInfo(['Takımlar yakında açıklanacak']);
  else if (championMode) setNextInfo(['Final ', el('strong', '', `Maç ${finalNumber}`), ' tamamlandı']);
  else {
    const next = nextReadyMatch(state);
    setNextInfo(next ? ['Sıradaki ', el('strong', '', `Maç ${next}`)] : []);
  }
  renderLiveLabel();
}

/** Uzun şampiyon adı kesilmesin: sığana kadar yazı boyutunu küçült. */
const CHAMPION_FONT = { max: 156, min: 56 };
function fitChampionName() {
  const name = $('championName');
  name.style.fontSize = `${CHAMPION_FONT.max}px`;
  const ratio = name.clientWidth / name.scrollWidth;
  if (ratio < 1) name.style.fontSize = `${Math.max(CHAMPION_FONT.min, Math.floor(CHAMPION_FONT.max * ratio))}px`;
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
  // Yazı tipi geç yüklenirse ölçü değişir: şampiyon adını yeniden sığdır.
  document.fonts?.ready.then(() => current && getChampion(current) !== null && fitChampionName());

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
