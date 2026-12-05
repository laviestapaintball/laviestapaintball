// Turnuva tablosu mantığı: saf fonksiyonlar, DOM veya Firebase bilgisi yok.
//
// Durum (State): { title, teams: string[2..64], winners: { "tur-maç": 0|1 }, updatedAt }
// Tablo boyutu takım sayısından türetilir (2'nin bir sonraki kuvveti). Eksik yerler BAY'dır:
// BAY'la eşleşen takım maçı oynamadan üst tura geçer. Üst turların takımları kaydedilmez,
// her zaman kazananlardan türetilir.

export const DEFAULT_TITLE = 'Turnuva Tablosu';
export const MIN_TEAMS = 2;
export const MAX_TEAMS = 64;

// Sondan başa tur adları; 16+ takımda ilk tur her zaman "Başlangıç".
const NAMES_FROM_END = ['Final', 'Yarı Final', 'Çeyrek Final', 'Son 16', 'Son 32', 'Son 64'];

export function matchId(round, index) {
  return `${round}-${index}`;
}

export function bracketSize(teamCount) {
  let size = 2;
  while (size < teamCount) size *= 2;
  return size;
}

const roundsCache = new Map();
/** [{ name, matches }] — ilk turdan finale. */
export function roundsForCount(teamCount) {
  const size = bracketSize(teamCount);
  if (!roundsCache.has(size)) {
    const count = Math.log2(size);
    const rounds = [];
    for (let r = 0; r < count; r++) {
      const fromEnd = count - 1 - r;
      const name = r === 0 && count >= 4 ? 'Başlangıç' : NAMES_FROM_END[fromEnd];
      rounds.push({ name, matches: size / 2 ** (r + 1) });
    }
    roundsCache.set(size, rounds);
  }
  return roundsCache.get(size);
}

export function getRounds(state) {
  return roundsForCount(state.teams.length);
}

function bitReverse(value, bits) {
  let out = 0;
  for (let b = 0; b < bits; b++) out = (out << 1) | ((value >> b) & 1);
  return out;
}

const slotsCache = new Map();
/**
 * İlk turdaki yerleşim: uzunluğu tablo boyutu kadar, her eleman takım indeksi veya null (BAY).
 * BAY'lar bit-ters sırayla dağıtılır; böylece iki yarıya ve çeyreklere dengeli yayılır
 * ve hiçbir maçta iki BAY olmaz.
 */
export function getSlots(teamCount) {
  if (!slotsCache.has(teamCount)) {
    const size = bracketSize(teamCount);
    const matches = size / 2;
    const bits = Math.log2(matches);
    const byeMatches = new Set();
    for (let k = 0; k < size - teamCount; k++) byeMatches.add(bitReverse(k, bits));
    const slots = [];
    let team = 0;
    for (let m = 0; m < matches; m++) {
      if (byeMatches.has(m)) slots.push(team++, null);
      else slots.push(team++, team++);
    }
    slotsCache.set(teamCount, slots);
  }
  return slotsCache.get(teamCount);
}

/** Maç numarası: tüm turlar boyunca 1'den başlayarak. */
export function matchNumber(state, round, index) {
  const rounds = getRounds(state);
  let n = index + 1;
  for (let r = 0; r < round; r++) n += rounds[r].matches;
  return n;
}

function cleanName(name, i) {
  const s = typeof name === 'string' ? name.trim() : '';
  return s || `Takım ${i + 1}`;
}

function cleanTitle(title) {
  const s = typeof title === 'string' ? title.trim() : '';
  return s || DEFAULT_TITLE;
}

function clampCount(n) {
  return Math.min(MAX_TEAMS, Math.max(MIN_TEAMS, n));
}

export function createTournament(names = [], title) {
  const list = Array.isArray(names) ? names : [];
  const count = clampCount(list.length);
  return {
    title: cleanTitle(title),
    teams: Array.from({ length: count }, (_, i) => cleanName(list[i], i)),
    winners: {},
    updatedAt: Date.now(),
  };
}

/** İlk turda tam olarak bir tarafı boş olan maç. */
export function isBye(state, round, index) {
  if (round !== 0) return false;
  const slots = getSlots(state.teams.length);
  return (slots[index * 2] === null) !== (slots[index * 2 + 1] === null);
}

/** Takım indeksleri: [üst taraf, alt taraf]; belli değilse veya BAY ise null. */
export function getMatchTeams(state, round, index) {
  if (round === 0) {
    const slots = getSlots(state.teams.length);
    return [slots[index * 2], slots[index * 2 + 1]];
  }
  return [getWinner(state, round - 1, index * 2), getWinner(state, round - 1, index * 2 + 1)];
}

