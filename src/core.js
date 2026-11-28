// AYKIRI — çekirdek mantık.
// Hepsi saf fonksiyon: tarayıcıda da, node testlerinde de aynı sonucu verir.

export const MAX_PER_QUESTION = 20;
export const HERD_ESCAPE = 50;
export const BLACK_SHEEP = 80;

const FOLD = { "ı": "i", "ş": "s", "ğ": "g", "ü": "u", "ö": "o", "ç": "c", "â": "a", "î": "i", "û": "u" };

/** Cevabı karşılaştırmak için sadeleştir: küçük harf, Türkçe harflerin latin karşılığı, noktalama yok. */
export function norm(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[ışğüöçâîû]/g, (c) => FOLD[c] || c)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

// Türkçe çekim ekleri: "peyniri" ~ "peynir", "elmalar" ~ "elma", "muzu" ~ "muz".
// Uzun ekler önce denenir; kök en az 3 harf kalacak şekilde kırpılır.
const SUFFIXES = [
  "larından", "lerinden", "larıyla", "leriyle", "larının", "lerinin", "larını", "lerini",
  "lardan", "lerden", "ların", "lerin", "ları", "leri", "lar", "ler",
  "ımızı", "imizi", "umuzu", "ümüzü", "ımız", "imiz", "umuz", "ümüz",
  "ınız", "iniz", "unuz", "ünüz", "sının", "sinin", "sunun", "sünün",
  "sından", "sinden", "sunda", "sünden", "ndan", "nden",
  "sını", "sini", "sunu", "sünü", "nın", "nin", "nun", "nün",
  "ımı", "imi", "umu", "ümü", "sı", "si", "su", "sü",
  "dan", "den", "tan", "ten", "nda", "nde", "yla", "yle",
  "lık", "lik", "luk", "lük", "sız", "siz", "suz", "süz",
  "ya", "ye", "da", "de", "ta", "te", "ın", "in", "un", "ün",
  "cı", "ci", "cu", "cü", "ı", "i", "u", "ü", "a", "e",
].sort((a, b) => b.length - a.length);

/**
 * Tek kelimenin kökü: çekim eklerini sabitlenene kadar kırpar.
 * "kediler" → "ked" ve "kedi" → "ked": tekil/çoğul aynı köke iner.
 */
export function stem(token) {
  let s = token;
  for (let pass = 0; pass < 4; pass++) {
    const suf = SUFFIXES.find((x) => s.endsWith(x) && s.length - x.length >= 3);
    if (!suf) break;
    s = s.slice(0, -suf.length);
  }
  return s;
}

/** Kelimeleri kök + kırpıldı mı bilgisiyle ayır. */
function parts(key) {
  return String(key).split(" ").map((raw) => {
    const st = stem(raw);
    return { raw, st, cut: st !== raw };
  });
}

/** Cevabın kelime sırasından bağımsız, köklerine indirgenmiş anahtarı. */
export function tokenKey(key) {
  return String(key).split(" ").map(stem).sort().join(" ");
}

const NOISE = new Set([
  "bilmiyorum", "bos", "yok", "hicbirsey", "hic", "abc", "abcd", "asdf", "asd", "qwe", "qwer",
  "test", "deneme", "xxx", "aaa", "bbb", "cevap", "pas",
]);

const KEYROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

/** Klavye sırası boşaltması mı ("asdf", "qwer" gibi)? */
function keyboardMash(s) {
  const t = s.replace(/ /g, "");
  return KEYROWS.some((row) => {
    for (let i = 0; i + 4 <= row.length; i++) {
      const chunk = row.slice(i, i + 4);
      if (t.includes(chunk) || t.includes([...chunk].reverse().join(""))) return true;
    }
    return false;
  });
}

/** Edit uzaklığı; max'tan büyükse erken çıkar. */
export function levenshtein(a, b, max = Infinity) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** "Kabul edilebilir bir cevap gibi mi" — uzunluk, harf sayısı, spam kontrolü. */
export function plausible(s) {
  if (s.length < 2 || s.length > 40) return false;
  if (s.split(" ").length > 6) return false;
  if (s.replace(/[^a-z]/g, "").length < 2) return false;
  if (NOISE.has(s)) return false;
  if (/(.)\1{3,}/.test(s)) return false;
  if (keyboardMash(s)) return false;
  return true;
}

function titled(raw) {
  const t = String(raw).trim().replace(/\s+/g, " ");
  return t.charAt(0).toLocaleUpperCase("tr-TR") + t.slice(1);
}

function hit(entry, extra = {}) {
  return { kind: "crowd", word: entry.word, share: entry.share, ...extra };
}

const RARE_TOP = 0.9;   // listedeki nadir cevapların en yüksek payı (%)
const RARE_STEP = 0.8;  // her nadir cevap bir öncekinden bu kadar daha az bilinir

