// Canlı ekran: sadece okur, her veri değişikliğinde tabloyu günceller.
// Turlar admin'de elle kurulur; henüz kurulmamış turlar boş kartlarla gösterilir.
// Yerleşim (kart konumları, bağlantı çizgileri, yoğunluk) js/layout.js'te hesaplanır.
import {
  DEFAULT_TITLE, createTournament, getPlan, getMatchTeams, getByeTeam, getWinner, getWinnerSide,
  getChampion, isWithdrawn, isWalkover, isStarted, lastRound, roundComplete, matchNumber,
} from './bracket.js?v=10';
import { computeLayout, CANVAS_W } from './layout.js?v=10';
import { createStore } from './store.js?v=10';

const SCREEN_W = 1920;
const SCREEN_H = 1080;
const EMPTY_TEAM_COUNT = 16; // turnuva yokken gösterilen boş tablo
const EMPTY_STATE = createTournament(Array.from({ length: EMPTY_TEAM_COUNT }, (_, i) => `Takım ${i + 1}`));

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

const cards = new Map(); // kart anahtarı → { el, status, rows, kind, round, index }
let edges = []; // { el, child }
let builtKey = null; // planın yapısı + şampiyon modu; değişince yeniden kurulur
let connection = 'connecting'; // connecting | live | test | offline | error
let current = null;

const pad = (n) => String(n).padStart(2, '0');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ── Yapı (turlar/eşleşmeler veya şampiyon modu değişince yeniden kurulur) ────
function cardLabel(node) {
  if (node.kind === 'match') return `Maç ${pad(node.number)}`;
  if (node.kind === 'bye' || node.kind === 'slotbye') return 'BAY';
  return node.final ? 'Final' : 'Sonraki tur';
}

