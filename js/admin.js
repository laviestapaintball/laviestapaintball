// Admin paneli: giriş, turları elle kurma (sistem önerir), sonuç girme, takımlar, ayarlar.
import {
  MIN_TEAMS, MAX_TEAMS, MAX_NAME, DEFAULT_TITLE, createTournament, addTeam, renameTeam, removeTeam,
  setTitle, setWithdrawn, startRound, editLastRound, undoLastRound, setWinner, clearResult,
  resetResults, shuffle, suggestNextRound, currentOpenPairs, validateNewRound, validateEdit,
  nextRoundEntrants, openEntrants, eliminatedTeams, unplacedTeams, aliveTeams, canStartNextRound,
  advancingTeams, getMatchTeams, getByeTeam, getWinnerSide, isWalkover, isWithdrawn, isStarted,
  isPlaced, lastRound, getRoundName, roundName, matchNumber, getChampion, teamStatus, roundComplete,
} from './bracket.js?v=9';
import { createStore } from './store.js?v=9';

// Firebase yazmayı önce bu telefonda uygular, sunucu onayı internet gelince gelir.
// Onay bu süreden uzun sürerse panel kilitli kalmasın.
const SLOW_SAVE_MS = 6000;
const SLOW_LOGIN_MS = 12000;
const ICON = {
  undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>',
  remove: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
};
const STATUS_TEXT = {
  waiting: 'Bekliyor',
  playing: 'Oynuyor',
  bye: 'BAY',
  advanced: 'Tur atladı',
  eliminated: 'Elendi',
  withdrawn: 'Çekildi',
  new: 'Yeni',
  champion: 'Şampiyon',
};

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nameKey = (name) => name.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');

let store = null;
let state = null;
let signedIn = false;
let tab = 'matches'; // matches | teams | settings
let editor = null; // eşleştirme ekranı: { mode: 'new'|'edit', pool: number[], selected: number|null }
let busy = false;
let pendingRender = false; // yazarken gelen güncelleme, alan bırakılınca çizilir
let toastTimer;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, onClick, { icon, disabled = false, label, type = 'button' } = {}) {
  const btn = el('button', className);
  btn.type = type;
  if (icon) btn.innerHTML = ICON[icon]; // sabit ikon
  if (text) btn.append(el('span', '', text));
  if (label) btn.setAttribute('aria-label', label);
  btn.disabled = busy || disabled;
  if (onClick) btn.addEventListener('click', onClick);
  return btn;
}

