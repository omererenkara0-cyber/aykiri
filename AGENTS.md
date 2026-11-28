# AYKIRI — çalışma notları

Sıfırdan yazılmış Türkçe kelime oyunu. Bağımlılık yok: `node server.js` (statik dosyalar + JSON API),
`npm test` (node:test). Site kök dizinden yayınlanabilir.

## Puanlama
- Tek kişilik: `metersForShare(pay) = 20 − pay` (doğrusal, tam sayıya yuvarlanır). Pay %20 ve üstü 0 m.
- `NOVEL_METERS = 8`: havuzda hiç geçmeyen ama soruya uyan cevap (ör. "keçiboynuzu").
- `buildAnswerIndex(POOL)` ile ters indeks kurulur: bir kelime başka bir sorunun cevabıysa
  `matchAnswer(raw, q, { index })` → `reject` ("Bu cevap “… sorusunun cevabı”); puan verilmez.
- Odalar grup tabanlı: `pointsFor(aynı cevabı veren sayısı)` = 20/15/11/8/…; listede olmayan cevap
  `NOVEL_POINTS = 12`, başka sorunun cevabı `reject` (0 m).
- Eşikler: `HERD_ESCAPE = 50`, `BLACK_SHEEP = 80`. Turda en çok ~99 m toplanabildiği için 80 ulaşılabilir.

## Cevap eşleştirme
- `norm` → küçük harf, Türkçe harf sadeleştirme; `stem` → Türkçe çekim eklerini sabitlenene kadar kırpar
  ("kediler" ≈ "kedi"); `tokenKey` → kök + sıralı kelimeler (kelime sırası serbest).
- Sıra: tam eşleşme → takma ad → kök eşitliği → kelime kapsama (kısa tarafın kökleri kırpılmamış ya da
  ≥4 harf) → Levenshtein (uzun kelimede 2, kısada 1) → `reject` listesi → `plausible` → `unknown`.
- `reject` listesi soru bazında: kategori dışı bilinen cevaplar.

## Veri
- `src/questions.js` (`BASE`, 56 soru) + `src/questions.extra.js` (`EXTRA`, 144 soru) → `POOL` = 200.
  Her soru: `{ id, q, crowd: [[cevap, pay%], …], rare: [cevap, …], aliases, reject, rejectHint }`.
  Nadir cevapların payı `RARE_TOP * RARE_STEP^i` ile üretilir.
- Testler: `test/core.test.js` (eşleştirme/puan), `test/rooms.test.js`, `test/room-api.test.js`.
  Havuz tutarlılık testi 200 sorunun id/soru/cevap tekilliğini ve pay sınırlarını denetler.

## Yayın
- GitHub'a push yazma yetkisi istiyor (token salt okunur); site `node server.js` ile 12001 portunda çalışır.
