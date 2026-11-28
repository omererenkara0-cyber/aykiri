// Dil modeli yargıcının istem ve yanıt yardımcıları.
// Tarayıcıya hiçbir anahtar sızmaz: bu modül yalnızca sunucuda kullanılır.

export const JUDGE_MAX_ANSWER = 40;
export const JUDGE_MIN_SHARE = 0.05;
export const JUDGE_MAX_SHARE = 6;

const SYSTEM = [
  "Türkçe bir kelime oyununda kalabalık modelisin.",
  "Oyuncu bir soruya cevap verir. Sen iki şeyi kestirirsin:",
  "1) Cevap sorulan kategoriye gerçekten giriyor mu?",
  "2) 100 kişilik bir kalabalığın yüzde kaçı aynı cevabı verirdi?",
  "Kategoriye girmeyen, uydurma ya da başka kategoriye ait cevap fits=false olur.",
  "Nadir ama gerçekten geçerli cevaplar düşük pay alır (0,1-2); herkesin aklına gelenler yüksek pay alır (15-40).",
  'Yalnızca şu JSON\'u döndür, başka hiçbir şey yazma: {"fits": true, "share": 1.2, "note": "kısa gerekçe"}',
].join("\n");

export function buildJudgePrompt(question, answer) {
  const q = String(question).slice(0, 200);
  const a = String(answer).slice(0, JUDGE_MAX_ANSWER);
  const user =
    `Soru: "${q}"\nCevap: "${a}"\n` +
    "Bu cevap soruya uyuyor mu ve kalabalığın yüzde kaçı böyle cevap verirdi?";
  return { system: SYSTEM, user };
}

export function clampShare(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(JUDGE_MAX_SHARE, Math.max(JUDGE_MIN_SHARE, n)) * 100) / 100;
}

export function parseJudgeReply(text) {
  if (typeof text !== "string") return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let data;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!data || typeof data.fits !== "boolean") return null;

  const share = clampShare(data.share);
  if (data.fits && share === null) return null;

  const note = typeof data.note === "string" ? data.note.trim().slice(0, 80) : "";
  return { fits: data.fits, share: data.fits ? share : null, note };
}