function toast(message, isError = false) {
  const t = $('toast');
  t.textContent = message;
  t.className = `adm-toast is-shown${isError ? ' adm-toast--error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-shown'), isError ? 6000 : 3200);
}

function errorText(err) {
  const msg = String(err?.code || err?.message || err);
  if (msg === 'NOT_SIGNED_IN') return 'Oturum kapandı, tekrar giriş yap.';
  if (/permission[_ ]denied/i.test(msg)) return 'Kaydedilemedi: şifre değişmiş olabilir, tekrar giriş yap.';
  return `Kaydedilemedi: ${err?.message || msg}`;
}

function loginErrorText(err) {
  const msg = String(err?.code || err?.message || err);
  if (/permission/i.test(msg)) return 'Kullanıcı adı veya şifre hatalı.';
  if (/network|offline|disconnect/i.test(msg)) return 'İnternet bağlantısı yok gibi görünüyor.';
  return `Giriş yapılamadı: ${err?.message || msg}`;
}

const teamName = (t) => state.teams[t];

// ── Kaydetme ────────────────────────────────────────────────────────────────
async function save(next, message) {
  if (busy) return false;
  busy = true;
  render();
  try {
    const pending = store.save(next);
    const slow = await Promise.race([pending.then(() => false), wait(SLOW_SAVE_MS).then(() => true)]);
    if (slow) {
      toast('İnternet yavaş: değişiklik bu telefonda uygulandı, bağlantı gelince canlı ekrana gönderilecek.');
      pending.then(() => message && toast(message)).catch((err) => {
        console.error(err);
        toast(errorText(err), true);
      });
      return true;
    }
    if (message) toast(message);
    return true;
  } catch (err) {
    console.error(err);
    toast(errorText(err), true);
    return false;
  } finally {
    busy = false;
    render();
  }
}

/** Saf bir değişikliği uygular; hata verirse mesajını gösterir. message, yeni state'ten metin üreten bir fonksiyon da olabilir. */
function attempt(change, message) {
  let next;
  try {
    next = change();
  } catch (err) {
    toast(err.message, true);
    return Promise.resolve(false);
  }
  return save(next, typeof message === 'function' ? message(next) : message);
}

// ── Görünüm ─────────────────────────────────────────────────────────────────
function setView() {
  document.body.dataset.view = store === null ? 'loading' : signedIn ? 'app' : 'login';
}

function isTyping() {
  const a = document.activeElement;
  return Boolean(a) && $('view').contains(a) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(a.tagName);
}

function render() {
  // Başka bir cihaz turnuvayı sildiyse ya da turu geri aldıysa açık düzenleme ekranı kapanır.
  if (editor && (!state || (editor.mode === 'edit' && !isStarted(state)))) editor = null;
  renderStatus();
  renderTabs();
  if (isTyping()) {
    pendingRender = true;
    return;
  }
  renderView();
}

function go(next) {
  editor = null;
  tab = next;
  render();
  window.scrollTo({ top: 0 });
}

function statusInfo() {
  const toTeams = tab !== 'teams' && ['Takım ekle', () => go('teams')];
  if (!state || state.teams.length === 0) {
    return { kicker: 'Kurulum', title: 'Takımları ekle', text: 'Takımlar sekmesinde turnuvaya katılacak takımları yaz.', action: toTeams };
  }
  const kicker = state.title;
  if (!isStarted(state)) {
    const n = aliveTeams(state).length;
    if (n < MIN_TEAMS) return { kicker, title: 'Takımları ekle', text: `${n} takım var, en az ${MIN_TEAMS} gerekli.`, action: toTeams };
    return { kicker, title: 'Turnuva başlamadı', text: `${n} takım hazır. Eşleşmeleri kontrol edip ilk turu başlat.`, action: ['Eşleştir ve başlat', () => openEditor('new')] };
  }
  const champ = getChampion(state);
  if (champ !== null) return { kicker, title: `Şampiyon: ${teamName(champ)}`, text: 'Turnuva bitti. Canlı ekranda taçla gösteriliyor.' };
  const L = lastRound(state);
  const round = state.rounds[L];
  const name = getRoundName(state, L);
  const done = round.matches.filter((_, i) => getWinnerSide(state, L, i) !== null).length;
  if (done === round.matches.length) {
    const n = nextRoundEntrants(state).length;
    if (canStartNextRound(state)) {
      const text = n >= 2
        ? `${n} takım sonraki tura çıktı. Eşleşmeleri kontrol edip başlat.`
        : `Sonraki tura ${n} takım çıktı: elenen bir takımı geri alarak eşleştir.`;
      return { kicker, title: `${name} bitti`, text, action: ['Sonraki turu eşleştir', () => openEditor('new')] };
    }
    return { kicker, title: `${name} bitti`, text: 'Sonraki tur için en az 2 takım gerekli. Takımlar sekmesinden takım ekleyebilirsin.' };
  }
  const open = round.matches.map((_, i) => i).filter((i) => getWinnerSide(state, L, i) === null);
  const blocked = open.filter((i) => round.matches[i].some((t) => isWithdrawn(state, t)));
  const next = open.find((i) => !blocked.includes(i));
  const parts = [`${done} / ${round.matches.length} maç bitti`];
  if (blocked.length) parts.push(`Maç ${blocked.map((i) => pad(matchNumber(state, L, i))).join(', ')}: takım çekildi, karar ver`);
  if (next !== undefined) parts.push(`sıradaki Maç ${pad(matchNumber(state, L, next))}`);
  return {
    kicker,
    title: name,
    text: parts.join(' · '),
    action: tab !== 'matches' && ['Maçlara git', () => go('matches')],
  };
}

function renderStatus() {
  const info = editor
    ? { kicker: state.title, title: editorTitle(), text: editor.mode === 'new' ? 'Kontrol et, istersen değiştir, sonra "Turu başlat".' : 'Oynanmamış maçları yeniden eşleştir, sonra "Kaydet".' }
    : statusInfo();
  $('statusKicker').textContent = info.kicker || '';
  $('statusTitle').textContent = info.title;
  $('statusText').textContent = info.text || '';
  const btn = $('primaryBtn');
  btn.hidden = !info.action;
  if (info.action) {
    btn.textContent = info.action[0];
    btn.onclick = info.action[1];
    btn.disabled = busy;
  }
}

function renderTabs() {
  $('tabs').hidden = Boolean(editor);
  for (const t of $('tabs').querySelectorAll('[data-tab]')) t.setAttribute('aria-selected', String(t.dataset.tab === tab));
}

function renderView() {
  pendingRender = false;
  const view = $('view');
  view.replaceChildren();
  if (editor) view.append(renderEditor());
  else if (tab === 'teams') view.append(renderTeams());
  else if (tab === 'settings') view.append(renderSettings());
  else view.append(renderMatches());
}

// ── Maçlar ──────────────────────────────────────────────────────────────────
function teamButton(r, i, s) {
  const t = getMatchTeams(state, r, i)[s];
  const side = getWinnerSide(state, r, i);
  const decided = side !== null;
  const won = decided && side === s;
  const out = isWithdrawn(state, t);
  let result = '';
  if (out) result = 'ÇEKİLDİ';
  else if (won) result = isWalkover(state, r, i) ? 'HÜKMEN' : 'KAZANDI';
  else if (decided) result = 'ELENDİ';

  const btn = el('button', 'adm-team');
  btn.type = 'button';
  btn.append(el('span', 'adm-team__seed', pad(t + 1)), el('span', 'adm-team__name', teamName(t)), el('span', 'adm-team__result', result));
  if (won && !out) btn.classList.add('adm-team--won');
  else if (decided || out) btn.classList.add('adm-team--lost');
  btn.disabled = busy || r !== lastRound(state) || out || won;
  if (!btn.disabled) {
    btn.setAttribute('aria-label', `${teamName(t)} kazandı olarak işaretle`);
    btn.addEventListener('click', () => pickWinner(r, i, s));
  }
  return btn;
}

function matchCard(r, i) {
  const teams = getMatchTeams(state, r, i);
  const decided = getWinnerSide(state, r, i) !== null;
  const out = teams.map((t) => isWithdrawn(state, t));
  const blocked = !decided && (out[0] || out[1]);
  const article = el('article', 'adm-match');
  article.dataset.state = decided ? 'decided' : blocked ? 'waiting' : 'open';

  const head = el('header', 'adm-match__head');
  head.append(el('h3', '', `Maç ${pad(matchNumber(state, r, i))}`));
  const statusText = decided ? (isWalkover(state, r, i) ? 'Hükmen' : 'Tamamlandı') : blocked ? 'Takım çekildi' : 'Kazananı seç';
  const status = el('span', 'adm-match__status', statusText);
  if (decided) status.classList.add('adm-match__status--muted');
  if (blocked) status.classList.add('adm-match__status--alert');
  head.append(status);

  const list = el('div', 'adm-match__teams');
  list.append(teamButton(r, i, 0), el('span', 'adm-match__vs', 'vs'), teamButton(r, i, 1));
  article.append(head, list);

  if (decided) {
    const foot = el('footer', 'adm-match__foot');
    foot.append(button('adm-undo', 'Sonucu geri al', () => undoMatch(r, i), { icon: 'undo' }));
    article.append(foot);
  } else if (blocked) {
    // Çekilen takım: hiçbir şey kendiliğinden olmaz, admin seçer.
    const foot = el('footer', 'adm-match__foot adm-match__foot--choice');
    const gone = teams.filter((_, s) => out[s]).map(teamName).join(' ve ');
    foot.append(el('p', 'adm-match__note', `${gone} gelemiyor. Ne yapılsın?`));
    const actions = el('div', 'adm-match__actions');
    if (out[0] !== out[1]) {
      const stay = out[0] ? 1 : 0;
      actions.append(button('adm-btn adm-btn--primary adm-btn--small', `${teamName(teams[stay])} hükmen geçsin`, () => pickWinner(r, i, stay)));
    }
    actions.append(button('adm-btn adm-btn--ghost adm-btn--small', 'Yeniden eşleştir', () => openEditor('edit')));
    foot.append(actions);
    article.append(foot);
  }
  return article;
}

function byeCard(r) {
  const team = getByeTeam(state, r);
  const out = isWithdrawn(state, team);
  const article = el('article', 'adm-match adm-match--bye');
  article.dataset.state = 'bye';
  const head = el('header', 'adm-match__head');
  head.append(el('h3', '', 'BAY'), el('span', 'adm-match__status adm-match__status--muted', out ? 'Takım çekildi' : 'Oynamadan geçer'));
  const row = el('div', `adm-team adm-team--static${out ? ' adm-team--lost' : ''}`);
  row.append(el('span', 'adm-team__seed', pad(team + 1)), el('span', 'adm-team__name', teamName(team)), el('span', 'adm-team__result', out ? 'ÇEKİLDİ' : ''));
  const list = el('div', 'adm-match__teams');
  list.append(row);
  article.append(head, list);
  return article;
}

function historyRound(r) {
  const details = el('details', 'adm-history');
  const round = state.rounds[r];
  details.append(el('summary', '', `${getRoundName(state, r)} · ${round.matches.length} maç${round.bye !== null ? ' + BAY' : ''}`));
  const list = el('ul', 'adm-history__list');
  round.matches.forEach((match, i) => {
    const side = getWinnerSide(state, r, i);
    const li = el('li', 'adm-history__row');
    li.append(el('span', 'adm-history__no', `Maç ${pad(matchNumber(state, r, i))}`));
    match.forEach((t, s) => {
      const won = side === s;
      const text = `${pad(t + 1)} ${teamName(t)}${won && isWalkover(state, r, i) ? ' (hükmen)' : ''}`;
      li.append(el('span', `adm-history__team ${won ? 'is-won' : 'is-lost'}`, text));
    });
    list.append(li);
  });
  if (round.bye !== null) {
    const li = el('li', 'adm-history__row');
    li.append(el('span', 'adm-history__no', 'BAY'), el('span', 'adm-history__team is-won', `${pad(round.bye + 1)} ${teamName(round.bye)}`));
    list.append(li);
  }
  details.append(list);
  return details;
}

function renderMatches() {
  const wrap = el('section', 'adm-panel');
  if (!state || !isStarted(state)) {
    wrap.append(el('p', 'adm-empty', state && aliveTeams(state).length >= MIN_TEAMS
      ? 'Turnuva henüz başlamadı. Yukarıdaki "Eşleştir ve başlat" ile ilk turun eşleşmelerini görüp başlatabilirsin.'
      : 'Önce Takımlar sekmesinden en az 2 takım ekle.'));
    return wrap;
  }
  const L = lastRound(state);
  const round = state.rounds[L];
  const done = round.matches.filter((_, i) => getWinnerSide(state, L, i) !== null).length;

  const title = el('h2', 'adm-section-title', getRoundName(state, L));
  title.append(el('span', '', `${done} / ${round.matches.length} maç bitti${round.bye !== null ? ' · 1 BAY' : ''}`));
  wrap.append(title);

  const grid = el('div', 'adm-matches');
  round.matches.forEach((_, i) => grid.append(matchCard(L, i)));
  if (round.bye !== null) grid.append(byeCard(L));
  wrap.append(grid);

  if (roundComplete(state, L) && getChampion(state) === null && canStartNextRound(state)) {
    const next = el('div', 'adm-callout');
    next.append(el('p', '', 'Bu tur bitti. Sonraki turun eşleşmelerini gör, istersen değiştir ve başlat.'));
    next.append(button('adm-btn adm-btn--primary adm-btn--block', 'Sonraki turu eşleştir', () => openEditor('new')));
    wrap.append(next);
  }

  const tools = el('div', 'adm-roundtools');
  if (openEntrants(state).length > 0) {
    tools.append(button('adm-btn adm-btn--ghost adm-btn--small', 'Eşleşmeleri düzenle', () => openEditor('edit')));
  }
  tools.append(button('adm-btn adm-btn--ghost adm-btn--small', 'Bu turu geri al', undoRound, { icon: 'undo' }));
  wrap.append(tools);

  if (L > 0) {
    const past = el('section', 'adm-past');
    past.append(el('h3', 'adm-past__title', 'Önceki turlar'));
    past.append(el('p', 'adm-hint', 'Önceki turlar kilitli. Değiştirmek için önce "Bu turu geri al".'));
    for (let r = L - 1; r >= 0; r--) past.append(historyRound(r));
    wrap.append(past);
  }
  return wrap;
}

function pickWinner(r, i, s) {
  const teams = getMatchTeams(state, r, i);
  const current = getWinnerSide(state, r, i);
  if (current === s) return;
  const walkover = isWithdrawn(state, teams[1 - s]);
  if (current !== null && !confirm(`Sonuç değişsin mi? ${teamName(teams[s])} kazandı olarak işaretlenecek.`)) return;
  attempt(() => setWinner(state, r, i, s, walkover), (next) => {
    const champ = getChampion(next);
    if (champ !== null) return `Şampiyon: ${next.teams[champ]}`;
    let message = `${next.teams[teams[s]]} kazandı${walkover ? ' (hükmen)' : ''}`;
    if (roundComplete(next, r) && canStartNextRound(next)) message += ' · Tur bitti, sonraki turu eşleştirebilirsin';
    return message;
  });
}

function undoMatch(r, i) {
  attempt(() => clearResult(state, r, i), 'Sonuç geri alındı');
}

function undoRound() {
  const L = lastRound(state);
  const round = state.rounds[L];
  const results = round.matches.filter((_, i) => getWinnerSide(state, L, i) !== null).length;
  const extra = results ? ` ve girilmiş ${results} sonuç` : '';
  const after = L > 0 ? ' Önceki tur tekrar değiştirilebilir olur.' : ' Turnuva başlamamış hale döner, takımlar kalır.';
  if (!confirm(`${getRoundName(state, L)} eşleşmeleri${extra} silinecek.${after} Devam edilsin mi?`)) return;
  attempt(() => undoLastRound(state), 'Tur geri alındı');
}

// ── Eşleştirme ekranı ───────────────────────────────────────────────────────
/**
 * Başlangıç sırası (ikişer ikişer maç olur, tekse en alttaki takım BAY). Yeni turda sistemin
 * önerisi. Düzenlemede bozulmamış maçlar yerinde (numaraları değişmez); rakibi çekilen takım aynı
 * yerde önce BAY takımıyla, yoksa rakibi çekilen başka bir takımla eşleşir; eşi yoksa BAY olur.
 */
function initialPool(mode) {
  if (mode === 'new') {
    const { pairs, bye } = suggestNextRound(state);
    return [...pairs.flat(), ...(bye !== null ? [bye] : [])];
  }
  const { pairs, bye } = currentOpenPairs(state);
  const byeTeam = bye !== null && !isWithdrawn(state, bye) ? [bye] : [];
  const alone = pairs.map((pair) => pair.filter((t) => !isWithdrawn(state, t))).filter((left) => left.length === 1).flat();
  const loose = [...byeTeam, ...alone];
  const used = new Set();
  const pool = [];
  for (const pair of pairs) {
    const left = pair.filter((t) => !isWithdrawn(state, t));
    if (left.length === 2) {
      pool.push(...left);
    } else if (left.length === 1 && !used.has(left[0])) {
      const partner = loose.find((t) => t !== left[0] && !used.has(t));
      if (partner === undefined) continue;
      pool.push(left[0], partner);
      used.add(left[0]).add(partner);
    }
  }
  return [...pool, ...loose.filter((t) => !used.has(t))];
}

function openEditor(mode) {
  if (!state) return;
  editor = { mode, pool: initialPool(mode), selected: null };
  render();
  window.scrollTo({ top: 0 });
}

function editorPairs() {
  const pool = editor.pool;
  const odd = pool.length % 2 === 1;
  const pairs = [];
  for (let j = 0; j + 1 < pool.length; j += 2) pairs.push([pool[j], pool[j + 1]]);
  return { pairs, bye: odd ? pool[pool.length - 1] : null };
}

function editorTitle() {
  if (editor.mode === 'edit') return `${getRoundName(state, lastRound(state))}: eşleşmeleri düzenle`;
  const L = isStarted(state) ? lastRound(state) : -1;
  return `${roundName(editor.pool.length, L + 1)} eşleşmeleri`;
}

/** Bu tura sonradan alınabilecek takımlar: elenenler (düzenlemede sonradan eklenenler de). */
function extraCandidates() {
  if (editor.mode === 'new') return eliminatedTeams(state).filter((t) => !editor.pool.includes(t));
  const L = lastRound(state);
  const played = new Set(state.rounds[L].matches.filter((_, i) => getWinnerSide(state, L, i) !== null).flat());
  return [...eliminatedTeams(state), ...unplacedTeams(state)].filter((t) => !played.has(t) && !editor.pool.includes(t));
}

/** Zorunlu olmayan, admin'in eklediği takımlar (çıkarılabilir). */
function editorExtras() {
  const required = new Set(editor.mode === 'new' ? nextRoundEntrants(state) : openEntrants(state));
  return editor.pool.filter((t) => !required.has(t));
}

/** Bu eşleşmeyi ilgilendiren çekilmiş takımlar (eşleşmeye alınmayacaklar). */
function excludedWithdrawn() {
  if (!isStarted(state)) return [...state.withdrawn];
  const L = lastRound(state);
  const round = state.rounds[L];
  const list = round.bye !== null ? [round.bye] : [];
  if (editor.mode === 'edit') {
    round.matches.forEach((m, i) => getWinnerSide(state, L, i) === null && list.push(...m));
  } else {
    list.push(...advancingTeams(state, L).filter((t) => t !== round.bye), ...state.withdrawn.filter((t) => !isPlaced(state, t)));
  }
  return [...new Set(list)].filter((t) => isWithdrawn(state, t));
}

/** Eşleşmenin maç numaraları. Düzenlemede sonucu girilmiş maçlar yerinde kalır (editLastRound ile aynı). */
function editorNumbers(count) {
  if (editor.mode === 'new') {
    const base = state.rounds.reduce((sum, round) => sum + round.matches.length, 0);
    return Array.from({ length: count }, (_, k) => base + k + 1);
  }
  const L = lastRound(state);
  const offset = matchNumber(state, L, 0) - 1;
  const order = [];
  let q = 0;
  state.rounds[L].matches.forEach((_, i) => {
    if (getWinnerSide(state, L, i) !== null) order.push(null);
    else if (q < count) order.push(q++);
  });
  while (q < count) order.push(q++);
  const numbers = [];
  order.forEach((k, position) => {
    if (k !== null) numbers[k] = offset + position + 1;
  });
  return numbers;
}

function chip(t, extras) {
  const btn = el('button', 'adm-chip');
  btn.type = 'button';
  btn.append(el('span', 'adm-chip__seed', pad(t + 1)), el('span', 'adm-chip__name', teamName(t)));
  if (extras.has(t)) btn.append(el('span', 'adm-chip__tag', isPlaced(state, t) ? 'geri döndü' : 'yeni'));
  const picked = editor.selected === t;
  if (picked) btn.classList.add('is-selected');
  if (editor.selected !== null && !picked) btn.classList.add('is-target');
  btn.setAttribute('aria-pressed', String(picked));
  btn.addEventListener('click', () => {
    if (editor.selected === null) editor.selected = t;
    else if (picked) editor.selected = null;
    else {
      const a = editor.pool.indexOf(editor.selected);
      const b = editor.pool.indexOf(t);
      [editor.pool[a], editor.pool[b]] = [editor.pool[b], editor.pool[a]];
      editor.selected = null;
    }
    renderView();
  });
  return btn;
}

function renderEditor() {
  const wrap = el('section', 'adm-panel adm-editor');
  const { pairs, bye } = editorPairs();
  const numbers = editorNumbers(pairs.length);
  const extras = new Set(editorExtras());

  const help = editor.selected === null
    ? 'Yer değiştirmek için iki takıma sırayla dokun. Takım sayısı tekse en alttaki takım BAY geçer (oynamadan sonraki tura çıkar).'
    : `${teamName(editor.selected)} seçildi: yer değiştireceği takıma dokun (iptal için tekrar dokun).`;
  const helpEl = el('p', `adm-editor__help${editor.selected !== null ? ' is-picking' : ''}`, help);
  helpEl.setAttribute('aria-live', 'polite');
  wrap.append(helpEl);

  const list = el('ol', 'adm-pairlist');
  pairs.forEach(([a, b], k) => {
    const li = el('li', 'adm-pairrow');
    li.append(el('span', 'adm-pairrow__no', `Maç ${pad(numbers[k])}`));
    const row = el('div', 'adm-pairrow__teams');
    row.append(chip(a, extras), el('span', 'adm-pairrow__vs', 'vs'), chip(b, extras));
    li.append(row);
    list.append(li);
  });
  if (bye !== null) {
    const li = el('li', 'adm-pairrow adm-pairrow--bye');
    li.append(el('span', 'adm-pairrow__no', 'BAY'));
    const row = el('div', 'adm-pairrow__teams');
    row.append(chip(bye, extras), el('span', 'adm-pairrow__byenote', 'oynamadan geçer'));
    li.append(row);
    list.append(li);
  }
  wrap.append(list);
  if (editor.pool.length === 0) wrap.append(el('p', 'adm-empty', 'Eşleştirilecek takım kalmadı.'));

  const tools = el('div', 'adm-editor__tools');
  tools.append(button('adm-btn adm-btn--ghost adm-btn--small', 'Karıştır', () => {
    editor.pool = shuffle(editor.pool);
    editor.selected = null;
    renderView();
  }, { disabled: editor.pool.length < 3 }));
  tools.append(button('adm-btn adm-btn--ghost adm-btn--small', 'Öneriye dön', () => openEditor(editor.mode)));
  wrap.append(tools);

  // Elenen (ya da sonradan eklenen) bir takımı bu tura almak.
  const candidates = extraCandidates();
  if (candidates.length || extras.size) {
    const box = el('div', 'adm-editor__extra');
    box.append(el('h3', '', 'Elenen takımı geri al'));
    box.append(el('p', 'adm-hint', 'BAY yerine ya da rakibi çekilen takıma rakip olarak elenmiş bir takımı tekrar oynatabilirsin. Eklenen takım listenin en altına girer.'));
    if (candidates.length) {
      const row = el('div', 'adm-addform');
      const select = el('select', 'adm-select');
      select.id = 'extraSelect';
      select.setAttribute('aria-label', 'Geri alınacak takım');
      const empty = el('option', '', 'Takım seç…');
      empty.value = '';
      select.append(empty);
      candidates.forEach((t) => {
        const option = el('option', '', `${pad(t + 1)} ${teamName(t)}${isPlaced(state, t) ? '' : ' (yeni)'}`);
        option.value = String(t);
        select.append(option);
      });
      row.append(select, button('adm-btn adm-btn--ghost adm-btn--small', 'Ekle', () => {
        const value = $('extraSelect').value;
        if (value === '') {
          toast('Önce listeden bir takım seç', true);
          return;
        }
        editor.pool.push(Number(value));
        editor.selected = null;
        $('extraSelect').blur();
        renderView();
      }, { icon: 'plus' }));
      box.append(row);
    }
    if (extras.size) {
      const tags = el('div', 'adm-editor__extras');
      [...extras].forEach((t) => tags.append(button('adm-tag', teamName(t), () => {
        editor.pool = editor.pool.filter((x) => x !== t);
        editor.selected = null;
        renderView();
      }, { icon: 'remove', label: `${teamName(t)} bu turdan çıkar` })));
      box.append(tags);
    }
    wrap.append(box);
  }

  const gone = excludedWithdrawn();
  if (gone.length) wrap.append(el('p', 'adm-hint', `Çekilen takımlar eşleşmeye alınmaz: ${gone.map(teamName).join(', ')}.`));

  const bar = el('div', 'adm-editor__bar');
  const summary = editor.pool.length
    ? `${pairs.length} maç${bye !== null ? ` · BAY: ${teamName(bye)}` : ''}`
    : 'Maç yok';
  bar.append(el('p', 'adm-editor__summary', summary));
  const buttons = el('div', 'adm-editor__buttons');
  buttons.append(button('adm-btn adm-btn--ghost', 'Vazgeç', () => {
    editor = null;
    render();
  }));
  buttons.append(button('adm-btn adm-btn--primary', editor.mode === 'new' ? 'Turu başlat' : 'Kaydet', saveEditor));
  bar.append(buttons);
  wrap.append(bar);
  return wrap;
}

async function saveEditor() {
  const { pairs, bye } = editorPairs();
  const mode = editor.mode;
  const error = mode === 'new' ? validateNewRound(state, pairs, bye) : validateEdit(state, pairs, bye);
  if (error) {
    toast(error, true);
    return;
  }
  const title = editorTitle().replace(/ eşleşmeleri$/, '');
  const ok = await attempt(
    () => (mode === 'new' ? startRound(state, pairs, bye) : editLastRound(state, pairs, bye)),
    mode === 'new' ? `${title === 'Başlangıç' ? 'İlk tur' : title} başladı` : 'Eşleşmeler güncellendi',
  );
  if (ok) {
    editor = null;
    tab = 'matches';
    render();
    window.scrollTo({ top: 0 });
  }
}

// ── Takımlar ────────────────────────────────────────────────────────────────
function isDuplicate(name, except = -1) {
  const key = nameKey(name);
  return Boolean(state) && state.teams.some((other, t) => t !== except && nameKey(other) === key);
}

async function addTeams() {
  const input = $('newTeam');
  const names = input.value.split(',').map((n) => n.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (!names.length) {
    toast('Takım adı yaz', true);
    input.focus();
    return;
  }
  const seen = new Set();
  for (const name of names) {
    if (name.length > MAX_NAME) return toast(`Takım adı en fazla ${MAX_NAME} harf olabilir: ${name}`, true);
    if (isDuplicate(name) || seen.has(nameKey(name))) return toast(`Bu isimde bir takım zaten var: ${name}`, true);
    seen.add(nameKey(name));
  }
  if ((state?.teams.length ?? 0) + names.length > MAX_TEAMS) return toast(`En fazla ${MAX_TEAMS} takım olabilir`, true);
  let next = state ?? createTournament([]);
  for (const name of names) next = addTeam(next, name);
  const late = state && isStarted(state) && !getChampion(state) ? ' (sonraki tura girer)' : '';
  const ok = await save(next, names.length === 1 ? `${names[0]} eklendi${late}` : `${names.length} takım eklendi${late}`);
  if (ok) {
    input.value = '';
    renderView();
    $('newTeam')?.focus();
  }
}

function renameFromInput(t, input) {
  const name = input.value.trim().replace(/\s+/g, ' ');
  if (!state || name === state.teams[t]) return;
  if (!name) {
    input.value = state.teams[t];
    toast('Takım adı boş olamaz', true);
    return;
  }
  if (isDuplicate(name, t)) {
    input.value = state.teams[t];
    toast(`Bu isimde bir takım zaten var: ${name}`, true);
    return;
  }
  attempt(() => renameTeam(state, t, name), `Ad değişti: ${name}`);
}

function deleteTeam(t) {
  const last = state.teams.length === 1 ? ' Bu son takım: turnuva da silinir.' : '';
  const shift = t < state.teams.length - 1 ? ' Sonraki takımların numarası bir azalır.' : '';
  if (!confirm(`${teamName(t)} listeden silinsin mi?${shift}${last}`)) return;
  attempt(() => removeTeam(state, t), `${teamName(t)} silindi`);
}

function withdrawTeam(t) {
  const status = teamStatus(state, t);
  const where = status === 'playing'
    ? ' Oynanmamış maçında ne olacağını (rakibi hükmen geçsin ya da yeniden eşleştir) Maçlar sekmesinde sen seçeceksin.'
    : '';
  if (!confirm(`${teamName(t)} turnuvadan çekilsin mi? Sonraki turlara alınmaz, girilmiş sonuçlar silinmez.${where}`)) return;
  attempt(() => setWithdrawn(state, t, true), `${teamName(t)} çekildi`).then((ok) => {
    if (ok && status === 'playing') go('matches');
  });
}

function restoreTeam(t) {
  attempt(() => setWithdrawn(state, t, false), `${teamName(t)} turnuvaya geri döndü`);
}

function teamAction(t, st) {
  const name = teamName(t);
  if (st === 'withdrawn') {
    return button('adm-btn adm-btn--ghost adm-btn--small adm-teamrow__act', 'Geri al', () => restoreTeam(t), { icon: 'undo', label: `${name} turnuvaya geri dönsün` });
  }
  if (!isPlaced(state, t)) {
    return button('adm-iconbtn adm-teamrow__act', '', () => deleteTeam(t), { icon: 'remove', label: `${name} sil` });
  }
  if (st === 'playing' || st === 'bye' || st === 'advanced') {
    return button('adm-btn adm-btn--danger adm-btn--small adm-teamrow__act', 'Çekildi', () => withdrawTeam(t), { label: `${name} turnuvadan çekildi` });
  }
  return el('span', 'adm-teamrow__act');
}

function renderTeams() {
  const wrap = el('section', 'adm-panel adm-teams');
  const form = el('form', 'adm-addform');
  const input = el('input', 'adm-text');
  input.id = 'newTeam';
  input.placeholder = 'Takım adı (virgülle birden çok)';
  input.maxLength = 400;
  input.autocomplete = 'off';
  input.enterKeyHint = 'done';
  input.setAttribute('aria-label', 'Yeni takım adı');
  form.append(input, button('adm-btn adm-btn--primary adm-btn--small', 'Ekle', null, { icon: 'plus', type: 'submit' }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    addTeams();
  });
  wrap.append(form);

  if (!state || state.teams.length === 0) {
    wrap.append(el('p', 'adm-empty', 'Henüz takım yok. Takım adını yazıp Ekle\'ye bas. Virgülle ayırarak birden çok takımı bir kerede ekleyebilirsin.'));
    return wrap;
  }

  const counts = {};
  state.teams.forEach((_, t) => {
    const st = teamStatus(state, t);
    counts[st] = (counts[st] ?? 0) + 1;
  });
  const parts = [`${state.teams.length} takım`];
  if (isStarted(state)) {
    parts.push(`${aliveTeams(state).length} turnuvada`);
    if (counts.eliminated) parts.push(`${counts.eliminated} elendi`);
  }
  if (counts.withdrawn) parts.push(`${counts.withdrawn} çekildi`);
  wrap.append(el('p', 'adm-summary', parts.join(' · ')));

  const list = el('ol', 'adm-teamrows');
  state.teams.forEach((name, t) => {
    const st = teamStatus(state, t);
    const li = el('li', `adm-teamrow adm-teamrow--${st}`);
    li.append(el('span', 'adm-teamrow__no', pad(t + 1)));
    const nameInput = el('input', 'adm-text adm-teamrow__name');
    nameInput.value = name;
    nameInput.maxLength = MAX_NAME;
    nameInput.enterKeyHint = 'done';
    nameInput.setAttribute('aria-label', `${t + 1}. takımın adı`);
    nameInput.addEventListener('change', () => renameFromInput(t, nameInput));
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') nameInput.blur();
      if (e.key === 'Escape') {
        nameInput.value = state.teams[t];
        nameInput.blur();
      }
    });
    li.append(nameInput, el('span', `adm-badge adm-badge--${st}`, STATUS_TEXT[st]), teamAction(t, st));
    list.append(li);
  });
  wrap.append(list);
  wrap.append(el('p', 'adm-hint', isStarted(state)
    ? 'Ada dokunup düzeltebilirsin. Oynamış takım silinemez: gelemeyen takımı "Çekildi" ile işaretle. Yeni eklenen takım sonraki tura girer.'
    : 'Ada dokunup düzeltebilirsin. Eşleşmeleri ve BAY\'ı turnuvayı başlatırken sen belirlersin.'));
  return wrap;
}

// ── Ayarlar ─────────────────────────────────────────────────────────────────
function renderSettings() {
  const wrap = el('section', 'adm-panel adm-settings');
  const form = el('form', 'adm-card');
  const label = el('label', 'adm-event', 'Etkinlik adı');
  const input = el('input', 'adm-text');
  input.id = 'eventName';
  input.maxLength = 60;
  input.placeholder = DEFAULT_TITLE;
  input.value = state && state.title !== DEFAULT_TITLE ? state.title : '';
  label.append(input);
  form.append(label);
  form.append(button('adm-btn adm-btn--ghost adm-btn--block', 'Adı kaydet', null, { type: 'submit', disabled: !state }));
  if (!state) form.append(el('p', 'adm-hint', 'Etkinlik adını kaydetmek için önce takım ekle.'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state) return;
    input.blur();
    attempt(() => setTitle(state, input.value), 'Etkinlik adı kaydedildi');
  });
  wrap.append(form);

  const danger = el('section', 'adm-danger');
  danger.append(el('h2', '', 'Sıfırlama'));
  danger.append(el('p', '', 'Baştan başlatınca bütün turlar ve sonuçlar silinir, takımlar kalır. Tamamen silme geri alınamaz.'));
  const actions = el('div', 'adm-danger__actions');
  actions.append(button('adm-btn adm-btn--ghost adm-btn--block', 'Turnuvayı baştan başlat', () => {
    if (!confirm('Bütün turlar ve maç sonuçları silinecek, takımlar kalacak. Emin misin?')) return;
    attempt(() => resetResults(state), 'Turnuva baştan başlatıldı');
  }, { disabled: !state || !isStarted(state) }));
  actions.append(button('adm-btn adm-btn--danger adm-btn--block', 'Turnuvayı tamamen sil', async () => {
    if (!confirm('Turnuva tamamen silinecek (takımlar ve sonuçlar). Bu geri alınamaz. Emin misin?')) return;
    const ok = await save(null, 'Turnuva silindi');
    if (ok) go('teams');
  }, { disabled: !state }));
  danger.append(actions);
  wrap.append(danger);

  const help = el('section', 'adm-help');
  help.append(el('h2', '', 'Nasıl çalışır?'));
  const steps = el('ol', '');
  [
    'Takımlar sekmesinde takımları ekle.',
    '"Eşleştir ve başlat": sistem sırayla eşleştirir. İki takıma dokunarak yerlerini değiştir; takım sayısı tekse en alttaki takım BAY geçer. Sonra "Turu başlat".',
    'Maçlar sekmesinde kazanan takıma dokun. Yanlışsa "Sonucu geri al".',
    'Tur bitince "Sonraki turu eşleştir". İstersen elenen bir takımı geri alıp oynatabilirsin.',
    'Gelemeyen takımı Takımlar sekmesinde "Çekildi" yap. Maçı varsa rakibine hükmen ver ya da yeniden eşleştir; hiçbir şey kendiliğinden olmaz.',
    'Önceki bir turu değiştirmek için Maçlar sekmesinde "Bu turu geri al".',
  ].forEach((text) => steps.append(el('li', '', text)));
  help.append(steps);
  wrap.append(help);
  return wrap;
}

// ── Başlat ──────────────────────────────────────────────────────────────────
function showBanner(text, isError = false) {
  for (const id of ['modeBanner', 'loginBanner']) {
    const b = $(id);
    b.hidden = false;
    b.textContent = text;
    b.dataset.kind = isError ? 'error' : 'info';
    b.classList.toggle('adm-banner--error', isError);
  }
}

async function init() {
  for (const t of $('tabs').querySelectorAll('[data-tab]')) t.addEventListener('click', () => go(t.dataset.tab));
  $('view').addEventListener('focusout', () => {
    // Bir alandan çıkınca bekleyen güncellemeyi çiz (odak başka bir alana geçmiyorsa).
    setTimeout(() => {
      if (pendingRender && !isTyping()) renderView();
    }, 0);
  });
  setView();

  try {
    store = await createStore();
  } catch (err) {
    console.error(err);
    document.body.dataset.view = 'login';
    showBanner('Sunucuya bağlanılamadı. İnternet bağlantını kontrol edip sayfayı yenile.', true);
    $('loginBtn').disabled = true;
    return;
  }

  if (store.mode === 'local') {
    showBanner('Test modu: Firebase bağlı değil. Değişiklikler sadece bu tarayıcıda saklanır.');
  } else {
    // Bağlantı koparsa haber ver (girilen sonuçlar kuyrukta bekler, bağlantı gelince gönderilir).
    let everConnected = false;
    store.onConnection((ok) => {
      everConnected ||= ok;
      const banner = $('modeBanner');
      if (banner.dataset.kind === 'error') return;
      banner.hidden = ok || !everConnected;
      banner.dataset.kind = 'net';
      banner.textContent = 'İnternet bağlantısı koptu. Girdiğin sonuçlar bu telefonda bekliyor, bağlantı gelince canlı ekrana gönderilecek.';
      banner.classList.add('adm-banner--error');
    });
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginError').textContent = '';
    $('loginBtn').disabled = true;
    try {
      const pending = store.signIn($('username').value, $('password').value);
      const slow = await Promise.race([pending.then(() => false), wait(SLOW_LOGIN_MS).then(() => true)]);
      if (slow) {
        $('loginError').textContent = 'Sunucu yanıt vermiyor, internet bağlantını kontrol et. Bağlantı gelince giriş kendiliğinden tamamlanır.';
        pending.then(() => { $('loginError').textContent = ''; }).catch((err) => { $('loginError').textContent = loginErrorText(err); });
        return;
      }
      $('password').value = '';
    } catch (err) {
      $('loginError').textContent = loginErrorText(err);
    } finally {
      $('loginBtn').disabled = false;
    }
  });
  $('logoutBtn').addEventListener('click', () => store.signOut());

  store.onAuth((session) => {
    signedIn = Boolean(session);
    setView();
  });
  store.subscribe(
    (next) => {
      state = next;
      render();
    },
    (err) => {
      console.error(err);
      showBanner('Veriler okunamadı. Firebase kuralları yayınlandı mı? (README → 1. adım)', true);
    },
  );
  render();
  setView();
}

init();