/** Kazanan taraf (0/1) veya null. BAY maçında takımın tarafı otomatik kazanandır. */
export function getWinnerSide(state, round, index) {
  if (isBye(state, round, index)) {
    return getMatchTeams(state, round, index)[0] !== null ? 0 : 1;
  }
  const side = state.winners[matchId(round, index)];
  return side === 0 || side === 1 ? side : null;
}

/** Maçı kazanan takımın indeksi veya null. */
export function getWinner(state, round, index) {
  const side = getWinnerSide(state, round, index);
  if (side === null) return null;
  return getMatchTeams(state, round, index)[side] ?? null;
}

/** Bu maçın sonucuna bağlı, sonucu girilmiş sonraki maçların sayısı. */
export function countDependents(state, round, index) {
  const total = getRounds(state).length;
  let count = 0;
  for (let r = round + 1, i = index >> 1; r < total; r++, i >>= 1) {
    if (matchId(r, i) in state.winners) count++;
  }
  return count;
}

function withoutDependents(state, round, index) {
  const total = getRounds(state).length;
  const next = { ...state.winners };
  for (let r = round + 1, i = index >> 1; r < total; r++, i >>= 1) delete next[matchId(r, i)];
  return next;
}

export function setWinner(state, round, index, side) {
  if (side !== 0 && side !== 1) throw new Error('Geçersiz taraf');
  if (isBye(state, round, index)) throw new Error('BAY maçında kazanan seçilmez');
  const [a, b] = getMatchTeams(state, round, index);
  if (a === null || b === null) throw new Error('Bu maçın rakibi henüz belli değil');
  const id = matchId(round, index);
  if (state.winners[id] === side) return { ...state, updatedAt: Date.now() };
  const winners = withoutDependents(state, round, index);
  winners[id] = side;
  return { ...state, winners, updatedAt: Date.now() };
}

export function clearResult(state, round, index) {
  const winners = withoutDependents(state, round, index);
  delete winners[matchId(round, index)];
  return { ...state, winners, updatedAt: Date.now() };
}

export function getChampion(state) {
  return getWinner(state, getRounds(state).length - 1, 0);
}

export function hasResults(state) {
  return Object.keys(state.winners).length > 0;
}

/**
 * Takım listesini/başlığı günceller. Takım sayısı aynıysa sonuçlar korunur (ad düzeltme);
 * sayı değişirse eşleşmeler değiştiği için sonuçlar silinir. state null ise yeni turnuva.
 */
export function updateTeams(state, names, title) {
  const fresh = createTournament(names, title);
  if (!state) return fresh;
  const sameCount = fresh.teams.length === state.teams.length;
  return {
    ...state,
    title: fresh.title,
    teams: fresh.teams,
    winners: sameCount ? state.winners : {},
    updatedAt: fresh.updatedAt,
  };
}

export function resetResults(state) {
  return { ...state, winners: {}, updatedAt: Date.now() };
}

/**
 * Firebase/localStorage'dan gelen ham veriyi güvenli bir State'e çevirir.
 * Firebase boş nesneleri saklamaz ve dizileri nesne olarak döndürebilir.
 */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object' || !raw.teams || typeof raw.teams !== 'object') return null;
  const keys = Object.keys(raw.teams).map(Number).filter((k) => Number.isInteger(k) && k >= 0);
  if (keys.length === 0) return null;
  const count = clampCount(Math.max(...keys) + 1);
  const state = {
    title: cleanTitle(raw.title),
    teams: Array.from({ length: count }, (_, i) => cleanName(raw.teams[i], i)),
    winners: {},
    updatedAt: Number(raw.updatedAt) || 0,
  };
  const rawWinners = raw.winners && typeof raw.winners === 'object' ? raw.winners : {};
  // Tur sırasıyla ekle; BAY maçlarını ve rakibi belli olmayan sonuçları at.
  getRounds(state).forEach((round, r) => {
    for (let i = 0; i < round.matches; i++) {
      const side = rawWinners[matchId(r, i)];
      if (side !== 0 && side !== 1) continue;
      if (isBye(state, r, i)) continue;
      const [a, b] = getMatchTeams(state, r, i);
      if (a !== null && b !== null) state.winners[matchId(r, i)] = side;
    }
  });
  return state;
}

export function shuffle(arr, rng = Math.random) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
