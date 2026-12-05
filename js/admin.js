// Admin paneli: giriş, takım listesi (ekle/çıkar), kazanan seçimi, geri alma, sıfırlama.
import {
  MIN_TEAMS, MAX_TEAMS, DEFAULT_TITLE, getStructure, getRounds, matchId, matchNumber,
  getMatchTeams, getByeTeam, getWinner, getWinnerSide, getResultKind, setWinner, clearResult,
  countDependents, getChampion, hasResults, shuffle, updateTeams, resetResults,
  isWithdrawn, setWithdrawn, countRestoreLoss,
} from './bracket.js?v=8';
import { createStore } from './store.js?v=8';

const DEFAULT_ROWS = 8;
// Firebase yazmayı önce bu telefonda uygular, sunucu onayı internet gelince gelir.
// Onay bu süreden uzun sürerse panel kilitli kalmasın.
const SLOW_SAVE_MS = 6000;
const SLOW_LOGIN_MS = 12000;
const UNDO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>';
const REMOVE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let store = null;
let state = null;
let signedIn = false;
let activeRound = null; // seçili sekme; null = ilk veride otomatik seç
// Düzenlenen takım listesi. from = satırın kayıtlı listedeki sırası (yeni satırsa null);
// kaydederken sıralar değiştiyse eşleşmeler de değişmiş demektir.
let formRows = [];
// Kura Çek'ten sonra satırların tablodaki sırası (kaydedilene kadar). Liste sırası, yani
// takım numaraları, kurayla değişmez.
let drawOrder = null;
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
  const rounds = getRounds(s);
  for (let r = 0; r < rounds.length; r++) {
    for (let i = 0; i < rounds[r].matches; i++) {
      const [a, b] = getMatchTeams(s, r, i);
      if (a !== null && b !== null && getWinnerSide(s, r, i) === null) return r;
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

function teamButton(r, i, side, teams, winnerSide, playable, kind) {
  const t = teams[side];
  const has = t !== null;
  const decided = winnerSide !== null && playable;
  // Çekilmeden önce oynanmış maçta takım normal görünür; sonraki maçlarında üstü çizili.
  const out = has && kind !== 'played' && isWithdrawn(state, t);
  const won = decided && winnerSide === side;
  const btn = el('button', 'adm-team');
  btn.type = 'button';
  btn.append(el('span', 'adm-team__seed', has ? pad(t + 1) : '—'));
  btn.append(el('span', 'adm-team__name', has ? state.teams[t] : '—'));
  let result = '';
  if (out) result = 'ÇEKİLDİ';
  else if (decided && has) result = won ? (kind === 'walkover' ? 'HÜKMEN' : 'KAZANDI') : 'ELENDİ';
  btn.append(el('span', 'adm-team__result', result));
  if (!has) btn.classList.add('adm-team--empty');
  else if (out) btn.classList.add('adm-team--lost');
  else if (decided) btn.classList.add(won ? 'adm-team--won' : 'adm-team--lost');
  playable = playable && kind !== 'walkover'; // hükmen maç tıklanmaz
  btn.disabled = busy || !playable;
  if (playable) {
    btn.setAttribute('aria-label', `${state.teams[t]} kazandı olarak işaretle`);
    btn.addEventListener('click', () => pickWinner(r, i, side));
  }
  return btn;
}

/** Turda takım sayısı tekse: rakipsiz geçen takımın kartı (tıklanmaz). */
function byeCard(r, rounds) {
  const team = getByeTeam(state, r);
  const out = isWithdrawn(state, team);
  const article = el('article', 'adm-match adm-match--bye');
  article.dataset.state = 'bye';
  const head = el('header', 'adm-match__head');
  head.append(el('h3', '', 'BAY'));
  head.append(el('span', 'adm-match__status adm-match__status--muted', team === null ? 'Bekleniyor' : out ? 'Takım çekildi' : 'Rakipsiz geçti'));
  const list = el('div', 'adm-match__teams');
  const row = (seed, name, cls, result = '') => {
    const div = el('div', `adm-team adm-team--static${cls}`);
    div.append(el('span', 'adm-team__seed', seed), el('span', 'adm-team__name', name), el('span', 'adm-team__result', result));
    return div;
  };
  list.append(
    team === null
      ? row('—', 'Önceki maç bekleniyor', ' adm-team--empty')
      : row(pad(team + 1), state.teams[team], out ? ' adm-team--lost' : '', out ? 'ÇEKİLDİ' : ''),
    row('', r + 1 === rounds.length - 1 ? `Doğrudan finale geçer (Maç ${pad(matchNumber(state, r + 1, 0))})` : `Sonraki maçı: Maç ${pad(matchNumber(state, r + 1, 0))}`, ' adm-team--empty'),
  );
  article.append(head, list);
  return article;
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
  const grid = el('div', 'adm-matches');
  for (let i = 0; i < round.matches; i++) {
    const teams = getMatchTeams(state, r, i);
    const winnerSide = getWinnerSide(state, r, i);
    const kind = getResultKind(state, r, i);
    const playable = teams[0] !== null && teams[1] !== null;
    const decided = playable && winnerSide !== null;
    if (decided) decidedCount++;

    const article = el('article', 'adm-match');
    article.dataset.state = decided ? 'decided' : playable ? 'open' : 'waiting';
    if (playable && !decided) article.classList.add('adm-match--ready');

    const head = el('header', 'adm-match__head');
    head.append(el('h3', '', `Maç ${pad(matchNumber(state, r, i))}`));
    const statusText = kind === 'walkover' ? 'Hükmen (rakip çekildi)' : decided ? 'Tamamlandı' : playable ? 'Kazananı seçin' : 'Bekleniyor';
    const status = el('span', 'adm-match__status', statusText);
    if (kind === 'walkover' || (!decided && !playable)) status.classList.add('adm-match__status--muted');
    head.append(status);

    const list = el('div', 'adm-match__teams');
    [0, 1].forEach((s) => list.append(teamButton(r, i, s, teams, winnerSide, playable, kind)));
    article.append(head, list);

    if (decided && kind === 'played') {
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
  if (round.hasBye) grid.append(byeCard(r, rounds));

  const title = el('h2', 'adm-section-title', round.name);
  title.append(el('span', '', `${round.matches} maç · ${decidedCount} sonuç girildi${round.hasBye ? ' · 1 BAY' : ''}`));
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
/** Kayıtlı turnuvada çekildi olarak işaretlenmiş takımın satırı mı? */
function isOutRow(row) {
  return Boolean(state) && row.from !== null && isWithdrawn(state, row.from);
}

/** Turnuva başladı mı (en az bir maç sonucu girildi)? Başladıysa × takımı siler değil, çeker. */
function tournamentStarted() {
  return Boolean(state) && hasResults(state);
}

/** Adı girilmiş satırlar (boş satırlar sayılmaz). Satır nesnelerinin kendisi döner. */
function filledRows() {
  return formRows.filter((row) => row.name.trim());
}

const nameOf = (row) => row.name.trim();
const nameKey = (name) => name.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');

/** Birden fazla satırda geçen takım adları. */
function duplicateNames(rows) {
  const seen = new Map();
  for (const row of rows) seen.set(nameKey(row.name), (seen.get(nameKey(row.name)) ?? 0) + 1);
  return rows.filter((row) => seen.get(nameKey(row.name)) > 1).map(nameOf);
}

/**
 * Satırların tablodaki sırası: yeni kura varsa o, yoksa kayıtlı kura (silinen takımlar çıkar,
 * yeni eklenenler sona girer), turnuva yoksa liste sırası.
 */
function slotOrder(rows) {
  let base = rows;
  if (drawOrder) {
    base = drawOrder;
  } else if (state) {
    const byTeam = new Map(formRows.filter((row) => row.from !== null).map((row) => [row.from, row]));
    base = state.draw.map((team) => byTeam.get(team));
  }
  const order = base.filter((row) => row && rows.includes(row));
  rows.forEach((row) => {
    if (!order.includes(row)) order.push(row);
  });
  return order;
}

function renderSummary() {
  const rows = filledRows();
  const n = rows.length;
  const summary = $('teamSummary');
  summary.replaceChildren();
  if (n < MIN_TEAMS) {
    summary.append(el('strong', '', `${n} takım`), ` · en az ${MIN_TEAMS} takım gerekli`);
  } else {
    const { rounds } = getStructure(n);
    let text = ` · ${rounds.length} tur · ${n - 1} maç`;
    if (n % 2 === 1) text += ` · ilk turda BAY: ${nameOf(slotOrder(rows)[n - 1])}`;
    else if (rounds.some((round) => round.bye)) text += ' · tek sayıda takım kalan turlarda 1 takım BAY geçer';
    const outCount = rows.filter(isOutRow).length;
    if (outCount) text += ` · ${outCount} takım çekildi`;
    summary.append(el('strong', '', `${n} takım`), text);
  }
  const dupes = new Set(duplicateNames(rows).map(nameKey));
  $('teamList').querySelectorAll('input').forEach((input, i) => {
    input.classList.toggle('is-duplicate', dupes.has(nameKey(formRows[i].name)));
  });
  $('addTeamBtn').disabled = busy || formRows.length >= MAX_TEAMS;
}

function renderTeamList(focusIndex = null) {
  const list = $('teamList');
  list.replaceChildren();
  formRows.forEach((row, i) => {
    const li = el('li', 'adm-teamrow');
    li.append(el('span', 'adm-teamrow__no', pad(i + 1)));
    const input = el('input');
    input.value = row.name;
    input.maxLength = 40;
    input.placeholder = 'Takım adı';
    input.setAttribute('aria-label', `${i + 1}. takım`);
    input.addEventListener('input', () => {
      formRows[i].name = input.value;
      markDirty();
      renderSummary();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (i === formRows.length - 1) addTeam();
        else list.querySelectorAll('input')[i + 1]?.focus();
      }
    });
    if (isOutRow(row)) {
      // Çekilen takım: × yerine "Çekildi" etiketi; dokununca geri alma sorulur.
      li.classList.add('adm-teamrow--out');
      const restore = el('button', 'adm-teamrow__restore');
      restore.type = 'button';
      restore.innerHTML = UNDO_ICON; // sabit ikon
      restore.prepend(el('span', '', 'Çekildi'));
      restore.title = 'Geri al: takım turnuvaya dönsün';
      restore.setAttribute('aria-label', `${row.name.trim()} çekildi. Geri al`);
      restore.disabled = busy;
      restore.addEventListener('click', () => restoreTeam(row));
      li.append(input, restore);
    } else {
      const remove = el('button', 'adm-teamrow__remove');
      remove.type = 'button';
      remove.innerHTML = REMOVE_ICON; // sabit ikon
      remove.setAttribute('aria-label', `${i + 1}. takımı çıkar`);
      remove.disabled = busy || (formRows.length <= MIN_TEAMS && !(tournamentStarted() && row.from !== null));
      remove.addEventListener('click', () => removeTeam(i));
      li.append(input, remove);
    }
    list.append(li);
  });
  renderSummary();
  if (focusIndex !== null) list.querySelectorAll('input')[focusIndex]?.focus();
}

function addTeam() {
  if (formRows.length >= MAX_TEAMS) {
    toast(`En fazla ${MAX_TEAMS} takım eklenebilir`, true);
    return;
  }
  formRows.push({ name: '', from: null });
  markDirty();
  renderTeamList(formRows.length - 1);
}

function removeTeam(i) {
  const row = formRows[i];
  // Turnuva ortasında kayıtlı bir takımı silmek tabloyu bozar: takım "çekildi" sayılır.
  if (tournamentStarted() && row.from !== null) {
    withdrawTeam(row);
    return;
  }
  if (formRows.length <= MIN_TEAMS) return;
  formRows.splice(i, 1);
  markDirty();
  renderTeamList();
}

/** Takımın oynanmış bir maçta elenip elenmediği. */
function isEliminated(team) {
  const { rounds } = getStructure(state.teams.length);
  return rounds.some((round, r) => round.matches.some((_, i) => {
    const teams = getMatchTeams(state, r, i);
    return teams.includes(team) && getResultKind(state, r, i) === 'played' && getWinner(state, r, i) !== team;
  }));
}

async function withdrawTeam(row) {
  const team = row.from;
  const name = state.teams[team];
  if (getChampion(state) !== null) {
    toast('Turnuva bitti, takım çekilemez. Tablodan silmek için önce sonuçları sıfırla.', true);
    return;
  }
  if (isEliminated(team)) {
    toast(`${name} zaten elendi, çekmeye gerek yok. Tablodan tamamen silmek için önce sonuçları sıfırla.`, true);
    return;
  }
  const stillIn = state.teams.filter((_, t) => t !== team && !isWithdrawn(state, t) && !isEliminated(t)).length;
  if (stillIn === 0) {
    toast('Turnuvada oynayan başka takım kalmıyor, bu takım çekilemez.', true);
    return;
  }
  const ok = confirm(`${name} turnuvadan çekilsin mi?\n\nTablo bozulmaz: ${name} oynayacağı maçlarda hükmen kaybeder, rakibi maçı oynamadan bir üst tura geçer (BAY gibi). Girilmiş sonuçlar silinmez. İstersen sonra geri alabilirsin.`);
  if (!ok) return;
  const saved = await save(setWithdrawn(state, team, true), `${name} çekildi, rakibi hükmen geçer`);
  if (saved) renderTeamList();
}

async function restoreTeam(row) {
  const team = row.from;
  const name = state.teams[team];
  const loss = countRestoreLoss(state, team);
  const extra = loss ? ` Hükmen sonuçlara bağlı ${loss} maç sonucu silinecek.` : '';
  if (!confirm(`${name} turnuvaya geri dönsün mü? Hükmen verilen maçları tekrar oynanacak.${extra}`)) return;
  const saved = await save(setWithdrawn(state, team, false), `${name} turnuvaya geri döndü`);
  if (saved) renderTeamList();
}

function markDirty() {
  formDirty = true;
  $('teamsHint').textContent = 'Kaydedilmemiş değişiklik var.';
}

function fillForm(s) {
  formRows = s
    ? s.teams.map((name, i) => ({ name, from: i }))
    : Array.from({ length: DEFAULT_ROWS }, () => ({ name: '', from: null }));
  $('eventName').value = s && s.title !== DEFAULT_TITLE ? s.title : '';
  formDirty = false;
  drawOrder = null;
  $('teamsHint').textContent = '';
  renderTeamList();
}

// ── İşlemler ────────────────────────────────────────────────────────────────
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

function pickWinner(r, i, s) {
  if (!state) return;
  const current = state.winners[matchId(r, i)];
  if (current === s) return;
  if (current === 0 || current === 1) {
    const n = countDependents(state, r, i);
    if (n > 0 && !confirm(`Kazananı değiştirirsen sonraki turlardaki ${n} maç sonucu silinecek. Devam edilsin mi?`)) return;
  }
  const rounds = getRounds(state);
  const team = getMatchTeams(state, r, i)[s];
  const winner = state.teams[team];
  const next = setWinner(state, r, i, s);
  let message = `Şampiyon: ${winner}`;
  if (r < rounds.length - 1) {
    const bye = getByeTeam(next, r + 1) === team;
    message = bye ? `${winner} kazandı → ${rounds[r + 1].name} (BAY, rakipsiz geçer)` : `${winner} kazandı → ${rounds[r + 1].name}`;
  }
  save(next, message);
}

function undoMatch(r, i) {
  if (!state) return;
  const n = countDependents(state, r, i);
  if (n > 0 && !confirm(`Bu sonuç ve ona bağlı sonraki turlardaki ${n} sonuç silinecek. Devam edilsin mi?`)) return;
  save(clearResult(state, r, i), 'Sonuç geri alındı');
}

async function saveTeams() {
  const rows = filledRows();
  const names = rows.map(nameOf);
  if (names.length < MIN_TEAMS) {
    toast(`En az ${MIN_TEAMS} takım adı gir`, true);
    return;
  }
  if (names.length > MAX_TEAMS) {
    toast(`En fazla ${MAX_TEAMS} takım olabilir`, true);
    return;
  }
  const dupes = [...new Map(duplicateNames(rows).map((name) => [nameKey(name), name])).values()];
  if (dupes.length) {
    toast(`Aynı isimde birden fazla takım var: ${dupes.join(', ')}`, true);
    return;
  }
  const title = $('eventName').value;
  const starting = !state;
  // draw[k] = tablonun k. yerindeki takımın numarası.
  const draw = slotOrder(rows).map((row) => rows.indexOf(row));
  const withdrawn = rows.map((row, i) => (isOutRow(row) ? i : -1)).filter((i) => i >= 0);
  let next = updateTeams(state, names, title, draw, withdrawn);
  // Tablodaki herhangi bir yerde başka takım varsa (ekleme/çıkarma/kura) eşleşmeler değişmiştir.
  const pairingsChange = Boolean(state) && (names.length !== state.teams.length || draw.some((team, k) => rows[team].from !== state.draw[k]));
  if (pairingsChange && hasResults(state)) {
    const what = names.length !== state.teams.length ? `Takım sayısı değişti (${state.teams.length} → ${names.length})` : 'Eşleşmeler değişti';
    const msg = `${what}. Tablo yeniden kurulacak ve girilen tüm maç sonuçları silinecek. Devam edilsin mi?`;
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

/** Kura: takım numaraları (liste sırası) aynı kalır, sadece kimin kimle oynayacağı değişir. */
function drawLots() {
  const rows = filledRows();
  if (rows.length < MIN_TEAMS) {
    toast('Kura için en az 2 takım adı gir', true);
    return;
  }
  drawOrder = shuffle(rows);
  markDirty();
  renderSummary();
  const order = slotOrder(rows);
  const label = (row) => `${pad(rows.indexOf(row) + 1)} ${nameOf(row)}`;
  const pairs = [];
  for (let k = 0; k + 1 < order.length; k += 2) pairs.push(`${label(order[k])} – ${label(order[k + 1])}`);
  if (order.length % 2 === 1) pairs.push(`BAY: ${label(order[order.length - 1])}`);
  $('teamsHint').textContent = `Kura çekildi, kaydedince geçerli olur. İlk tur: ${pairs.join(' · ')}`;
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
    b.dataset.kind = isError ? 'error' : 'info';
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
  setView();
}

init();
