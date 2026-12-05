// ESKİ tablo mantığı (Format 2: sabit ağaç). Sadece önceden kaydedilmiş turnuvaları yeni
// biçime (Format 3, js/bracket.js) çevirmek için kullanılır.
//
// Durum (State): { format, title, teams: string[2..64], draw: number[], withdrawn: number[],
//                  winners: { "tur-maç": 0|1 }, updatedAt }
//
// Takım numaraları sabittir: teams[i] her zaman (i+1). takımdır. Kura (draw) sadece tablodaki
// yerleri belirler: draw[k] = tablonun k. yerindeki takımın numarası (0'dan). Kura yoksa draw = [0,1,2,…].
//
// Format 2 — tur tur eşleşme:
//   Her turda takımlar sırayla ikişer eşleşir. Turdaki takım sayısı tekse SADECE 1 takım
//   BAY geçer (rakipsiz, doğrudan sonraki tura çıkar):
//     • İlk turda BAY'ı kuradaki son takım alır (kura yoksa listedeki son takım).
//     • BAY geçen takım bir sonraki turun ilk maçına yerleşir; böylece hiçbir takım
//       iki kez BAY geçmez.
//   Örnek 11 takım: 5 maç + 1 BAY → 3 maç → 1 maç + 1 BAY → Final.
//
// Çekilen takım (withdrawn): turnuva ortasında gelemeyen takım tabloda kalır ama oynamaz.
// Rakibi o maçı oynamadan (hükmen) kazanır, tıpkı BAY gibi bir üst tura geçer. Hükmen
// sonuçlar kaydedilmez, her an çekilen listesinden türetilir; çekilmeden önce oynanmış maçların
// sonuçları aynen kalır. İki takım da çekildiyse üstteki (çekilmiş olarak) ilerler ve bir
// sonraki rakibi hükmen kazanır; böylece en az bir takım oynadığı sürece şampiyon hep oynayan takımdır.
//
// Üst turların takımları kaydedilmez, her zaman kazananlardan türetilir.

export const FORMAT = 2;
export const DEFAULT_TITLE = 'Turnuva Tablosu';
export const MIN_TEAMS = 2;
export const MAX_TEAMS = 64;

export function matchId(round, index) {
  return `${round}-${index}`;
}

function clampCount(n) {
  return Math.min(MAX_TEAMS, Math.max(MIN_TEAMS, n));
}

function roundName(entrants, round) {
  if (entrants === 2) return 'Final';
  if (entrants <= 4) return 'Yarı Final';
  if (entrants <= 8) return 'Çeyrek Final';
  if (round === 0) return 'Başlangıç';
  if (entrants <= 16) return 'Son 16';
  if (entrants <= 32) return 'Son 32';
  return 'Son 64';
}

const structureCache = new Map();
/**
 * Takım sayısına göre tablo yapısı (önbellekli):
 *   rounds[r] = { name, entrants, matches: [[srcA, srcB], ...], bye: src|null }
 *   src = { t } (tablonun t. yeri, takımı kura belirler) veya { r, m } (r. turdaki m. maçın kazananı)
 *   consumer[r][m] = { r, i } — bu maçın kazananının oynayacağı sonraki maç (BAY turu atlanır)
 */
export function getStructure(teamCount) {
  const n = clampCount(teamCount);
  if (structureCache.has(n)) return structureCache.get(n);

  const rounds = [];
  const winnerSrc = [];
  let entrants = Array.from({ length: n }, (_, t) => ({ t }));
  for (let r = 0; entrants.length > 1; r++) {
    const count = entrants.length;
    const matches = [];
    for (let j = 0; j + 1 < count; j += 2) matches.push([entrants[j], entrants[j + 1]]);
    const bye = count % 2 === 1 ? entrants[count - 1] : null;
    rounds.push({ name: roundName(count, r), entrants: count, matches, bye });
    winnerSrc.push(matches.map((_, m) => ({ r, m })));
    entrants = bye ? [bye, ...winnerSrc[r]] : [...winnerSrc[r]];
  }

  // Her kaynağın oynadığı maç (bir kaynak tam olarak bir maçta oynar).
  const playsIn = new Map();
  rounds.forEach((round, r) => round.matches.forEach((pair, i) => pair.forEach((src) => playsIn.set(src, { r, i }))));
  const consumer = winnerSrc.map((list) => list.map((src) => playsIn.get(src) ?? null));

  const structure = { teamCount: n, rounds, consumer };
  structureCache.set(n, structure);
  return structure;
}

/** [{ name, entrants, matches (sayı), hasBye }] — ilk turdan finale. */
export function getRounds(state) {
  return getStructure(state.teams.length).rounds.map((round) => ({
    name: round.name,
    entrants: round.entrants,
    matches: round.matches.length,
    hasBye: round.bye !== null,
  }));
}

