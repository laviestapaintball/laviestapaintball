// Turnuva mantığı (Format 3): turlar elle kurulur, sistem her tur için eşleşme önerir.
// Saf fonksiyonlar; DOM veya Firebase bilgisi yok (tests/bracket.test.js ile test edilir).
//
// Durum (State):
//   { format: 3, title, teams: string[], withdrawn: number[],
//     rounds: [{ matches: [[a, b], ...], bye: number|null }],   // kurulmuş turlar
//     winners: { "tur-maç": 0|1 }, walkovers: { "tur-maç": true }, updatedAt }
//
// • Takım numarası sabittir: teams[i] her zaman (i+1). takımdır.
// • Turlar sırayla kurulur. Bir tur bitince admin sonraki turu kurar: sistem kalan takımları
//   sırayla eşleştirmeyi önerir; admin takımların yerini değiştirebilir, BAY'ı kime vereceğini
//   seçebilir, elenmiş bir takımı geri alabilir.
// • Turdaki takım sayısı tekse tam 1 BAY olur (o takım oynamadan bir sonraki tura geçer).
// • Çekilen takım (withdrawn) sonraki turlara alınmaz. Oynanmamış maçındaysa admin ya rakibine
//   yeni bir eşleşme kurar ya da rakibini hükmen geçirir (walkover). Hiçbir şey kendiliğinden olmaz.
// • Sonuçlar sadece son turda değiştirilebilir; önceki bir turu düzeltmek için önce son tur geri alınır.

import * as legacy from './legacy2.js?v=10';

export const FORMAT = 3;
export const DEFAULT_TITLE = 'Turnuva Tablosu';
export const MIN_TEAMS = 2;
export const MAX_TEAMS = 64;
export const MAX_NAME = 40;

export function matchId(round, index) {
  return `${round}-${index}`;
}

export function roundName(entrants, round) {
  if (entrants <= 2) return 'Final';
  if (entrants <= 4) return 'Yarı Final';
  if (entrants <= 8) return 'Çeyrek Final';
  if (round === 0) return 'Başlangıç';
  if (entrants <= 16) return 'Son 16';
  if (entrants <= 32) return 'Son 32';
  return 'Son 64';
}

const now = () => Date.now();
const allTeams = (state) => state.teams.map((_, t) => t);
const hasValue = (t) => t !== null && t !== undefined;

// ── Okuma ───────────────────────────────────────────────────────────────────
export function isWithdrawn(state, team) {
  return hasValue(team) && state.withdrawn.includes(team);
}

export function isStarted(state) {
  return state.rounds.length > 0;
}

export function lastRound(state) {
  return state.rounds.length - 1;
}

/** Turdaki takım sayısı (maçlardaki takımlar + BAY). */
export function roundEntrants(round) {
  return round.matches.length * 2 + (round.bye !== null ? 1 : 0);
}

export function getRoundName(state, r) {
  const round = state.rounds[r];
  return round ? roundName(roundEntrants(round), r) : '';
}

/** Takım indeksleri [üst, alt]; tur/maç yoksa [null, null]. */
export function getMatchTeams(state, round, index) {
  const match = state.rounds[round]?.matches[index];
  return match ? [match[0], match[1]] : [null, null];
}

/** Bu turda BAY geçen takım (yoksa null). */
export function getByeTeam(state, round) {
  return state.rounds[round]?.bye ?? null;
}

/** Girilmiş kazanan taraf (0/1) veya null. */
export function getWinnerSide(state, round, index) {
  const side = state.winners[matchId(round, index)];
  return side === 0 || side === 1 ? side : null;
}

/** Maçı kazanan takımın indeksi veya null. */
export function getWinner(state, round, index) {
  const side = getWinnerSide(state, round, index);
  return side === null ? null : getMatchTeams(state, round, index)[side];
}

/** Maç oynanmadan, rakip çekildiği için mi kazanıldı? */
export function isWalkover(state, round, index) {
  return getWinnerSide(state, round, index) !== null && state.walkovers[matchId(round, index)] === true;
}

