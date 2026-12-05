// Durum katmanı: Firebase Realtime Database (ayarlıysa) veya localStorage (test modu).
// Her iki mod da aynı arayüzü sunar:
//   { mode, subscribe(cb, onError), save(state|null), onAuth(cb),
//     signIn(username, password), signOut(), onConnection(cb) }
//
// Admin girişi (Firebase modu): Firebase Authentication YOK. Kullanıcı adı + şifreden bir
// "admin anahtarı" üretilir ve her yazmada `adminKey` yoluna sunucu saatiyle birlikte yazılır.
// database.rules.json yalnızca doğru anahtarla, aynı anda yapılan yazmalara izin verir.

import { firebaseConfig } from '../firebase-config.js?v=10';
import { normalize } from './bracket.js?v=10';
import { toAdminKey } from './credentials.js?v=10';

const SDK = 'https://www.gstatic.com/firebasejs/12.6.0';
const DB_PATH = 'tournament';
const KEY_PATH = 'adminKey';
const LOCAL_KEY = 'laviesta-paintball-tournament';
const SESSION_KEY = 'laviesta-paintball-admin';

export function isFirebaseConfigured() {
  return Boolean(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.databaseURL);
}

export async function createStore() {
  return isFirebaseConfigured() ? createFirebaseStore() : createLocalStore();
}

// Admin oturumu bu tarayıcıda hatırlanır (çıkış yapılana kadar).
function createSession() {
  const listeners = new Set();
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(SESSION_KEY));
    } catch {
      return null;
    }
  };
  const emit = () => listeners.forEach((cb) => cb(read()));
  return {
    get: read,
    set(session) {
      if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else localStorage.removeItem(SESSION_KEY);
      emit();
    },
    onChange(cb) {
      listeners.add(cb);
      cb(read());
      return () => listeners.delete(cb);
    },
  };
}

// ── Test modu (Firebase yok) ────────────────────────────────────────────────
function createLocalStore() {
  const session = createSession();
  const listeners = new Set();
  const read = () => {
    try {
      return normalize(JSON.parse(localStorage.getItem(LOCAL_KEY)));
    } catch {
      return null;
    }
  };
  const emit = () => {
    const state = read();
    listeners.forEach((cb) => cb(state));
  };
  window.addEventListener('storage', (e) => {
    if (e.key === LOCAL_KEY || e.key === null) emit();
  });

  return {
    mode: 'local',
    subscribe(cb) {
      listeners.add(cb);
      cb(read());
      return () => listeners.delete(cb);
    },
    async save(state) {
      if (state) localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
      else localStorage.removeItem(LOCAL_KEY);
      emit();
    },
    onAuth: (cb) => session.onChange(cb),
    // Test modunda sunucu yok: her kullanıcı adı/şifre kabul edilir.
    async signIn(username) {
      session.set({ name: String(username).trim() || 'test', key: 'test' });
    },
    async signOut() {
      session.set(null);
    },
    onConnection(cb) {
      cb(true);
      return () => {};
    },
  };
}

// ── Firebase modu ───────────────────────────────────────────────────────────
async function createFirebaseStore() {
  const [{ initializeApp }, rtdb] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-database.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const db = rtdb.getDatabase(app);
  const session = createSession();
  const keyPayload = (key) => ({ k: key, t: rtdb.serverTimestamp() });

  return {
    mode: 'firebase',
    subscribe(cb, onError) {
      return rtdb.onValue(
        rtdb.ref(db, DB_PATH),
        (snap) => cb(normalize(snap.val())),
        (err) => onError?.(err),
      );
    },
    async save(state) {
      const key = session.get()?.key;
      if (!key) throw Object.assign(new Error('Oturum yok'), { code: 'NOT_SIGNED_IN' });
      try {
        // Tek atomik yazma: turnuva + admin anahtarı. Kurallar anahtarı kontrol eder.
        await rtdb.update(rtdb.ref(db), { [DB_PATH]: state ?? null, [KEY_PATH]: keyPayload(key) });
      } catch (err) {
        if (/permission/i.test(String(err?.code || err?.message))) session.set(null); // şifre değişmiş
        throw err;
      }
    },
    onAuth: (cb) => session.onChange(cb),
    async signIn(username, password) {
      const key = toAdminKey(username, password);
      // Kurallar yanlış anahtarı reddeder (PERMISSION_DENIED) → giriş başarısız.
      await rtdb.set(rtdb.ref(db, KEY_PATH), keyPayload(key));
      session.set({ name: String(username).trim().toLowerCase(), key });
    },
    async signOut() {
      session.set(null);
    },
    onConnection(cb) {
      return rtdb.onValue(rtdb.ref(db, '.info/connected'), (snap) => cb(snap.val() === true));
    },
  };
}