/** Sorunun tüm bilinen cevapları: popülerler + nadirler (payları sırayla azalır). */
export function answerEntries(q) {
  const entries = q.crowd.map(([word, share]) => ({ word, share, key: norm(word) }));
  (q.rare || []).forEach((word, i) => {
    const share = Math.round(RARE_TOP * Math.pow(RARE_STEP, i) * 100) / 100;
    entries.push({ word, share, key: norm(word) });
  });
  for (const e of entries) e.tokens = tokenKey(e.key);
  return entries;
}

/**
 * Oyuncunun cevabını soruya göre sınıflandırır.
 * kind: "empty" | "crowd" (bilinen cevap) | "reject" (kategori dışı)
 *     | "unknown" (sürünün tanımadığı cevap) | "invalid" (cevap gibi değil)
 */
export function matchAnswer(raw, q, opts = {}) {
  const s = norm(raw);
  if (!s) return { kind: "empty" };

  const entries = answerEntries(q);
  const sTokens = tokenKey(s);

  for (const e of entries) if (e.key === s) return hit(e);

  for (const [alias, canon] of Object.entries(q.aliases || {})) {
    if (norm(alias) !== s) continue;
    const e = entries.find((x) => x.key === norm(canon));
    if (e) return hit(e);
  }

  // Çekim eki farkı: "peyniri" ~ "peynir", "elmalar" ~ "elma", "muzu" ~ "muz".
  for (const e of entries) if (e.tokens === sTokens) return hit(e, { fuzzy: true });

  // Kelime öbeğinin kısaltılmış/uzatılmış hâli: "yağ satarım" ~ "yağ satarım bal satarım"
  for (const e of entries) {
    if (!e.key.includes(" ") && !s.includes(" ")) continue;
    const a = parts(s);
    const b = parts(e.key);
    // Kısa tarafta kırpılmış kısa kökler olmasın: "salatalık" (sal) "salata"ya kaymasın.
    const small = a.length <= b.length ? a : b;
    if (!small.every((p) => p.st.length >= 4 || !p.cut)) continue;
    const covers = (x, y) => x.every((t) => y.some((u) => u.st === t.st));
    if (covers(a, b) || covers(b, a)) return hit(e);
  }

  // Yazım hatası toleransı
  for (const e of entries) {
    const budget = s.length >= 7 ? 2 : 1;
    if (levenshtein(s, e.key, budget) <= budget) return hit(e, { fuzzy: true });
  }

  for (const r of q.reject || []) {
    const rk = norm(r);
    if (!rk) continue;
    if (rk === s || s.includes(rk) || tokenKey(rk) === sTokens) {
      return { kind: "reject", reason: q.rejectHint || "Bu, sorulan şeye girmiyor." };
    }
  }

  if (!plausible(s)) return { kind: "invalid", reason: "Bu bir cevap gibi görünmüyor." };

  // Listede yok: başka bir sorunun cevabıysa bu soruya girmiyor demektir.
  const seen = opts.index ? opts.index.get(s) : null;
  if (seen) {
    for (const [id, text] of seen) {
      if (id === q.id) continue;
      return {
        kind: "reject",
        word: titled(raw),
        reason: `Bu cevap “${text}” sorusunun cevabı.`,
      };
    }
  }

  return {
    kind: "unknown",
    word: titled(raw),
    share: estimateShare(s, q),
    estimated: true,
    reason: "Sürü bu cevabı tanımıyor.",
  };
}

const CROWD_FULL = 28;  // bu paya ulaşan cevap 0 m
const CROWD_CURVE = 0.8; // eğri: orta banttaki cevaplar 0-20 arasını eşit doldursun

/**
 * Kalabalık payı (%) → kazanılan metre.
 * 0-20 arası her tam sayı çıkabilir: %1 → 19, %5 → 15, %9 → 12, %18 → 6, %28 ve üstü → 0.
 * Eğri sayesinde %20'yi geçen cevaplar hep 0'a çakılmaz, orta bant da boş kalmaz.
 */
export function metersForShare(share, max = MAX_PER_QUESTION) {
  const s = Math.max(0, Math.min(100, Number(share) || 0));
  const u = 1 - Math.pow(Math.min(1, s / CROWD_FULL), CROWD_CURVE);
  return Math.min(max, Math.max(0, Math.round(max * u)));
}

/** Sürünün ne kadarının aynı cevabı verdiğini anlatan cümle. */
export function crowdLine(share) {
  if (share >= 15) return "Sürünün neredeyse tamamı bunu dedi.";
  if (share >= 8) return "Sürünün çoğu da bunu dedi.";
  if (share >= 3) return "Epey koyun bunu dedi.";
  if (share >= 1) return "Sadece birkaç koyun bunu dedi.";
  return "Neredeyse kimsenin aklına gelmedi!";
}

