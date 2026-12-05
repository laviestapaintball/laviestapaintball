// Admin paneli: giriş, takım listesi (ekle/çıkar), kazanan seçimi, geri alma, sıfırlama.
import {
  MIN_TEAMS, MAX_TEAMS, DEFAULT_TITLE, bracketSize, getRounds, matchId, matchNumber,
  getMatchTeams, getWinnerSide, isBye, setWinner, clearResult, countDependents,
  getChampion, hasResults, shuffle, updateTeams, resetResults,
} from './bracket.js';
import { createStore } from './store.js';

const DEFAULT_ROWS = 8;
const SIZE_LABEL = { 2: '2’lik', 4: '4’lük', 8: '8’lik', 16: '16’lık', 32: '32’lik', 64: '64’lük' };
const UNDO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>';
const REMOVE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');

let store = null;
let state = null;
let signedIn = false;
let activeRound = null; // seçili sekme; null = ilk veride otomatik seç
let formNames = []; // düzenlenen takım listesi
let formDirty = false; // admin formu düzenlerken gelen veri formu ezmesin
let structureChanged = false; // takım eklendi/çıkarıldı/kura çekildi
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
  const rounds = getRounds(s);
  for (let r = 0; r < rounds.length; r++) {
    for (let i = 0; i < rounds[r].matches; i++) {
      if (isBye(s, r, i)) continue;
      const [a, b] = getMatchTeams(s, r, i);
      if (a !== null && b !== null && !(matchId(r, i) in s.winners)) return r;
    }
  }
  return rounds.length - 1;
}

