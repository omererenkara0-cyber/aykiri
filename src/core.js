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
  return entries;
}

/**
 * Oyuncunun cevabını soruya göre sınıflandırır.
 * kind: "empty" | "crowd" (bilinen cevap) | "reject" (kategori dışı)
 *     | "unknown" (sürünün tanımadığı cevap) | "invalid" (cevap gibi değil)
 */
export function matchAnswer(raw, q) {
  const s = norm(raw);
  if (!s) return { kind: "empty" };

  const entries = answerEntries(q);

  for (const e of entries) if (e.key === s) return hit(e);

  for (const [alias, canon] of Object.entries(q.aliases || {})) {
    if (norm(alias) !== s) continue;
    const e = entries.find((x) => x.key === norm(canon));
    if (e) return hit(e);
  }

  // Kelime öbeğinin kısaltılmış/uzatılmış hâli: "yağ satarım" ~ "yağ satarım bal satarım"
  for (const e of entries) {
    if (!e.key.includes(" ") && !s.includes(" ")) continue;
    const a = s.split(" ");
    const b = e.key.split(" ");
    const covers = (x, y) => x.every((t) => y.includes(t));
    if ((covers(a, b) || covers(b, a)) && s.length >= 3) return hit(e);
  }

  // Yazım hatası toleransı
  for (const e of entries) {
    const budget = s.length >= 7 ? 2 : 1;
    if (levenshtein(s, e.key, budget) <= budget) return hit(e, { fuzzy: true });
  }

  for (const r of q.reject || []) {
    const rk = norm(r);
    if (rk && (rk === s || s.includes(rk))) {
      return { kind: "reject", reason: q.rejectHint || "Bu, sorulan şeye girmiyor." };
    }
  }

  if (!plausible(s)) return { kind: "invalid", reason: "Bu bir cevap gibi görünmüyor." };
  return { kind: "unknown", word: titled(raw), reason: "Sürü bu cevabı tanımıyor." };
}

/**
 * Kalabalık payı (%) → kazanılan metre.
 * Pay %20 ve üstü 0 m; pay sıfıra yaklaştıkça 20 m'ye yaklaşır (karekök eğrisi).
 */
export function metersForShare(share, max = MAX_PER_QUESTION) {
  const s = Math.max(0, Math.min(100, Number(share) || 0));
  const u = 1 - Math.sqrt(Math.min(1, s / 20));
  return Math.round(max * u * 10) / 10;
}

/** Sürünün ne kadarının aynı cevabı verdiğini anlatan cümle. */
export function crowdLine(share) {
  if (share >= 15) return "Sürünün neredeyse tamamı bunu dedi.";
  if (share >= 8) return "Sürünün çoğu da bunu dedi.";
  if (share >= 3) return "Epey koyun bunu dedi.";
  if (share >= 1) return "Sadece birkaç koyun bunu dedi.";
  return "Neredeyse kimsenin aklına gelmedi!";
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