/** Turdaki bütün maçların sonucu girildi mi? */
export function roundComplete(state, r) {
  const round = state.rounds[r];
  return Boolean(round) && round.matches.every((_, i) => getWinnerSide(state, r, i) !== null);
}

/** Maç numarası: kurulmuş turlar boyunca 1'den başlayarak (BAY numaralanmaz). */
export function matchNumber(state, round, index) {
  let n = index + 1;
  for (let r = 0; r < round; r++) n += state.rounds[r].matches.length;
  return n;
}

/** Herhangi bir turda yer almış takımlar. */
function placedSet(state) {
  const set = new Set();
  for (const round of state.rounds) {
    round.matches.forEach((m) => m.forEach((t) => set.add(t)));
    if (round.bye !== null) set.add(round.bye);
  }
  return set;
}

export function isPlaced(state, team) {
  return placedSet(state).has(team);
}

/** Hiçbir tura yerleşmemiş takımlar (turnuva başladıktan sonra eklenenler). */
export function unplacedTeams(state) {
  if (!isStarted(state)) return [];
  const placed = placedSet(state);
  return allTeams(state).filter((t) => !placed.has(t));
}

/** Turdan çıkan takımlar, sonraki tur için önerilen sırayla: önce BAY geçen, sonra kazananlar. */
export function advancingTeams(state, r) {
  const round = state.rounds[r];
  if (!round) return [];
  const list = round.bye !== null ? [round.bye] : [];
  round.matches.forEach((_, i) => {
    const winner = getWinner(state, r, i);
    if (winner !== null) list.push(winner);
  });
  return list;
}

/** Hâlâ turnuvada olan (elenmemiş, çekilmemiş) takımlar. */
export function aliveTeams(state) {
  if (!isStarted(state)) return allTeams(state).filter((t) => !isWithdrawn(state, t));
  const L = lastRound(state);
  const round = state.rounds[L];
  const alive = new Set();
  if (round.bye !== null) alive.add(round.bye);
  round.matches.forEach((match, i) => {
    const side = getWinnerSide(state, L, i);
    if (side === null) match.forEach((t) => alive.add(t));
    else alive.add(match[side]);
  });
  unplacedTeams(state).forEach((t) => alive.add(t));
  return allTeams(state).filter((t) => alive.has(t) && !isWithdrawn(state, t));
}

/** Kaybedip elenmiş, çekilmemiş takımlar (geri alınabilirler). */
export function eliminatedTeams(state) {
  if (!isStarted(state)) return [];
  const alive = new Set(aliveTeams(state));
  const placed = placedSet(state);
  return allTeams(state).filter((t) => placed.has(t) && !alive.has(t) && !isWithdrawn(state, t));
}

/** Şampiyon: son tur tek maçlık final (BAY yok) ve sonucu girildi. */
export function getChampion(state) {
  if (!isStarted(state)) return null;
  const L = lastRound(state);
  const round = state.rounds[L];
  if (round.matches.length !== 1 || round.bye !== null) return null;
  return getWinner(state, L, 0);
}

export function hasResults(state) {
  return Object.keys(state.winners).length > 0;
}

/**
 * Takımın durumu: 'waiting' (turnuva başlamadı), 'playing' (son turda maçı var), 'bye',
 * 'advanced' (son turda kazandı), 'eliminated', 'withdrawn', 'new' (sonradan eklendi), 'champion'.
 */
export function teamStatus(state, team) {
  if (isWithdrawn(state, team)) return 'withdrawn';
  if (!isStarted(state)) return 'waiting';
  if (getChampion(state) === team) return 'champion';
  const L = lastRound(state);
  const round = state.rounds[L];
  if (round.bye === team) return 'bye';
  for (let i = 0; i < round.matches.length; i++) {
    if (!round.matches[i].includes(team)) continue;
    const winner = getWinner(state, L, i);
    if (winner === null) return 'playing';
    return winner === team ? 'advanced' : 'eliminated';
  }
  return isPlaced(state, team) ? 'eliminated' : 'new';
}

