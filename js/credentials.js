// Admin girişi Firebase Authentication kullanmaz.
// Kullanıcı adı + şifre birleştirilip "admin anahtarı" yapılır; her yazmada bu anahtar
// gönderilir ve Firebase veritabanı kuralları (database.rules.json) anahtar doğru değilse
// yazmayı reddeder. Şifre sitenin kodunda değil, sadece kurallarda durur.
//   Ornek / sifre123  →  "ornek:sifre123"

export function toAdminKey(username, password) {
  const user = String(username ?? '').trim().toLowerCase();
  return `${user}:${password ?? ''}`;
}
