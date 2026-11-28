# AYKIRI

Canlı (tek kişilik): https://omererenkara0-cyber.github.io/marjinal/ — odalar için sunucu sürümü gerekir.

Sürüden kaçma kelime oyunu. Herkesin aklına gelen cevabı verirsen sürüde kalırsın; kimsenin
düşünmediği cevabı bulursan sürüden uzaklaşırsın. Tür, isim ve tüm içerik özgün; başka bir
oyunun kodu, görseli veya sorusu kullanılmadı.

Tur: 200 soruluk havuzdan 5 soru, soru başına 30 saniye. 50 metrede sürüden kaçarsın, 80 metrede Kara Koyun olursun.

Puanlama birer metrelik kademelerle anlatılır: **20 m'den başlar, metre metre düşer**. Sürünün
%5'i aynı cevabı verdiyse 15 m, %12'si verdiyse 8 m, %20'si verdiyse 0 m. Böylece turda en çok ~99 m toplanabilir ve
80 m'lik Kara Koyun eşiği ulaşılabilir kalır. Sürünün listesinde olmayan ama soruya uyan cevap tahmini puan alır (nadir
olduğu için 18-20 m)
sayılır; "listede yok" diye cevap boşa gitmez. Başka bir sorunun cevabı (ör. "Bir kuruyemiş söyle"
sorusuna "zürafa") tanınır ve reddedilir: cevap sayılmaz, süre işlemeye devam eder.
Cevap yazımı esnektir: çekim ekleri ("peyniri", "kaşarlar"), çoğul/tekil, kelime sırası
("salata çoban"), kısaltmalar ("kırmızı başlıklı") ve tek harf yazım hataları affedilir.

## Çalıştırma

```bash
npm start               # http://localhost:3000
npm test                # node:test, 47 test
```

Bağımlılık yok; Node 20+ yeterli.

## Arkadaşlarla: odalar

Menüdeki **Arkadaşlarla oyna** düğmesi çok oyunculu odayı açar. Aynı 5 soru ve aynı süre
herkese gelir; cevaplar tur bitince birlikte açılır.

1. Adını yaz, **Oda kur**. Dört harfli oda kodu ve davet bağlantısı çıkar.
2. **Bağlantıyı kopyala** ile paylaş (`.../?oda=KOD`) ya da arkadaşın kodu **KOD** alanına yazıp
   **Koda katıl** desin.
3. Oda sahibi **Tur başlat** der. Soru bitince "Sıradaki soru" ile ilerlenir, süre dolarsa
   kendiliğinden geçer.
4. Sonuç ekranında sıralama ve herkesin türü görünür; **Yeni tur** aynı odada yeniden başlatır.