/** Listede olmayan ama geçerli cevap: sürü tanımadı, oyuncu yine de aykırı sayılır. */
export const NOVEL_METERS = 10;
const NOVEL_FLOOR = 0.15; // sürünün hiç yazmadığı cevaba verilecek en düşük pay (%)

function bigrams(text) {
  const t = String(text).replace(/ /g, "_");
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

function diceCoef(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const x of A) if (B.has(x)) shared += 1;
  return (2 * shared) / (A.size + B.size);
}

/** İki cevabın yazılış/kök olarak ne kadar yakın olduğu: 0 (alakasız) – 1 (aynı). */
function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  const head = (prefix / Math.max(a.length, b.length)) * 0.75;
  const ta = new Set(a.split(" ").map(stem));
  const tb = new Set(b.split(" ").map(stem));
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  const overlap = shared / Math.max(1, new Set([...ta, ...tb]).size);
  return Math.max(diceCoef(a, b), head, overlap);
}

/**
 * Sürünün listesinde olmayan cevap için pay tahmini.
 * En yakın bilinen cevaba ne kadar benziyorsa o kadar yaygın sayılır; hiç benzemiyorsa
 * kimsenin yazmadığı kabul edilip tavana yakın puan alır. Böylece her listede olmayan
 * cevap aynı puanı almaz.
 */
export function estimateShare(raw, q) {
  const key = norm(raw);
  if (!key) return NOVEL_FLOOR;
  let bestSim = 0;
  let bestShare = NOVEL_FLOOR;
  for (const e of answerEntries(q)) {
    const sim = similarity(key, e.key);
    if (sim > bestSim) {
      bestSim = sim;
      bestShare = e.share;
    }
  }
  const share = bestShare * bestSim + NOVEL_FLOOR * (1 - bestSim);
  return Math.max(NOVEL_FLOOR, Math.round(share * 100) / 100);
}
/**
 * Eşleşme sonucu → tam sayı metre. Sürünün listesinde olmayan ama soruya uyan cevap
 * sıfır değil küçük pay alır; başka bir sorunun cevabı ise reddedilir (0 m).
 * Tam sayı: tur özetindeki satırların toplamı ekrandaki toplamla birebir tutsun.
 */
export function metersForMatch(m, max = MAX_PER_QUESTION) {
  if (!m) return 0;
  if (m.kind === "crowd") return Math.round(metersForShare(m.share, max));
  if (m.kind === "unknown") {
    return typeof m.share === "number" ? Math.round(metersForShare(m.share, max)) : NOVEL_METERS;
  }
  return 0;
}

/** Havuzdaki tüm cevapların ters indeksi: normalize cevap → (soru id → soru metni). */
export function buildAnswerIndex(pool = []) {
  const index = new Map();
  const add = (word, q) => {
    const k = norm(word);
    if (!k) return;
    if (!index.has(k)) index.set(k, new Map());
    index.get(k).set(q.id, q.q);
  };
  for (const q of pool) {
    for (const [word] of q.crowd || []) add(word, q);
    for (const word of q.rare || []) add(word, q);
    for (const alias of Object.keys(q.aliases || {})) add(alias, q);
  }
  return index;
}

export const TIERS = [
  { key: "black", min: BLACK_SHEEP, title: "Kara Koyun", line: "Sürünün tamamen dışındasın. Kimse senin gibi düşünmedi." },
  { key: "away", min: HERD_ESCAPE, title: "Sürüden Kaçtın", line: "Kendi patikanı buldun; sürü artık seni tutamaz." },
  { key: "half", min: 20, title: "Yarı Aykırı", line: "Bazen sürüden ayrıldın, bazen sürüye uydun." },
  { key: "herd", min: 0, title: "Sürünün İçinde", line: "Herkes gibi düşündün; sürü seni bırakmadı." },
];

export function tierOf(total) {
  return TIERS.find((t) => total >= t.min) || TIERS[TIERS.length - 1];
}

/** Metreleri ekranda okunur yaz: eşiğin hemen altında ondalık korunur (49,6 gibi). */
export function metersText(t) {
  const near = (edge) => t >= edge - 0.5 && t < edge;
  if (near(HERD_ESCAPE) || near(BLACK_SHEEP)) return String(Math.floor(t * 10) / 10).replace(".", ",");
  return String(Math.round(t));
}

/** Hedefe kaç metre kaldı (ekrandaki sayıyla toplamı tam hedef etsin). */
export function missingTo(target, t) {
  return t >= target - 0.5
    ? String(Math.round((target - Math.floor(t * 10) / 10) * 10) / 10).replace(".", ",")
    : String(target - Math.round(t));
}