// ── Eşleşme önerisi ─────────────────────────────────────────────────────────
/** Daha önce BAY geçmiş takımlar. */
export function byeHistory(state) {
  return new Set(state.rounds.map((round) => round.bye).filter((t) => t !== null));
}

/**
 * Takımları sırayla ikişer eşleştirir. Sayı tekse BAY'ı daha önce BAY geçmemiş son takım alır.
 * @returns {{ pairs: number[][], bye: number|null }}
 */
export function suggestPairs(entrants, hadBye = new Set()) {
  const list = [...entrants];
  let bye = null;
  if (list.length % 2 === 1) {
    let k = list.length - 1;
    while (k > 0 && hadBye.has(list[k])) k--;
    if (hadBye.has(list[k])) k = list.length - 1;
    bye = list.splice(k, 1)[0];
  }
  const pairs = [];
  for (let j = 0; j + 1 < list.length; j += 2) pairs.push([list[j], list[j + 1]]);
  return { pairs, bye };
}

/** Sonraki turun girmesi gereken takımlar (önerilen sırayla). */
export function nextRoundEntrants(state) {
  if (!isStarted(state)) return allTeams(state).filter((t) => !isWithdrawn(state, t));
  return [...advancingTeams(state, lastRound(state)), ...unplacedTeams(state)].filter((t) => !isWithdrawn(state, t));
}

/** Sonraki tur kurulabilir mi? (Son tur bitmiş, şampiyon yok, eşleşecek en az 2 takım var.) */
export function canStartNextRound(state) {
  if (getChampion(state) !== null) return false;
  if (isStarted(state) && !roundComplete(state, lastRound(state))) return false;
  return nextRoundEntrants(state).length + eliminatedTeams(state).length >= 2;
}

export function suggestNextRound(state) {
  return suggestPairs(nextRoundEntrants(state), byeHistory(state));
}

/** Son turda henüz oynanmamış takımlar (BAY dahil, çekilenler hariç): düzenlemede yeniden eşleşirler. */
export function openEntrants(state) {
  const L = lastRound(state);
  const round = state.rounds[L];
  if (!round) return [];
  const list = round.bye !== null ? [round.bye] : [];
  round.matches.forEach((match, i) => {
    if (getWinnerSide(state, L, i) === null) list.push(...match);
  });
  return list.filter((t) => !isWithdrawn(state, t));
}

/** Son turun oynanmamış kısmının şu anki eşleşmesi (düzenleme ekranı bununla açılır). */
export function currentOpenPairs(state) {
  const L = lastRound(state);
  const round = state.rounds[L];
  if (!round) return { pairs: [], bye: null };
  const pairs = round.matches.filter((_, i) => getWinnerSide(state, L, i) === null).map(([a, b]) => [a, b]);
  return { pairs, bye: round.bye };
}

// ── Doğrulama (hata metni veya null) ────────────────────────────────────────
const nameList = (state, list) => list.map((t) => state.teams[t]).join(', ');

function checkShape(state, pairs, bye, allowNoMatch) {
  if (!Array.isArray(pairs) || (pairs.length === 0 && !allowNoMatch)) return 'En az bir maç gerekli';
  if (pairs.some((p) => !Array.isArray(p) || p.length !== 2)) return 'Her maçta iki takım olmalı';
  const entrants = [...pairs.flat(), ...(hasValue(bye) ? [bye] : [])];
  const seen = new Set();
  for (const t of entrants) {
    if (!Number.isInteger(t) || t < 0 || t >= state.teams.length) return 'Geçersiz takım';
    if (seen.has(t)) return `${state.teams[t]} iki kez yer alıyor`;
    if (isWithdrawn(state, t)) return `${state.teams[t]} çekildi, eşleştirilemez`;
    seen.add(t);
  }
  const odd = entrants.length % 2 === 1;
  if (odd && !hasValue(bye)) return 'Takım sayısı tek: bir takıma BAY verilmeli';
  if (!odd && hasValue(bye)) return 'Takım sayısı çift: BAY olmamalı';
  return null;
}