function buildCard(node) {
  const article = el('article', node.final ? 'match match--final lv-node' : 'match lv-node');
  article.style.left = `${node.x}px`;
  article.style.top = `${node.y}px`;
  article.style.width = `${node.w}px`;
  const meta = el('header', 'match__meta');
  meta.append(el('span', '', cardLabel(node)));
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

function buildHeader(column, layout, plan) {
  const round = plan.rounds[column.round];
  const head = el('header', 'round__head lv-col-head');
  head.style.left = `${column.x}px`;
  head.style.top = `${layout.headTop}px`;
  head.style.width = `${column.w}px`;
  head.append(el('h2', 'round__title', round.name));
  const inColumn = layout.nodes.filter((n) => n.column === column.column);
  let label = '';
  if (round.projected) {
    label = column.w < 160 ? 'Bekleniyor' : 'Eşleşme bekleniyor'; // dar sütunda kısa yazı
  } else {
    const numbers = inColumn.filter((n) => n.kind === 'match').map((n) => n.number);
    if (numbers.length) {
      const lo = Math.min(...numbers);
      const hi = Math.max(...numbers);
      label = lo === hi ? `Maç ${lo}` : `Maç ${lo}–${hi}`;
    }
    if (inColumn.some((n) => n.kind === 'bye')) label = label ? `${label} · BAY` : 'BAY';
  }
  head.append(el('span', 'round__count', label));
  return head;
}

function planKey(plan, champion) {
  const parts = plan.rounds.map((round) => round.cards.map((c) => `${c.key}>${plan.parent.get(c.key) ?? '-'}`).join(','));
  return `${champion}|${parts.join('|')}`;
}

function build(plan, champion) {
  const layout = computeLayout(plan, champion);
  const bracket = $('bracket');
  bracket.replaceChildren();
  cards.clear();
  edges = [];
  const screen = $('screen');
  screen.dataset.density = String(layout.density);
  if (layout.rowHeight) screen.style.setProperty('--row-h', `${layout.rowHeight}px`);
  else screen.style.removeProperty('--row-h');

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

  layout.columns.forEach((column) => bracket.append(buildHeader(column, layout, plan)));
  layout.nodes.forEach((node) => bracket.append(buildCard(node)));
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

function setCardState(card, cls, status) {
  const base = card.el.className.replace(/ match--(ready|waiting|bye)/g, '');
  card.el.className = base + cls;
  card.status.textContent = status;
}

function updateCard(card, state) {
  card.rows.forEach((row) => row.mark.replaceChildren());
  if (card.kind === 'slot' || card.kind === 'slotbye') {
    setRow(card.rows[0], state, null, '—', 'team team--empty');
    setRow(card.rows[1], state, null, card.kind === 'slotbye' ? 'BAY' : '—', `team team--empty${card.kind === 'slotbye' ? ' team--bye' : ''}`);
    setCardState(card, card.kind === 'slotbye' ? ' match--bye' : ' match--waiting', 'Bekleniyor');
    return;
  }
  if (card.kind === 'bye') {
    const team = getByeTeam(state, card.round);
    const out = isWithdrawn(state, team);
    setRow(card.rows[0], state, team, '—', out ? `team${OUT_CLASS}` : 'team');
    setRow(card.rows[1], state, null, 'BAY', 'team team--empty team--bye');
    setCardState(card, ' match--bye', out ? 'Çekildi' : 'Geçti');
    return;
  }
  const teams = getMatchTeams(state, card.round, card.index);
  const side = getWinnerSide(state, card.round, card.index);
  const walkover = isWalkover(state, card.round, card.index);
  const decided = side !== null;
  const outOf = (s) => isWithdrawn(state, teams[s]) && (!decided || (walkover && side !== s));
  card.rows.forEach((row, s) => {
    const out = outOf(s);
    let cls = 'team';
    if (out) cls += OUT_CLASS;
    else if (decided) cls += side === s ? ' team--won' : ' team--lost';
    setRow(row, state, teams[s], '—', cls);
    if (out) row.mark.append(el('span', 'sr-only', 'Çekildi'));
    else if (decided) row.mark.append(el('span', 'sr-only', side === s ? 'Kazandı' : 'Elendi'));
  });
  const blocked = !decided && (outOf(0) || outOf(1));
  if (decided) setCardState(card, '', walkover ? 'Hükmen' : '');
  else if (blocked) setCardState(card, ' match--waiting', 'Bekleniyor');
  else setCardState(card, ' match--ready', 'Hazır');
}

function advanced(state, key) {
  const card = cards.get(key);
  if (!card) return false;
  if (card.kind === 'bye') return getByeTeam(state, card.round) !== null;
  if (card.kind === 'match') return getWinner(state, card.round, card.index) !== null;
  return false;
}

/** Son turda sonucu girilmemiş ilk maçın numarası. */
function nextOpenMatch(state) {
  if (!isStarted(state)) return null;
  const L = lastRound(state);
  const index = state.rounds[L].matches.findIndex((_, i) => getWinnerSide(state, L, i) === null);
  return index === -1 ? null : matchNumber(state, L, index);
}

function setNextInfo(parts) {
  const p = $('nextInfo');
  p.replaceChildren();
  parts.forEach((part) => p.append(typeof part === 'string' ? document.createTextNode(part) : part));
}

function update(state) {
  current = state;
  const view = state ?? EMPTY_STATE;
  const champ = state ? getChampion(state) : null;
  const championMode = champ !== null;
  const screen = $('screen');
  screen.classList.toggle('screen--champion', championMode);
  const plan = getPlan(view);
  const key = planKey(plan, championMode);
  if (builtKey !== key) {
    build(plan, championMode);
    builtKey = key;
  }

  const title = state?.title || DEFAULT_TITLE;
  $('eventName').textContent = title;
  for (const card of cards.values()) updateCard(card, view);
  for (const edge of edges) edge.el.classList.toggle('is-hot', advanced(view, edge.child));

  if (championMode) {
    const L = lastRound(state);
    const [a, b] = getMatchTeams(state, L, 0);
    $('championName').textContent = state.teams[champ];
    fitChampionName();
    $('factEvent').textContent = title;
    $('factFinal').textContent = `Maç ${matchNumber(state, L, 0)}`;
    const runnerUp = champ === a ? b : a;
    $('factRunnerUp').textContent = `${state.teams[runnerUp]}${isWithdrawn(state, runnerUp) ? ' (çekildi)' : ''}`;
  }

  if (!state) setNextInfo(['Takımlar yakında açıklanacak']);
  else if (championMode) setNextInfo(['Final ', el('strong', '', `Maç ${matchNumber(state, lastRound(state), 0)}`), ' tamamlandı']);
  else if (!isStarted(state)) setNextInfo([el('strong', '', `${state.teams.length} takım`), ' · eşleşmeler yakında']);
  else if (roundComplete(state, lastRound(state))) setNextInfo(['Sonraki tur ', el('strong', '', 'eşleşmeleri hazırlanıyor')]);
  else {
    const next = nextOpenMatch(state);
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