/** Maç numarası: tüm turlar boyunca 1'den başlayarak (BAY'lar numaralanmaz). */
export function matchNumber(state, round, index) {
  const { rounds } = getStructure(state.teams.length);
  let n = index + 1;
  for (let r = 0; r < round; r++) n += rounds[r].matches.length;
  return n;
}

/** Tablonun k. yerindeki takımın numarası (kuraya göre). */
function teamAtSlot(state, slot) {
  return Array.isArray(state.draw) && state.draw.length === state.teams.length ? state.draw[slot] : slot;
}

function resolve(state, src) {
  if (!src) return null;
  if ('t' in src) return teamAtSlot(state, src.t);
  return getWinner(state, src.r, src.m);
}

/** Takım indeksleri [üst, alt]; henüz belli değilse null. */
export function getMatchTeams(state, round, index) {
  const pair = getStructure(state.teams.length).rounds[round]?.matches[index];
  if (!pair) return [null, null];
  return [resolve(state, pair[0]), resolve(state, pair[1])];
}

/** Bu turda BAY geçen takım (belli değilse veya turda BAY yoksa null). */
export function getByeTeam(state, round) {
  return resolve(state, getStructure(state.teams.length).rounds[round]?.bye ?? null);
}

export function isWithdrawn(state, team) {
  return team !== null && Array.isArray(state.withdrawn) && state.withdrawn.includes(team);
}

/** Girilmiş (oynanmış) kazanan taraf veya null. */
function playedSide(state, round, index) {
  const side = state.winners[matchId(round, index)];
  return side === 0 || side === 1 ? side : null;
}

/** Hükmen kazanan taraf: iki takım da belliyse ve biri (ya da ikisi) çekildiyse. */
function walkoverSide(state, teams) {
  const [a, b] = teams;
  if (a === null || b === null) return null;
  const wa = isWithdrawn(state, a);
  const wb = isWithdrawn(state, b);
  if (!wa && !wb) return null;
  return wa && !wb ? 1 : 0;
}

/** Kazanan taraf (0/1): oynanmış sonuç, yoksa hükmen sonuç; ikisi de yoksa null. */
export function getWinnerSide(state, round, index) {
  return playedSide(state, round, index) ?? walkoverSide(state, getMatchTeams(state, round, index));
}

/** 'played' (sonuç girildi), 'walkover' (rakip çekildi, hükmen) veya null (henüz yok). */
export function getResultKind(state, round, index) {
  if (playedSide(state, round, index) !== null) return 'played';
  return walkoverSide(state, getMatchTeams(state, round, index)) !== null ? 'walkover' : null;
}

/** Maçı kazanan takımın indeksi veya null. */
export function getWinner(state, round, index) {
  const teams = getMatchTeams(state, round, index);
  const side = playedSide(state, round, index) ?? walkoverSide(state, teams);
  if (side === null) return null;
  return teams[side] ?? null;
}

/** Bu maçın kazananının sonraki turlarda oynayacağı maçların kimlikleri (sırayla). */
function downstream(state, round, index) {
  const { consumer } = getStructure(state.teams.length);
  const ids = [];
  for (let next = consumer[round]?.[index]; next; next = consumer[next.r][next.i]) {
    ids.push(matchId(next.r, next.i));
  }
  return ids;
}

/** Bu maçın sonucuna bağlı, sonucu girilmiş sonraki maçların sayısı. */
export function countDependents(state, round, index) {
  return downstream(state, round, index).filter((id) => id in state.winners).length;
}

function withoutDependents(state, round, index) {
  const next = { ...state.winners };
  downstream(state, round, index).forEach((id) => delete next[id]);
  return next;
}