/** Yeni tur (ilk tur dahil) için kontrol. */
export function validateNewRound(state, pairs, bye) {
  if (getChampion(state) !== null) return 'Turnuva bitti';
  if (isStarted(state) && !roundComplete(state, lastRound(state))) return 'Önce bu turun bütün maçlarının sonucunu gir';
  const shape = checkShape(state, pairs, bye, false);
  if (shape) return shape;
  const entrants = [...pairs.flat(), ...(hasValue(bye) ? [bye] : [])];
  const set = new Set(entrants);
  const missing = nextRoundEntrants(state).filter((t) => !set.has(t));
  if (missing.length) return `${nameList(state, missing)} eşleşmede yok`;
  const allowed = new Set([...nextRoundEntrants(state), ...eliminatedTeams(state)]);
  const extra = entrants.filter((t) => !allowed.has(t));
  if (extra.length) return `${nameList(state, extra)} bu tura alınamaz`;
  return null;
}

/** Son turun oynanmamış kısmını yeniden eşleştirme için kontrol. */
export function validateEdit(state, pairs, bye) {
  if (!isStarted(state)) return 'Turnuva başlamadı';
  const L = lastRound(state);
  const round = state.rounds[L];
  const played = round.matches.filter((_, i) => getWinnerSide(state, L, i) !== null);
  const shape = checkShape(state, pairs, bye, played.length > 0);
  if (shape) return shape;
  const entrants = [...pairs.flat(), ...(hasValue(bye) ? [bye] : [])];
  const playedTeams = new Set(played.flat());
  const again = entrants.filter((t) => playedTeams.has(t));
  if (again.length) return `${nameList(state, again)} bu turda zaten oynadı`;
  const set = new Set(entrants);
  const missing = openEntrants(state).filter((t) => !set.has(t));
  if (missing.length) return `${nameList(state, missing)} eşleşmede yok`;
  const allowed = new Set([...openEntrants(state), ...eliminatedTeams(state), ...unplacedTeams(state)]);
  const extra = entrants.filter((t) => !allowed.has(t));
  if (extra.length) return `${nameList(state, extra)} bu tura alınamaz`;
  return null;
}

// ── Değiştirme (hepsi yeni state döndürür) ──────────────────────────────────
function cleanName(name, i) {
  const s = typeof name === 'string' ? name.trim().slice(0, MAX_NAME) : '';
  return s || `Takım ${i + 1}`;
}

function cleanTitle(title) {
  const s = typeof title === 'string' ? title.trim() : '';
  return s || DEFAULT_TITLE;
}

export function createTournament(names = [], title) {
  const list = Array.isArray(names) ? names.slice(0, MAX_TEAMS) : [];
  return {
    format: FORMAT,
    title: cleanTitle(title),
    teams: list.map((name, i) => cleanName(name, i)),
    withdrawn: [],
    rounds: [],
    winners: {},
    walkovers: {},
    updatedAt: now(),
  };
}

export function setTitle(state, title) {
  return { ...state, title: cleanTitle(title), updatedAt: now() };
}

export function addTeam(state, name) {
  if (state.teams.length >= MAX_TEAMS) throw new Error(`En fazla ${MAX_TEAMS} takım olabilir`);
  return { ...state, teams: [...state.teams, cleanName(name, state.teams.length)], updatedAt: now() };
}

export function renameTeam(state, team, name) {
  const teams = [...state.teams];
  teams[team] = cleanName(name, team);
  return { ...state, teams, updatedAt: now() };
}