Puanlama tek kişilik oyunla aynı mantıkta: cevabın sürüde **yazılma ihtimali** metreyi belirler
(sürünün %1'i yazıyorsa 19 m, %5'i yazıyorsa 15 m, %9'u yazıyorsa 12 m, %18'i yazıyorsa 6 m,
%28'i yazıyorsa 0 m — 0-20 arası her tam sayı çıkabilir). Lobide aynı cevabı veren
her arkadaş 1 m daha götürür, böylece kalabalık cevap ödüllendirilmez. Sürünün listesinde olmayan
ama soruya uyan cevap en yakın bilinen cevaba benzerliğine göre tahmini puanla sayılır (nadir cevap 18-20 m); başka bir sorunun cevabı reddedilir. Metreler tur boyunca toplanır.

Odalar bellekte tutulur; süreç yeniden başlarsa odalar silinir. Boş odalar kendiliğinden
temizlenir, oda sahibi çıkarsa yönetim en eski oyuncuya geçer. Kimlik sekme başına saklanır,
sayfa yenilenirse aynı oyuncu olarak devam edilir.

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `ROOM_QUESTION_MS` | `20000` | Odada soru başına süre |
| `ROOM_REVEAL_MS` | `9000` | Cevap açıklama ekranı süresi |

Oda uçları: `POST /api/rooms`, `POST /api/rooms/:kod/join`, `GET /api/rooms/:kod`,
`POST /api/rooms/:kod/answer`, `POST /api/rooms/:kod/start`, `POST /api/rooms/:kod/next`,
`POST /api/rooms/:kod/leave`. Yanıtlar oyuncu kimliği ve jetonla yetkilendirilir; jeton
yalnızca katılan tarayıcıda durur.

## İsteğe bağlı: dil modeli yargıcı

Yerel cevap listesi bilindik cevapları sayar. Listede olmayan ama geçerli bir cevap
(örneğin "sebze" sorusuna "kereviz") modelin onayına gider. Anahtar yoksa oyun yerel
yargıçla çalışmaya devam eder, hiçbir şey bozulmaz.

```bash
LLM_API_KEY=... LLM_BASE_URL=https://api.openai.com/v1 LLM_MODEL=gpt-4o-mini npm start
```

`LLM_BASE_URL` OpenAI uyumlu her sunucu olabilir. Anahtar yalnızca sunucuda durur, tarayıcıya
gitmez. İlgili uçlar: `POST /api/judge`, `GET /health`.

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT` | `3000` | Dinlenecek port |
| `LLM_API_KEY` | boş | Boşsa yargıç kapalı |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | OpenAI uyumlu uç nokta |
| `LLM_MODEL` | `gpt-4o-mini` | Model adı |
| `JUDGE_TIMEOUT_MS` | `7000` | Model isteği zaman aşımı |
| `JUDGE_RATE_LIMIT` | `40` | IP başına dakikalık istek sınırı |

## Yayına alma

Sunucu hem statik dosyaları hem `/api/judge` ve `/api/rooms` uçlarını sunar; tek süreç yeterli.

### En kolay yol: Render (ücretsiz, alt alan adı dahil)

Depodaki `render.yaml` hazır:

1. Tek tık bağlantısı: <https://render.com/deploy?repo=https://github.com/omererenkara0-cyber/aykiri>
   (Render hesabı açıp GitHub'ı yetkilendirmen yeterli; `render.yaml` gerisini kurar.)
2. Ya da elle: [render.com](https://render.com) → **New → Blueprint** → depoyu seç → **Apply**.
3. Adres hazır: `https://aykiri-<rastgele>.onrender.com` (alt alan adı ücretsiz).

Odalar ve yargıç ucu burada çalışır. Ücretsiz plan 15 dakika boşta kalınca uyur; ilk açılış
~30 saniye sürer. Kalıcı uyanık kalmak için en ucuz ücretli plan ya da bir VPS gerekir.

Statik barındırıcılar (GitHub Pages, Netlify, Cloudflare Pages) siteyi yayınlar ama
**"Arkadaşlarla" odaları çalışmaz**: oda durumu sunucuda tutuluyor, orada Node süreci yok.

- **Node barındırma** (Render, Fly, Railway, VPS): `npm start`, port olarak `PORT` kullanılır.
- **Docker**: `docker build -t aykiri . && docker run -p 8080:8080 aykiri`
- **Statik barındırma** (GitHub Pages, Netlify, Cloudflare Pages): depo kökünü yayına ver.
  Oyun çalışır, dil modeli yargıcı devre dışı kalır (uç nokta yok), canonical etiketi eklenmez.

Yayına alırken `index.html` içindeki `og:image` ve `twitter:image` alanlarını tam adres
yapmak istersen `<meta property="og:image" content="https://alan-adin/og-image.png">`
şeklinde güncelle. Sunucu üzerinden servis edildiğinde canonical ve `og:url` otomatik
olarak isteğin geldiği adresten üretilir.

### GitHub Pages (ücretsiz, alan adı dahil)

1. GitHub'da boş ve **public** bir depo aç (ör. `aykiri`).
2. Depoyu bağla ve yükle:

```bash
git remote add origin https://github.com/<kullanici>/aykiri.git
git push -u origin master:main
```

3. Depo → **Settings → Pages → Source: Deploy from a branch → main / (root)**.
   Site birkaç dakika içinde `https://<kullanici>.github.io/aykiri/` adresinde açılır.

Dosya yolları göreli olduğu için site hem alan adının kökünde hem alt dizinde çalışır;
`.nojekyll` Jekyll işlemeyi kapatır. Statik barındırmada `/api/judge` bulunmaz, oyun
yerel yargıçla oynanır (dil modeli notu kendiliğinden gizlenir).

### Kendi alan adın

Ücretsiz seçenekler: barındırıcının verdiği alt alan adı (`aykiri.onrender.com`),
[eu.org](https://nic.eu.org) ücretsiz alan adı (onay birkaç gün sürebilir) veya
DuckDuckDNS benzeri bir alt alan adı. Kendi `.com`/`.dev` adresin yılda ~10 €.

Alan adını GitHub Pages'e bağlamak için alan adının DNS panelinde:

| Kayıt | Ad | Değer |
| --- | --- | --- |
| A | `@` | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
| CNAME | `www` | `<kullanici>.github.io` |

Sonra depo → Settings → Pages → **Custom domain** alanına alan adını yaz (bu, depoya
`CNAME` dosyası ekler), DNS yayıldıktan sonra **Enforce HTTPS**'i işaretle.

## Yapı

```
index.html            tek sayfa: menü, HUD, soru paneli, sonuç
404.html              bulunamayan yol için sayfa
style.css             tüm görünüm
og-image.png          sosyal kart (1200×630)
icon-*.png, favicon.svg
site.webmanifest      telefonda uygulama gibi açılır
server.js             statik sunucu + /api/judge + /api/rooms + /health
src/core.js           puanlama, eşikler, cevap eşleştirme
src/questions.js      200 özgün soru ve cevap havuzu (temel banka)
src/questions.extra.js  ek 144 soru; havuz ikisinden birleşir
src/scene.js          canvas sahne (prosedürel çizim)
src/app.js            oyun akışı
src/judge.js          dil modeli istemi ve yanıt ayrıştırma
src/rooms.js          oda durumu, fazlar, puanlama
src/room-ui.js        oda ekranları ve canlı yenileme
test/                 node:test dosyaları
```