function renderTabs(rounds) {
  const tabs = $('tabs');
  tabs.replaceChildren();
  rounds.forEach((round, r) => {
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

function teamButton(r, i, side, teams, bye, winnerSide, playable) {
  const t = teams[side];
  const has = t !== null;
  const decided = winnerSide !== null;
  const btn = el('button', 'adm-team');
  btn.type = 'button';
  btn.append(el('span', 'adm-team__seed', has ? pad(t + 1) : '—'));
  btn.append(el('span', 'adm-team__name', has ? state.teams[t] : bye ? 'BAY' : '—'));
  btn.append(el('span', 'adm-team__result', decided && has && !bye ? (winnerSide === side ? 'KAZANDI' : 'ELENDİ') : ''));
  if (!has) btn.classList.add('adm-team--empty');
  else if (decided && !bye) btn.classList.add(winnerSide === side ? 'adm-team--won' : 'adm-team--lost');
  btn.disabled = busy || !playable;
  if (playable) {
    btn.setAttribute('aria-label', `${state.teams[t]} kazandı olarak işaretle`);
    btn.addEventListener('click', () => pickWinner(r, i, side));
  }
  return btn;
}

function renderPanel(rounds) {
  const panels = $('panels');
  panels.replaceChildren();
  const r = activeRound;
  const round = rounds[r];
  const section = el('section', 'adm-panel');
  section.id = `panel-${r}`;
  section.setAttribute('role', 'tabpanel');

  let decidedCount = 0;
  let playableCount = 0;
  const grid = el('div', 'adm-matches');
  for (let i = 0; i < round.matches; i++) {
    const teams = getMatchTeams(state, r, i);
    const bye = isBye(state, r, i);
    const winnerSide = getWinnerSide(state, r, i);
    const decided = !bye && winnerSide !== null;
    const playable = !bye && teams[0] !== null && teams[1] !== null;
    if (!bye) playableCount++;
    if (decided) decidedCount++;

    const article = el('article', 'adm-match');
    article.dataset.state = bye ? 'bye' : decided ? 'decided' : playable ? 'open' : 'waiting';
    if (playable && !decided) article.classList.add('adm-match--ready');
    if (bye) article.classList.add('adm-match--bye');

    const head = el('header', 'adm-match__head');
    head.append(el('h3', '', `Maç ${pad(matchNumber(state, r, i))}`));
    const statusText = bye ? 'BAY geçti' : decided ? 'Tamamlandı' : playable ? 'Kazananı seçin' : 'Bekleniyor';
    const status = el('span', 'adm-match__status', statusText);
    if (bye || (!decided && !playable)) status.classList.add('adm-match__status--muted');
    head.append(status);

    const list = el('div', 'adm-match__teams');
    [0, 1].forEach((s) => list.append(teamButton(r, i, s, teams, bye, winnerSide, playable)));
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
  const byes = round.matches - playableCount;
  title.append(el('span', '', `${playableCount} maç · ${decidedCount} sonuç girildi${byes ? ` · ${byes} BAY` : ''}`));
  section.append(title);

  const champ = r === rounds.length - 1 ? getChampion(state) : null;
  if (champ !== null) {
    section.append(el('p', 'adm-banner adm-banner--inline', `Şampiyon: ${state.teams[champ]}. Canlı ekranda taçla gösteriliyor.`));
  }
  section.append(grid);
  panels.append(section);
}

function render() {
  $('bracketArea').hidden = !state;
  if (state) {
    const rounds = getRounds(state);
    if (activeRound === null || activeRound >= rounds.length) activeRound = firstOpenRound(state);
    renderTabs(rounds);
    renderPanel(rounds);
  } else {
    $('tabs').replaceChildren();
    $('panels').replaceChildren();
  }

  const results = Boolean(state && hasResults(state));
  $('shuffleBtn').disabled = busy || results;
  $('shuffleBtn').title = results ? 'Kura sadece hiç sonuç girilmeden önce çekilebilir' : '';
  $('saveTeamsBtn').disabled = busy;
  $('saveTeamsBtn').textContent = state ? 'Takımları Kaydet' : 'Turnuvayı Başlat';
  $('resetResultsBtn').disabled = busy || !results;
  $('deleteBtn').disabled = busy || !state;
  if (!formDirty) fillForm(state);
}

// ── Takım listesi ───────────────────────────────────────────────────────────
function filledNames() {
  return formNames.map((n) => n.trim()).filter(Boolean);
}

function renderSummary() {
  const n = filledNames().length;
  const summary = $('teamSummary');
  summary.replaceChildren();
  if (n < MIN_TEAMS) {
    summary.append(el('strong', '', `${n} takım`), ` · en az ${MIN_TEAMS} takım gerekli`);
  } else {
    const size = bracketSize(n);
    const byes = size - n;
    summary.append(el('strong', '', `${n} takım`), ` · ${SIZE_LABEL[size]} tablo${byes ? ` · ${byes} takım BAY geçer` : ''}`);
  }
  $('addTeamBtn').disabled = busy || formNames.length >= MAX_TEAMS;
}

function renderTeamList(focusIndex = null) {
  const list = $('teamList');
  list.replaceChildren();
  formNames.forEach((name, i) => {
    const li = el('li', 'adm-teamrow');
    li.append(el('span', 'adm-teamrow__no', pad(i + 1)));
    const input = el('input');
    input.value = name;
    input.maxLength = 40;
    input.placeholder = 'Takım adı';
    input.setAttribute('aria-label', `${i + 1}. takım`);
    input.addEventListener('input', () => {
      formNames[i] = input.value;
      markDirty();
      renderSummary();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (i === formNames.length - 1) addTeam();
        else list.querySelectorAll('input')[i + 1]?.focus();
      }
    });
    const remove = el('button', 'adm-teamrow__remove');
    remove.type = 'button';
    remove.innerHTML = REMOVE_ICON; // sabit ikon
    remove.setAttribute('aria-label', `${i + 1}. takımı çıkar`);
    remove.disabled = busy || formNames.length <= MIN_TEAMS;
    remove.addEventListener('click', () => removeTeam(i));
    li.append(input, remove);
    list.append(li);
  });
  renderSummary();
  if (focusIndex !== null) list.querySelectorAll('input')[focusIndex]?.focus();
}

function addTeam() {
  if (formNames.length >= MAX_TEAMS) {
    toast(`En fazla ${MAX_TEAMS} takım eklenebilir`, true);
    return;
  }
  formNames.push('');
  structureChanged = true;
  markDirty();
  renderTeamList(formNames.length - 1);
}

function removeTeam(i) {
  if (formNames.length <= MIN_TEAMS) return;
  formNames.splice(i, 1);
  structureChanged = true;
  markDirty();
  renderTeamList();
}

function markDirty() {
  formDirty = true;
  $('teamsHint').textContent = 'Kaydedilmemiş değişiklik var.';
}

function fillForm(s) {
  formNames = s ? [...s.teams] : Array(DEFAULT_ROWS).fill('');
  $('eventName').value = s && s.title !== DEFAULT_TITLE ? s.title : '';
  formDirty = false;
  structureChanged = false;
  $('teamsHint').textContent = '';
  renderTeamList();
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
  const rounds = getRounds(state);
  const winner = state.teams[getMatchTeams(state, r, i)[s]];
  const message = r === rounds.length - 1 ? `Şampiyon: ${winner}` : `${winner} kazandı → ${rounds[r + 1].name}`;
  save(setWinner(state, r, i, s), message);
}

function undoMatch(r, i) {
  if (!state) return;
  const n = countDependents(state, r, i);
  if (n > 0 && !confirm(`Bu sonuç ve ona bağlı sonraki turlardaki ${n} sonuç silinecek. Devam edilsin mi?`)) return;
  save(clearResult(state, r, i), 'Sonuç geri alındı');
}

async function saveTeams() {
  const names = filledNames();
  if (names.length < MIN_TEAMS) {
    toast(`En az ${MIN_TEAMS} takım adı gir`, true);
    return;
  }
  const title = $('eventName').value;
  const starting = !state;
  let next = updateTeams(state, names, title);
  const pairingsChange = state && (names.length !== state.teams.length || structureChanged);
  if (pairingsChange && hasResults(state)) {
    const msg = `Takım listesi değişti (${state.teams.length} → ${names.length} takım). Eşleşmeler yeniden kurulacak ve girilen tüm maç sonuçları silinecek. Devam edilsin mi?`;
    if (!confirm(msg)) return;
    next = resetResults(next);
  }
  const message = starting ? 'Turnuva başladı, canlı ekran güncellendi' : pairingsChange ? 'Takımlar kaydedildi, tablo yeniden kuruldu' : 'Takımlar kaydedildi';
  formDirty = false; // kayıttan sonra form sunucudaki listeyle yenilensin
  const ok = await save(next, message);
  if (ok) {
    if (starting || pairingsChange) activeRound = null; // yeni tabloda açık ilk tura git
    fillForm(state);
    render();
    if (starting) window.scrollTo({ top: 0, behavior: 'smooth' });
  } else {
    formDirty = true;
  }
}

function drawLots() {
  const names = filledNames();
  if (names.length < MIN_TEAMS) {
    toast('Kura için en az 2 takım adı gir', true);
    return;
  }
  formNames = shuffle(names);
  structureChanged = true;
  markDirty();
  renderTeamList();
  $('teamsHint').textContent = 'Kura çekildi. Uygunsa kaydet.';
}

function resetAllResults() {
  if (!state || !confirm('Tüm maç sonuçları silinecek, takımlar kalacak. Emin misin?')) return;
  activeRound = null;
  save(resetResults(state), 'Sonuçlar sıfırlandı');
}

async function deleteTournament() {
  if (!state || !confirm('Turnuva tamamen silinecek (takımlar ve sonuçlar). Bu geri alınamaz. Emin misin?')) return;
  formDirty = false;
  const ok = await save(null, 'Turnuva silindi');
  if (ok) activeRound = null;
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
  fillForm(null);
  $('eventName').addEventListener('input', markDirty);
  $('addTeamBtn').addEventListener('click', addTeam);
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