/** Hiç oynamamış takımı listeden siler (sonraki numaralar bir kayar). Oynamış takım silinemez. */
export function removeTeam(state, team) {
  if (isPlaced(state, team)) throw new Error('Bu takım maça çıktı; silinemez, çekildi olarak işaretlenebilir');
  const shift = (t) => (t > team ? t - 1 : t);
  return {
    ...state,
    teams: state.teams.filter((_, t) => t !== team),
    withdrawn: state.withdrawn.filter((t) => t !== team).map(shift),
    rounds: state.rounds.map((round) => ({
      matches: round.matches.map((m) => m.map(shift)),
      bye: round.bye === null ? null : shift(round.bye),
    })),
    updatedAt: now(),
  };
}

/** Takımı çekildi olarak işaretler ya da geri alır. Hiçbir sonucu kendiliğinden değiştirmez. */
export function setWithdrawn(state, team, on) {
  if (!Number.isInteger(team) || team < 0 || team >= state.teams.length) throw new Error('Geçersiz takım');
  const set = new Set(state.withdrawn);
  if (on) set.add(team);
  else set.delete(team);
  return { ...state, withdrawn: [...set].sort((a, b) => a - b), updatedAt: now() };
}

/** Yeni tur kurar (ilk tur dahil). */
export function startRound(state, pairs, bye = null) {
  const error = validateNewRound(state, pairs, bye);
  if (error) throw new Error(error);
  const round = { matches: pairs.map(([a, b]) => [a, b]), bye: hasValue(bye) ? bye : null };
  return { ...state, rounds: [...state.rounds, round], updatedAt: now() };
}

/**
 * Son turun oynanmamış maçlarını yeniden eşleştirir. Sonucu girilmiş maçlar yerinde kalır;
 * boşalan yerlere yeni eşleşmeler sırayla girer, artanlar sona eklenir.
 */
export function editLastRound(state, pairs, bye = null) {
  const error = validateEdit(state, pairs, bye);
  if (error) throw new Error(error);
  const L = lastRound(state);
  const old = state.rounds[L];
  const queue = pairs.map(([a, b]) => [a, b]);
  const matches = [];
  const moved = new Map(); // sonucu olan maçın eski sırası → yeni sırası
  old.matches.forEach((match, i) => {
    if (getWinnerSide(state, L, i) !== null) {
      moved.set(i, matches.length);
      matches.push(match);
    } else if (queue.length) {
      matches.push(queue.shift());
    }
  });
  matches.push(...queue);
  const remap = (source, value) => {
    const out = {};
    for (const [id, v] of Object.entries(source)) {
      const [r, i] = id.split('-').map(Number);
      if (r !== L) out[id] = v;
      else if (moved.has(i)) out[matchId(L, moved.get(i))] = value ?? v;
    }
    return out;
  };
  const rounds = [...state.rounds];
  rounds[L] = { matches, bye: hasValue(bye) ? bye : null };
  return { ...state, rounds, winners: remap(state.winners), walkovers: remap(state.walkovers, true), updatedAt: now() };
}

/** Son turu siler (eşleşmeleri ve sonuçlarıyla). */
export function undoLastRound(state) {
  if (!isStarted(state)) throw new Error('Geri alınacak tur yok');
  const L = lastRound(state);
  const keep = ([id]) => Number(id.split('-')[0]) !== L;
  return {
    ...state,
    rounds: state.rounds.slice(0, L),
    winners: Object.fromEntries(Object.entries(state.winners).filter(keep)),
    walkovers: Object.fromEntries(Object.entries(state.walkovers).filter(keep)),
    updatedAt: now(),
  };
}

function checkEditableMatch(state, round, index) {
  if (round !== lastRound(state)) throw new Error('Sonraki tur kuruldu; bu maçı değiştirmek için önce son turu geri al');
  const [a, b] = getMatchTeams(state, round, index);
  if (a === null || b === null) throw new Error('Maç bulunamadı');
}

/** Kazananı girer. walkover=true: rakip çekildiği için oynanmadan kazanıldı. */
export function setWinner(state, round, index, side, walkover = false) {
  if (side !== 0 && side !== 1) throw new Error('Geçersiz taraf');
  checkEditableMatch(state, round, index);
  const team = getMatchTeams(state, round, index)[side];
  if (isWithdrawn(state, team)) throw new Error(`${state.teams[team]} çekildi, kazanan olamaz`);
  const id = matchId(round, index);
  const walkovers = { ...state.walkovers };
  if (walkover) walkovers[id] = true;
  else delete walkovers[id];
  return { ...state, winners: { ...state.winners, [id]: side }, walkovers, updatedAt: now() };
}

