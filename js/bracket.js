// Turnuva tablosu mantığı: saf fonksiyonlar, DOM veya Firebase bilgisi yok.
// Durum (State): { title, teams: string[16], winners: { "tur-maç": 0|1 }, updatedAt }
// Üst turların takımları kaydedilmez; her zaman kazananlardan türetilir.

export const DEFAULT_TITLE = 'Turnuva Tablosu';
export const TEAM_COUNT = 16;

export const ROUNDS = [
  { name: 'Başlangıç', matches: 8 },
  { name: 'Çeyrek Final', matches: 4 },
  { name: 'Yarı Final', matches: 2 },
  { name: 'Final', matches: 1 },
];

const FINAL_ROUND = ROUNDS.length - 1;

export function matchId(round, index) {
  return `${round}-${index}`;
}

function cleanName(name, i) {
  const s = typeof name === 'string' ? name.trim() : '';
  return s || `Takım ${i + 1}`;
}

function cleanTitle(title) {
  const s = typeof title === 'string' ? title.trim() : '';
  return s || DEFAULT_TITLE;
}

export function createTournament(names = [], title) {
  const list = Array.isArray(names) ? names : [];
  return {
    title: cleanTitle(title),
    teams: Array.from({ length: TEAM_COUNT }, (_, i) => cleanName(list[i], i)),
    winners: {},
    updatedAt: Date.now(),
  };
}

/** Takım indeksleri: [üst/sol taraf, alt/sağ taraf]; henüz belli değilse null. */
export function getMatchTeams(state, round, index) {
  if (round === 0) return [index * 2, index * 2 + 1];
  return [getWinner(state, round - 1, index * 2), getWinner(state, round - 1, index * 2 + 1)];
}

/** Maçı kazanan takımın indeksi veya null. */
export function getWinner(state, round, index) {
  const side = state.winners[matchId(round, index)];
  if (side !== 0 && side !== 1) return null;
  const team = getMatchTeams(state, round, index)[side];
  return team ?? null;
}

/** Bu maçın sonucuna bağlı, sonucu girilmiş sonraki maçların sayısı. */
export function countDependents(state, round, index) {
  let count = 0;
  for (let r = round + 1, i = index >> 1; r < ROUNDS.length; r++, i >>= 1) {
    if (matchId(r, i) in state.winners) count++;
  }
  return count;
}

function withoutDependents(winners, round, index) {
  const next = { ...winners };
  for (let r = round + 1, i = index >> 1; r < ROUNDS.length; r++, i >>= 1) {
    delete next[matchId(r, i)];
  }
  return next;
}

export function setWinner(state, round, index, side) {
  if (side !== 0 && side !== 1) throw new Error('Geçersiz taraf');
  const [a, b] = getMatchTeams(state, round, index);
  if (a === null || b === null) throw new Error('Bu maçın rakibi henüz belli değil');
  const id = matchId(round, index);
  if (state.winners[id] === side) return { ...state, updatedAt: Date.now() };
  const winners = withoutDependents(state.winners, round, index);
  winners[id] = side;
  return { ...state, winners, updatedAt: Date.now() };
}

export function clearResult(state, round, index) {
  const winners = withoutDependents(state.winners, round, index);
  delete winners[matchId(round, index)];
  return { ...state, winners, updatedAt: Date.now() };
}

export function getChampion(state) {
  return getWinner(state, FINAL_ROUND, 0);
}

export function hasResults(state) {
  return Object.keys(state.winners).length > 0;
}

/**
 * Firebase/localStorage'dan gelen ham veriyi güvenli bir State'e çevirir.
 * Firebase boş nesneleri saklamaz ve dizileri nesne olarak döndürebilir.
 */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object' || !raw.teams || typeof raw.teams !== 'object') return null;
  const teams = Array.from({ length: TEAM_COUNT }, (_, i) => cleanName(raw.teams[i], i));
  const state = {
    title: cleanTitle(raw.title),
    teams,
    winners: {},
    updatedAt: Number(raw.updatedAt) || 0,
  };
  const rawWinners = raw.winners && typeof raw.winners === 'object' ? raw.winners : {};
  // Tur sırasıyla ekle; rakibi belli olmayan sonuçları at.
  ROUNDS.forEach((round, r) => {
    for (let i = 0; i < round.matches; i++) {
      const side = rawWinners[matchId(r, i)];
      if (side !== 0 && side !== 1) continue;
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

/** Takım adlarını/başlığı günceller, sonuçları korur. state null ise yeni turnuva oluşturur. */
export function updateTeams(state, names, title) {
  const fresh = createTournament(names, title);
  if (!state) return fresh;
  return { ...state, title: fresh.title, teams: fresh.teams, updatedAt: fresh.updatedAt };
}

/** Tüm maç sonuçlarını siler, takımları korur. */
export function resetResults(state) {
  return { ...state, winners: {}, updatedAt: Date.now() };
}
