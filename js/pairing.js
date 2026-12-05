// Eşleştirme ekranının saf hesapları (DOM yok; tests/pairing.test.js ile test edilir).
//
// "Havuz" (pool): bu tura girecek takımların sırası. Sırayla ikişer ikişer maç olur; takım sayısı
// tekse en alttaki takım BAY geçer. Admin sürükle-bırak ya da dokunarak bu sırayı değiştirir.
// mode: 'new' = yeni tur kurulur, 'edit' = son turun oynanmamış kısmı yeniden eşleştirilir.
import {
  suggestNextRound, currentOpenPairs, nextRoundEntrants, openEntrants, eliminatedTeams,
  unplacedTeams, advancingTeams, getWinnerSide, isWithdrawn, isStarted, isPlaced, lastRound, matchNumber,
} from './bracket.js?v=10';

/** Havuzdan maçlar ve BAY. */
export function poolRound(pool) {
  const pairs = [];
  for (let j = 0; j + 1 < pool.length; j += 2) pairs.push([pool[j], pool[j + 1]]);
  return { pairs, bye: pool.length % 2 === 1 ? pool[pool.length - 1] : null };
}

/** İki takımın yerini değiştirir (yeni dizi). */
export function swapTeams(pool, a, b) {
  const i = pool.indexOf(a);
  const j = pool.indexOf(b);
  if (i === -1 || j === -1 || i === j) return [...pool];
  const out = [...pool];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Takımı havuzun sonuna ekler: BAY takımının rakibi olur (BAY yoksa kendisi BAY olur). */
export function addTeamToPool(pool, team) {
  return pool.includes(team) ? [...pool] : [...pool, team];
}

export function removeTeamFromPool(pool, team) {
  return pool.filter((t) => t !== team);
}

/** Son turda sonucu girilmiş maçlarda oynamış takımlar. */
function playedThisRound(state) {
  if (!isStarted(state)) return new Set();
  const L = lastRound(state);
  return new Set(state.rounds[L].matches.filter((_, i) => getWinnerSide(state, L, i) !== null).flat());
}

/**
 * Ekran açılınca gelen sıra. Yeni turda sistemin önerisi. Düzenlemede bozulmamış maçlar yerinde
 * kalır (numaraları değişmez); rakibi çekilen takım aynı yerde önce BAY takımıyla, yoksa rakibi
 * çekilen başka bir takımla eşleşir; eşi yoksa en alta iner (BAY).
 */
export function initialPool(state, mode) {
  if (mode === 'new') {
    const { pairs, bye } = suggestNextRound(state);
    return [...pairs.flat(), ...(bye !== null ? [bye] : [])];
  }
  const { pairs, bye } = currentOpenPairs(state);
  const byeTeam = bye !== null && !isWithdrawn(state, bye) ? [bye] : [];
  const left = pairs.map((pair) => pair.filter((t) => !isWithdrawn(state, t)));
  const loose = [...byeTeam, ...left.filter((l) => l.length === 1).flat()];
  const used = new Set();
  const pool = [];
  for (const l of left) {
    if (l.length === 2) {
      pool.push(...l);
    } else if (l.length === 1 && !used.has(l[0])) {
      const partner = loose.find((t) => t !== l[0] && !used.has(t));
      if (partner === undefined) continue;
      pool.push(l[0], partner);
      used.add(l[0]).add(partner);
    }
  }
  return [...pool, ...loose.filter((t) => !used.has(t))];
}

/** Bu tura geri alınabilecek takımlar (yedek): elenenler; düzenlemede sonradan eklenenler de. */
export function benchTeams(state, mode, pool) {
  const inPool = new Set(pool);
  if (mode === 'new') return eliminatedTeams(state).filter((t) => !inPool.has(t));
  const played = playedThisRound(state);
  return [...eliminatedTeams(state), ...unplacedTeams(state)].filter((t) => !played.has(t) && !inPool.has(t));
}

/** Havuzda olması zorunlu olmayan, admin'in eklediği takımlar (çıkarılabilir). */
export function addedTeams(state, mode, pool) {
  const required = new Set(mode === 'new' ? nextRoundEntrants(state) : openEntrants(state));
  return pool.filter((t) => !required.has(t));
}

/** Bu eşleşmeyi ilgilendiren çekilmiş takımlar (eşleşmeye alınmazlar). */
export function withdrawnLeftOut(state, mode) {
  if (!isStarted(state)) return [...state.withdrawn];
  const L = lastRound(state);
  const round = state.rounds[L];
  const list = round.bye !== null ? [round.bye] : [];
  if (mode === 'edit') {
    round.matches.forEach((m, i) => {
      if (getWinnerSide(state, L, i) === null) list.push(...m);
    });
  } else {
    list.push(...advancingTeams(state, L), ...state.withdrawn.filter((t) => !isPlaced(state, t)));
  }
  return [...new Set(list)].filter((t) => isWithdrawn(state, t));
}

/**
 * Havuzdaki maçların numaraları. Düzenlemede sonucu girilmiş maçlar yerinde kalır, yeni maçlar
 * boşalan yerlere sırayla girer, artanlar sona eklenir (bracket.js editLastRound ile aynı).
 */
export function matchNumbers(state, mode, count) {
  if (mode === 'new') {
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