export function clearResult(state, round, index) {
  checkEditableMatch(state, round, index);
  const id = matchId(round, index);
  const winners = { ...state.winners };
  const walkovers = { ...state.walkovers };
  delete winners[id];
  delete walkovers[id];
  return { ...state, winners, walkovers, updatedAt: now() };
}

/** Bütün turları ve sonuçları siler; takımlar ve çekilenler kalır. */
export function resetResults(state) {
  return { ...state, rounds: [], winners: {}, walkovers: {}, updatedAt: now() };
}

export function shuffle(arr, rng = Math.random) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ── Canlı ekran planı: kurulmuş turlar + henüz kurulmamış turların tahmini ──
/**
 * @returns {{ rounds: { name, projected, cards: Card[] }[], parent: Map<string, string|null> }}
 *   Card: { key, kind: 'match'|'bye'|'slot'|'slotbye', round, index, number? }
 *   parent: kartın kazananının (BAY kartında takımın) oynayacağı sonraki kart; yoksa null.
 */
export function getPlan(state) {
  const rounds = [];
  const parent = new Map();
  let number = 0;
  state.rounds.forEach((round, r) => {
    const cards = round.matches.map((_, i) => ({ key: `m:${r}:${i}`, kind: 'match', round: r, index: i, number: ++number }));
    if (round.bye !== null) cards.push({ key: `b:${r}`, kind: 'bye', round: r, index: round.matches.length });
    rounds.push({ name: roundName(roundEntrants(round), r), projected: false, cards });
  });

  // Kurulmuş turlar arası bağlar: kazananın sonraki turda bulunduğu kart.
  for (let r = 0; r + 1 < state.rounds.length; r++) {
    const next = state.rounds[r + 1];
    const where = new Map();
    next.matches.forEach((match, i) => match.forEach((t) => where.set(t, `m:${r + 1}:${i}`)));
    if (next.bye !== null) where.set(next.bye, `b:${r + 1}`);
    for (const card of rounds[r].cards) {
      const team = card.kind === 'bye' ? state.rounds[r].bye : getWinner(state, r, card.index);
      parent.set(card.key, team !== null && where.has(team) ? where.get(team) : null);
    }
  }

  // Tahmini turlar: sırayla eşleşme (önce BAY kartı, sonra maçlar; tekse sonuncusu BAY).
  let r = state.rounds.length;
  let sources;
  if (r === 0) {
    sources = Array(Math.max(2, aliveTeams(state).length)).fill(null);
  } else if (getChampion(state) !== null) {
    sources = [];
  } else {
    const last = rounds[r - 1].cards;
    const bye = last.find((c) => c.kind === 'bye');
    sources = [...(bye ? [bye.key] : []), ...last.filter((c) => c.kind === 'match').map((c) => c.key)];
    unplacedTeams(state).filter((t) => !isWithdrawn(state, t)).forEach(() => sources.push(null));
  }
  while (sources.length > 1) {
    const list = [...sources];
    const count = list.length;
    const byeSource = count % 2 === 1 ? list.pop() : undefined;
    const cards = [];
    for (let j = 0; j + 1 < list.length; j += 2) {
      const key = `s:${r}:${j / 2}`;
      cards.push({ key, kind: 'slot', round: r, index: j / 2 });
      for (const src of [list[j], list[j + 1]]) if (src) parent.set(src, key);
    }
    let next = cards.map((c) => c.key);
    if (byeSource !== undefined) {
      const key = `sb:${r}`;
      cards.push({ key, kind: 'slotbye', round: r, index: cards.length });
      if (byeSource) parent.set(byeSource, key);
      next = [key, ...next];
    }
    rounds.push({ name: roundName(count, r), projected: true, cards });
    sources = next;
    r++;
  }
  for (const round of rounds) for (const card of round.cards) if (!parent.has(card.key)) parent.set(card.key, null);
  return { rounds, parent };
}