export function setWinner(state, round, index, side) {
  if (side !== 0 && side !== 1) throw new Error('Geçersiz taraf');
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

/** Şampiyon takım; final bitmediyse (veya finaldeki iki takım da çekildiyse) null. */
export function getChampion(state) {
  const final = getStructure(state.teams.length).rounds.length - 1;
  const champ = getWinner(state, final, 0);
  // Finali oynayıp kazanan takım sonradan çekildi işaretlense de şampiyondur.
  if (champ !== null && isWithdrawn(state, champ) && getResultKind(state, final, 0) !== 'played') return null;
  return champ;
}

/**
 * Takımı çekildi olarak işaretler (on=true) ya da geri alır. Geri alınca bazı hükmen maçların
 * sonucu değişir (artık oynanması gerekir); onlara bağlı girilmiş sonraki sonuçlar silinir.
 */
export function setWithdrawn(state, team, on) {
  if (!Number.isInteger(team) || team < 0 || team >= state.teams.length) throw new Error('Geçersiz takım');
  const list = new Set(state.withdrawn ?? []);
  if (on) list.add(team);
  else list.delete(team);
  const next = { ...state, withdrawn: [...list].sort((a, b) => a - b), winners: { ...state.winners }, updatedAt: Date.now() };
  if (!on) {
    getStructure(state.teams.length).rounds.forEach((round, r) => {
      round.matches.forEach((_, i) => {
        if (playedSide(state, r, i) !== null) return;
        if (getWinner(state, r, i) !== getWinner(next, r, i)) {
          downstream(next, r, i).forEach((id) => delete next.winners[id]);
        }
      });
    });
  }
  return next;
}

/** Çekilen takım geri alınırsa silinecek girilmiş sonuç sayısı. */
export function countRestoreLoss(state, team) {
  return Object.keys(state.winners).length - Object.keys(setWithdrawn(state, team, false).winners).length;
}

export function hasResults(state) {
  return Object.keys(state.winners).length > 0;
}

function cleanName(name, i) {
  const s = typeof name === 'string' ? name.trim() : '';
  return s || `Takım ${i + 1}`;
}

function cleanTitle(title) {
  const s = typeof title === 'string' ? title.trim() : '';
  return s || DEFAULT_TITLE;
}

const identity = (count) => Array.from({ length: count }, (_, k) => k);

/** Geçerli çekilen takım listesi (sıralı, tekrarsız, aralıkta). */
export function cleanWithdrawn(raw, count) {
  if (!raw || typeof raw !== 'object') return [];
  const list = Object.values(raw).map(Number).filter((t) => Number.isInteger(t) && t >= 0 && t < count);
  return [...new Set(list)].sort((a, b) => a - b);
}

/** Geçerli bir kura (0..count-1'in bir sıralaması) veya kurasız sıra. */
export function cleanDraw(raw, count) {
  if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== count) return identity(count);
  const list = Array.from({ length: count }, (_, k) => Number(raw[k]));
  const valid = list.every((t) => Number.isInteger(t) && t >= 0 && t < count) && new Set(list).size === count;
  return valid ? list : identity(count);
}

export function createTournament(names = [], title, draw, withdrawn) {
  const list = Array.isArray(names) ? names : [];
  const count = clampCount(list.length);
  return {
    format: FORMAT,
    title: cleanTitle(title),
    teams: Array.from({ length: count }, (_, i) => cleanName(list[i], i)),
    draw: cleanDraw(draw, count),
    withdrawn: cleanWithdrawn(withdrawn, count),
    winners: {},
    updatedAt: Date.now(),
  };
}

/**
 * Takım listesini/başlığı/kurayı günceller. Takım sayısı ve kura aynıysa sonuçlar korunur
 * (ad düzeltme); değişirse eşleşmeler değiştiği için sonuçlar silinir. state null ise yeni turnuva.
 */
export function updateTeams(state, names, title, draw, withdrawn) {
  const fresh = createTournament(names, title, draw, withdrawn);
  if (!state) return fresh;
  const oldDraw = cleanDraw(state.draw, state.teams.length);
  const samePairings = fresh.teams.length === state.teams.length && fresh.draw.every((t, k) => t === oldDraw[k]);
  return {
    ...state,
    format: FORMAT,
    title: fresh.title,
    teams: fresh.teams,
    draw: fresh.draw,
    withdrawn: fresh.withdrawn,
    winners: samePairings ? state.winners : {},
    updatedAt: fresh.updatedAt,
  };
}

export function resetResults(state) {
  return { ...state, winners: {}, updatedAt: Date.now() };
}

const isPowerOfTwo = (n) => n > 0 && (n & (n - 1)) === 0;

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
    format: FORMAT,
    title: cleanTitle(raw.title),
    teams: Array.from({ length: count }, (_, i) => cleanName(raw.teams[i], i)),
    draw: cleanDraw(raw.draw, count),
    withdrawn: cleanWithdrawn(raw.withdrawn, count),
    winners: {},
    updatedAt: Number(raw.updatedAt) || 0,
  };
  // Eski formatta 2'nin kuvveti olmayan sayılar farklı yerleşimdeydi: o sonuçlar geçersiz.
  const sameLayout = raw.format === FORMAT || isPowerOfTwo(count);
  const rawWinners = sameLayout && raw.winners && typeof raw.winners === 'object' ? raw.winners : {};
  // Tur sırasıyla ekle; rakibi belli olmayan sonuçları at.
  getStructure(count).rounds.forEach((round, r) => {
    for (let i = 0; i < round.matches.length; i++) {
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
