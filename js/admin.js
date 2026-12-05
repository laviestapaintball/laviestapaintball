// Admin paneli: giriş, takım kurulumu, kazanan seçimi, geri alma, sıfırlama.
import {
  ROUNDS, TEAM_COUNT, DEFAULT_TITLE, matchId, getMatchTeams, setWinner, clearResult,
  countDependents, getChampion, hasResults, shuffle, updateTeams, resetResults,
} from './bracket.js';
import { createStore } from './store.js';

const MATCH_OFFSET = [0, 8, 12, 14];
const FINAL = ROUNDS.length - 1;
const UNDO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>';

const $ = (id) => document.getElementById(id);
const matchNo = (r, i) => MATCH_OFFSET[r] + i + 1;
const pad = (n) => String(n).padStart(2, '0');

let store = null;
let state = null;
let signedIn = false;
let activeRound = null; // seçili sekme; null = ilk veride otomatik seç
let formDirty = false; // admin formu düzenlerken gelen veri formu ezmesin
let busy = false;
let toastTimer;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toast(message, isError = false) {
  const t = $('toast');
  t.textContent = message;
  t.className = `adm-toast is-shown${isError ? ' adm-toast--error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-shown'), isError ? 6000 : 2400);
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

// ── Görünüm ─────────────────────────────────────────────────────────────────
function setView() {
  document.body.dataset.view = store === null ? 'loading' : signedIn ? 'app' : 'login';
}

function firstOpenRound(s) {
  if (!s) return 0;
  for (let r = 0; r < ROUNDS.length; r++) {
    for (let i = 0; i < ROUNDS[r].matches; i++) {
      const [a, b] = getMatchTeams(s, r, i);
      if (a !== null && b !== null && !(matchId(r, i) in s.winners)) return r;
    }
  }
  return FINAL;
}

function renderTabs() {
  const tabs = $('tabs');
  tabs.replaceChildren();
  ROUNDS.forEach((round, r) => {
    const tab = el('button', 'adm-tab', round.name);
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(r === activeRound));
    tab.setAttribute('aria-controls', `panel-${r}`);
    tab.addEventListener('click', () => {
      activeRound = r;
      render();
    });
    tabs.append(tab);
  });
}

function teamButton(s, r, i, side, teams, decided, winnerSide, playable) {
  const t = teams[side];
  const has = t !== null;
  const btn = el('button', 'adm-team');
  btn.type = 'button';
  btn.append(el('span', 'adm-team__seed', has ? pad(t + 1) : '—'));
  btn.append(el('span', 'adm-team__name', has ? s.teams[t] : '—'));
  btn.append(el('span', 'adm-team__result', decided && has ? (winnerSide === side ? 'KAZANDI' : 'ELENDİ') : ''));
  if (!has) btn.classList.add('adm-team--empty');
  else if (decided) btn.classList.add(winnerSide === side ? 'adm-team--won' : 'adm-team--lost');
  btn.disabled = busy || !playable;
  if (playable) {
    btn.setAttribute('aria-label', `${s.teams[t]} kazandı olarak işaretle`);
    btn.addEventListener('click', () => pickWinner(r, i, side));
  }
  return btn;
}

function renderPanel() {
  const panels = $('panels');
  panels.replaceChildren();
  if (!state) return;
  const r = activeRound;
  const round = ROUNDS[r];
  const section = el('section', 'adm-panel');
  section.id = `panel-${r}`;
  section.setAttribute('role', 'tabpanel');

  let decidedCount = 0;
  const grid = el('div', 'adm-matches');
  for (let i = 0; i < round.matches; i++) {
    const id = matchId(r, i);
    const teams = getMatchTeams(state, r, i);
    const side = state.winners[id];
    const decided = side === 0 || side === 1;
    const playable = teams[0] !== null && teams[1] !== null;
    if (decided) decidedCount++;

    const article = el('article', 'adm-match');
    article.dataset.state = decided ? 'decided' : playable ? 'open' : 'waiting';
    if (playable && !decided) article.classList.add('adm-match--ready');

    const head = el('header', 'adm-match__head');
    head.append(el('h3', '', `Maç ${pad(matchNo(r, i))}`));
    const status = el('span', 'adm-match__status', decided ? 'Tamamlandı' : playable ? 'Kazananı seçin' : 'Bekleniyor');
    if (!decided && !playable) status.classList.add('adm-match__status--muted');
    head.append(status);

    const list = el('div', 'adm-match__teams');
    [0, 1].forEach((s) => list.append(teamButton(state, r, i, s, teams, decided, side, playable)));
    article.append(head, list);

    if (decided) {
      const foot = el('footer', 'adm-match__foot');
      const undo = el('button', 'adm-undo');
      undo.type = 'button';
      undo.disabled = busy;
      undo.innerHTML = UNDO_ICON; // sabit ikon
      undo.append('Geri al');
      undo.addEventListener('click', () => undoMatch(r, i));
      foot.append(undo);
      article.append(foot);
    }
    grid.append(article);
  }

  const title = el('h2', 'adm-section-title', round.name);
  title.append(el('span', '', `${round.matches} maç · ${decidedCount} sonuç girildi`));
  section.append(title);

  const champ = r === FINAL ? getChampion(state) : null;
  if (champ !== null) {
    section.append(el('p', 'adm-banner adm-banner--inline', `Şampiyon: ${state.teams[champ]}. Canlı ekranda taçla gösteriliyor.`));
  }
  section.append(grid);
  panels.append(section);
}

function render() {
  if (activeRound === null && state) activeRound = firstOpenRound(state);
  if (activeRound === null) activeRound = 0;

  $('bracketArea').hidden = !state;
  renderTabs();
  renderPanel();

  const results = Boolean(state && hasResults(state));
  $('shuffleBtn').disabled = busy || results;
  $('shuffleBtn').title = results ? 'Kura sadece hiç sonuç girilmeden önce çekilebilir' : '';
  $('saveTeamsBtn').disabled = busy;
  $('saveTeamsBtn').textContent = state ? 'Takımları Kaydet' : 'Turnuvayı Başlat';
  $('resetResultsBtn').disabled = busy || !results;
  $('deleteBtn').disabled = busy || !state;
  if (!formDirty) fillForm(state);
}

// ── Takım formu ─────────────────────────────────────────────────────────────
function buildPairs() {
  const pairs = $('pairs');
  for (let m = 0; m < TEAM_COUNT / 2; m++) {
    const fs = el('fieldset', 'adm-pair');
    fs.append(el('legend', '', `Maç ${m + 1}`));
    const fields = el('div', 'adm-pair__fields');
    [0, 1].forEach((s) => {
      const i = m * 2 + s;
      const input = el('input');
      input.id = `team-${i}`;
      input.maxLength = 40;
      input.placeholder = `Takım ${i + 1}`;
      input.setAttribute('aria-label', `Maç ${m + 1}, ${s + 1}. takım`);
      input.addEventListener('input', markDirty);
      fields.append(input);
    });
    fs.append(fields);
    pairs.append(fs);
  }
  $('eventName').addEventListener('input', markDirty);
}

function markDirty() {
  formDirty = true;
  $('teamsHint').textContent = 'Kaydedilmemiş değişiklik var.';
}

function readForm() {
  return {
    names: Array.from({ length: TEAM_COUNT }, (_, i) => $(`team-${i}`).value),
    title: $('eventName').value,
  };
}

function fillForm(s) {
  for (let i = 0; i < TEAM_COUNT; i++) {
    const name = s?.teams[i] ?? '';
    $(`team-${i}`).value = name === `Takım ${i + 1}` ? '' : name; // varsayılan ad placeholder'da kalsın
  }
  $('eventName').value = s && s.title !== DEFAULT_TITLE ? s.title : '';
  formDirty = false;
  $('teamsHint').textContent = '';
}

// ── İşlemler ────────────────────────────────────────────────────────────────
async function save(next, message) {
  if (busy) return false;
  busy = true;
  render();
  try {
    await store.save(next);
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

function pickWinner(r, i, s) {
  if (!state) return;
  const current = state.winners[matchId(r, i)];
  if (current === s) return;
  if (current === 0 || current === 1) {
    const n = countDependents(state, r, i);
    if (n > 0 && !confirm(`Kazananı değiştirirsen sonraki turlardaki ${n} maç sonucu silinecek. Devam edilsin mi?`)) return;
  }
  const winner = state.teams[getMatchTeams(state, r, i)[s]];
  const message = r === FINAL ? `Şampiyon: ${winner}` : `${winner} kazandı, ${ROUNDS[r + 1].name}’e yükseldi`;
  save(setWinner(state, r, i, s), message);
}

function undoMatch(r, i) {
  if (!state) return;
  const n = countDependents(state, r, i);
  if (n > 0 && !confirm(`Bu sonuç ve ona bağlı sonraki turlardaki ${n} sonuç silinecek. Devam edilsin mi?`)) return;
  save(clearResult(state, r, i), 'Sonuç geri alındı');
}

async function saveTeams() {
  const { names, title } = readForm();
  const starting = !state;
  const ok = await save(updateTeams(state, names, title), starting ? 'Turnuva başladı, canlı ekran güncellendi' : 'Takımlar kaydedildi');
  if (ok) {
    formDirty = false;
    if (starting) activeRound = 0;
    render();
    if (starting) window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function drawLots() {
  const { names } = readForm();
  const filled = names.map((n, i) => n.trim() || `Takım ${i + 1}`);
  shuffle(filled).forEach((name, i) => {
    $(`team-${i}`).value = name;
  });
  markDirty();
  $('teamsHint').textContent = 'Kura çekildi. Uygunsa kaydet.';
}

function resetAllResults() {
  if (!state || !confirm('Tüm maç sonuçları silinecek, takımlar kalacak. Emin misin?')) return;
  activeRound = 0;
  save(resetResults(state), 'Sonuçlar sıfırlandı');
}

async function deleteTournament() {
  if (!state || !confirm('Turnuva tamamen silinecek (takımlar ve sonuçlar). Bu geri alınamaz. Emin misin?')) return;
  const ok = await save(null, 'Turnuva silindi');
  if (ok) {
    activeRound = null;
    fillForm(null);
  }
}

function showBanner(text, isError = false) {
  for (const id of ['modeBanner', 'loginBanner']) {
    const b = $(id);
    b.hidden = false;
    b.textContent = text;
    b.classList.toggle('adm-banner--error', isError);
  }
}

// ── Başlat ──────────────────────────────────────────────────────────────────
async function init() {
  buildPairs();
  $('shuffleBtn').addEventListener('click', drawLots);
  $('saveTeamsBtn').addEventListener('click', saveTeams);
  $('resetResultsBtn').addEventListener('click', resetAllResults);
  $('deleteBtn').addEventListener('click', deleteTournament);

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
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginError').textContent = '';
    $('loginBtn').disabled = true;
    try {
      await store.signIn($('username').value, $('password').value);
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
  setView();
}

init();