// ── Okuma/göç: Firebase/localStorage'dan gelen ham veriyi güvenli bir State'e çevirir ──
function toList(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    return Object.keys(raw).filter((k) => /^\d+$/.test(k)).sort((a, b) => a - b).map((k) => raw[k]);
  }
  return [];
}

function toTeam(value, count) {
  if (!hasValue(value) || value === '') return null;
  const t = Number(value);
  return Number.isInteger(t) && t >= 0 && t < count ? t : null;
}

/** Eski (Format 2, sabit ağaç) veriyi turlara çevirir: başlamış turlar ve sonuçları korunur. */
function migrateLegacy(raw) {
  const old = legacy.normalize(raw);
  if (!old) return null;
  const state = { ...createTournament(old.teams, old.title), withdrawn: [...old.withdrawn], updatedAt: old.updatedAt };
  const { rounds } = legacy.getStructure(old.teams.length);
  const drawn = old.draw.some((t, k) => t !== k);
  if (!legacy.hasResults(old) && old.withdrawn.length === 0 && !drawn) return state; // başlamamış sayılır
  for (let r = 0; r < rounds.length; r++) {
    if (r > 0 && !roundComplete(state, r - 1)) break;
    const matches = rounds[r].matches.map((_, i) => legacy.getMatchTeams(old, r, i));
    if (matches.some(([a, b]) => a === null || b === null)) break;
    const bye = rounds[r].bye ? legacy.getByeTeam(old, r) : null;
    state.rounds.push({ matches, bye });
    matches.forEach((_, i) => {
      const side = legacy.getWinnerSide(old, r, i);
      if (side === null) return;
      state.winners[matchId(r, i)] = side;
      if (legacy.getResultKind(old, r, i) === 'walkover') state.walkovers[matchId(r, i)] = true;
    });
  }
  return state;
}

export function normalize(raw) {
  if (!raw || typeof raw !== 'object' || !raw.teams || typeof raw.teams !== 'object') return null;
  if (raw.format !== FORMAT) return migrateLegacy(raw);

  const teams = toList(raw.teams).slice(0, MAX_TEAMS).map((name, i) => cleanName(name, i));
  if (teams.length === 0) return null;
  const count = teams.length;
  const state = {
    format: FORMAT,
    title: cleanTitle(raw.title),
    teams,
    withdrawn: [...new Set(toList(raw.withdrawn).map((t) => toTeam(t, count)).filter((t) => t !== null))].sort((a, b) => a - b),
    rounds: [],
    winners: {},
    walkovers: {},
    updatedAt: Number(raw.updatedAt) || 0,
  };
  // Turları sırayla al; bozuk bir tura gelince dur. Önceki tur bitmeden sonraki tur olamaz.
  const rawRounds = toList(raw.rounds);
  for (let r = 0; r < rawRounds.length; r++) {
    if (r > 0 && !roundComplete(state, r - 1)) break;
    const rawRound = rawRounds[r] || {};
    const matches = toList(rawRound.matches).map((m) => toList(m).slice(0, 2).map((t) => toTeam(t, count)));
    const bye = toTeam(rawRound.bye, count);
    const entrants = [...matches.flat(), ...(bye !== null ? [bye] : [])];
    const valid = matches.length > 0
      && matches.every((m) => m.length === 2 && m[0] !== null && m[1] !== null)
      && new Set(entrants).size === entrants.length;
    if (!valid) break;
    state.rounds.push({ matches, bye });
    matches.forEach((_, i) => {
      const id = matchId(r, i);
      const side = raw.winners?.[id];
      if (side !== 0 && side !== 1) return;
      state.winners[id] = side;
      if (raw.walkovers?.[id] === true) state.walkovers[id] = true;
    });
  }
  return state;
}
