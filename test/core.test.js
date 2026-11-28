import test from "node:test";
import assert from "node:assert/strict";

import {
  norm, levenshtein, plausible, matchAnswer, answerEntries, metersForShare, crowdLine, tierOf,
  metersText, missingTo, metersForMatch, buildAnswerIndex, stem, tokenKey,
  MAX_PER_QUESTION, HERD_ESCAPE, BLACK_SHEEP, NOVEL_METERS,
} from "../src/core.js";
import { POOL, randomQuestions, QUESTIONS_PER_GAME } from "../src/questions.js";

const fruit = POOL.find((q) => q.id === "meyve");
const cat = POOL.find((q) => q.id === "kedi-ismi");
const hero = POOL.find((q) => q.id === "super-kahraman");
const city = POOL.find((q) => q.id === "sehir");

test("norm: Türkçe harfler ve noktalama sadeleşir", () => {
  assert.equal(norm("  ÇİLEK!  "), "cilek");
  assert.equal(norm("IŞIK"), "isik");
  assert.equal(norm("İstanbul"), "istanbul");
  assert.equal(norm("yağ satarım, bal satarım"), "yag satarim bal satarim");
  assert.equal(norm("   "), "");
  assert.equal(norm(null), "");
});

test("levenshtein: mesafe doğru, max aşılınca erken döner", () => {
  assert.equal(levenshtein("elma", "elma"), 0);
  assert.equal(levenshtein("elma", "elme"), 1);
  assert.equal(levenshtein("elma", "armut"), 4);
  assert.equal(levenshtein("elma", "armut", 2), 3);
});

test("plausible: spam ve boş cevapları eler", () => {
  assert.equal(plausible(norm("pitaya")), true);
  assert.equal(plausible(norm("bilmiyorum")), false);
  assert.equal(plausible(norm("a")), false);
  assert.equal(plausible(norm("aaaaaaaa")), false);
  assert.equal(plausible(norm("1 2 3")), false);
});

test("matchAnswer: kalabalık cevabı bulur ve payını döner", () => {
  const m = matchAnswer("Elma", fruit);
  assert.equal(m.kind, "crowd");
  assert.equal(m.word, "elma");
  assert.equal(m.share, 26.4);
});

test("matchAnswer: yazım hatasını affeder", () => {
  const m = matchAnswer("karpuuz", fruit);
  assert.equal(m.kind, "crowd");
  assert.equal(m.word, "karpuz");
  assert.ok(m.fuzzy);
});

test("matchAnswer: takma adları tanır", () => {
  const spidey = matchAnswer("spiderman", hero);
  assert.equal(spidey.kind, "crowd");
  assert.equal(spidey.word, "örümcek adam");

  const amerika = matchAnswer("Amerika", POOL.find((q) => q.id === "ulke"));
  assert.equal(amerika.word, "abd");
});

test("matchAnswer: kelime öbeğinin kısa hâlini kabul eder", () => {
  const masal = POOL.find((q) => q.id === "masal");
  const short = matchAnswer("kırmızı başlıklı", masal);
  assert.equal(short.kind, "crowd");
  assert.equal(short.word, "kırmızı başlıklı kız");

  const long = matchAnswer("kırmızı başlıklı kız masalı", masal);
  assert.equal(long.kind, "crowd");
  assert.equal(long.word, "kırmızı başlıklı kız");
});

test("matchAnswer: kategori dışı cevabı reddeder", () => {
  const m = matchAnswer("kaplan", cat);
  assert.equal(m.kind, "reject");
  assert.match(m.reason, /kedi ismi/);

  const t = matchAnswer("Türkiye", city);
  assert.equal(t.kind, "reject");
});

test("matchAnswer: nadir listedeki cevap yüksek puan verir", () => {
  const m = matchAnswer("pitaya", fruit);
  assert.equal(m.kind, "crowd");
  assert.equal(m.word, "pitaya");
  assert.ok(m.share < 1, `pay ${m.share} nadir sayılmadı`);
  assert.ok(metersForShare(m.share) >= 15);

  // nadir listesi sıralı: son madde en nadiri
  const entries = answerEntries(fruit);
  assert.ok(entries[entries.length - 1].share < entries.find((e) => e.word === "pitaya").share);
});

test("matchAnswer: sürünün tanımadığı cevap kabul edilmez", () => {
  const m = matchAnswer("mandalina", POOL.find((q) => q.id === "muzik-aleti"));
  assert.equal(m.kind, "unknown");
  assert.match(m.reason, /tanımıyor/);

  const z = matchAnswer("Zürafa", POOL.find((q) => q.id === "kis-giysisi"));
  assert.equal(z.kind, "unknown");
});

test("stem / tokenKey: Türkçe çekim ekleri kırpılır", () => {
  const pairs = [["peyniri", "peynir"], ["elmalar", "elma"], ["muzu", "muz"], ["kediler", "kedi"], ["kaşarları", "kaşar"]];
  for (const [a, b] of pairs) assert.equal(stem(a), stem(b), `${a} ~ ${b}`);
  assert.equal(stem("tulum"), "tulum");
  assert.equal(tokenKey("salata çoban"), tokenKey("çoban salata"));
});

test("matchAnswer: çekim eki, çoğul ve kelime sırasını affeder", () => {
  const cheese = POOL.find((q) => q.id === "peynir");
  assert.equal(matchAnswer("kaşarı", cheese).word, "kaşar");
  assert.equal(matchAnswer("kaşarlar", cheese).word, "kaşar");
  assert.equal(matchAnswer("tulum peynirleri", cheese).word, "tulum");

  const salad = POOL.find((q) => q.id === "salata");
  assert.equal(matchAnswer("salata çoban", salad).word, "çoban salata");
});

test("matchAnswer: listede olmayan cevap sıfır değil, küçük pay alır", () => {
  const index = buildAnswerIndex(POOL);
  const nuts = POOL.find((q) => q.id === "kuruyemis");
  const music = POOL.find((q) => q.id === "muzik-aleti");

  const fresh = matchAnswer("keçiboynuzu", nuts, { index });
  assert.equal(fresh.kind, "unknown");
  assert.ok(metersForMatch(fresh) >= 15, `listede olmayan cevap nadir sayılır, gelen: ${metersForMatch(fresh)}`);
  assert.equal(fresh.estimated, true);
  assert.ok(matchAnswer("kalimba", music, { index }).share > 0);
  assert.equal(metersForMatch({ kind: "unknown" }), NOVEL_METERS, "pay yoksa eski sabit değer");
  assert.ok(metersForMatch({ kind: "crowd", share: 26 }) <= 2, "en popüler cevap neredeyse boş");
});

test("matchAnswer: başka sorunun cevabı reddedilir, puan vermez", () => {
  const index = buildAnswerIndex(POOL);
  const nuts = POOL.find((q) => q.id === "kuruyemis");

  // "zürafa" Afrika hayvanı sorusunun cevabı; kuruyemiş sorusuna girmiyor.
  const stray = matchAnswer("zürafa", nuts, { index });
  assert.equal(stray.kind, "reject");
  assert.match(stray.reason, /sorusunun cevabı/);
  assert.equal(metersForMatch(stray), 0);

  // Aynı kelime kendi sorusunda normal cevap sayılır.
  const own = POOL.find((q) => q.id === "afrika-hayvani");
  assert.equal(matchAnswer("zürafa", own, { index }).kind, "crowd");
});

test("matchAnswer: anlamsız girdi kabul edilmez", () => {
  assert.equal(matchAnswer("!!!", fruit).kind, "empty");
  assert.equal(matchAnswer("asdfghjkl", fruit).kind, "invalid");
});

test("metersForShare: kalabalık cevap 0 m, nadir cevap tavana yakın", () => {
  assert.equal(metersForShare(40), 0);
  assert.equal(metersForShare(100), 0);
  assert.ok(metersForShare(26.4) <= 2, "en popüler cevap neredeyse boş");
  assert.ok(metersForShare(0.15) > 18);
  assert.ok(metersForShare(0) <= MAX_PER_QUESTION);

  // monoton: pay azaldıkça metre artar
  let prev = -1;
  for (const s of [30, 15, 8, 4, 2, 1, 0.2]) {
    const m = metersForShare(s);
    assert.ok(m >= prev, `${s}% için ${m} m beklenenden az`);
    prev = m;
  }
});

test("puanlar birer metrelik kademelerde tam sayı", () => {
  let prev = Infinity;
  for (let s = 0; s <= 100; s += 0.5) {
    const m = metersForShare(s);
    assert.ok(Number.isInteger(m), `${s}% pay için ${m} tam sayı değil`);
    assert.ok(m >= 0 && m <= MAX_PER_QUESTION, `${s}% pay için ${m} aralık dışı`);
    assert.ok(m <= prev, `${s}% pay için ${m} m, önceki ${prev} m'den büyük`);
    prev = m;
  }
  assert.equal(metersForShare(0), 20);
  assert.equal(metersForShare(5), 15);
  assert.equal(metersForShare(19), 5);
  assert.equal(metersForShare(30), 0);
});

test("0-20 arası her metre değeri çıkabilir", () => {
  const seen = new Set();
  for (let s = 0; s <= 60; s += 0.1) seen.add(metersForShare(s));
  assert.equal(seen.size, MAX_PER_QUESTION + 1, `bulunan değerler: ${[...seen].sort((a, b) => a - b).join(",")}`);
});

test("tierOf: eşikler 0 / 20 / 50 / 80", () => {
  assert.equal(tierOf(0).key, "herd");
  assert.equal(tierOf(19.9).key, "herd");
  assert.equal(tierOf(20).key, "half");
  assert.equal(tierOf(HERD_ESCAPE).key, "away");
  assert.equal(tierOf(BLACK_SHEEP).key, "black");
  assert.equal(tierOf(99).title, "Kara Koyun");
});

test("metersText / missingTo: eşik altında ondalık korunur, toplam eşiği tutar", () => {
  assert.equal(metersText(49.6), "49,6");
  assert.equal(metersText(49.2), "49");
  assert.equal(metersText(79.7), "79,7");
  assert.equal(metersText(12.4), "12");
  assert.equal(missingTo(HERD_ESCAPE, 49.6), "0,4");
  assert.equal(missingTo(HERD_ESCAPE, 43), "7");
  assert.equal(missingTo(BLACK_SHEEP, 63), "17");
});

test("crowdLine: pay düştükçe anlatım sertleşir", () => {
  assert.match(crowdLine(26), /neredeyse tamamı/);
  assert.match(crowdLine(0.2), /kimsenin aklına gelmedi/);
});

test("tur soruları: 5 farklı soru döner", () => {
  const qs = randomQuestions();
  assert.equal(qs.length, QUESTIONS_PER_GAME);
  assert.equal(new Set(qs.map((q) => q.id)).size, QUESTIONS_PER_GAME);
  assert.ok(POOL.length >= 200, `havuz küçük: ${POOL.length}`);
});

test("soru havuzu tutarlı: id tekil, paylar 0-100, cevaplar tekil", () => {
  const ids = new Set();
  for (const q of POOL) {
    assert.ok(!ids.has(q.id), `tekrar eden id: ${q.id}`);
    ids.add(q.id);
    assert.ok(q.q.length > 5, `${q.id} sorusu çok kısa`);
    assert.ok(Array.isArray(q.crowd) && q.crowd.length >= 2, `${q.id} kalabalık listesi eksik`);
    const words = new Set();
    for (const [word, share] of q.crowd) {
      assert.ok(typeof word === "string" && word.length > 1, `${q.id}: cevap metni bozuk`);
      assert.ok(share > 0 && share <= 60, `${q.id}/${word}: pay ${share} aralık dışı`);
      const key = norm(word);
      assert.ok(!words.has(key), `${q.id}: ${word} iki kez var`);
      words.add(key);
    }
    for (const r of q.reject || []) {
      assert.ok(!words.has(norm(r)), `${q.id}: ${r} hem cevap hem ret listesinde`);
    }
    for (const [i, word] of (q.rare || []).entries()) {
      const key = norm(word);
      assert.ok(word.length > 1, `${q.id}: nadir cevap metni bozuk`);
      assert.ok(!words.has(key), `${q.id}: ${word} hem popüler hem nadir listede`);
      words.add(key);
      if (i > 0) {
        const prev = answerEntries({ crowd: q.crowd, rare: q.rare.slice(0, i) })[q.crowd.length + i - 1];
        const cur = answerEntries({ crowd: q.crowd, rare: q.rare.slice(0, i + 1) })[q.crowd.length + i];
        assert.ok(cur.share < prev.share, `${q.id}: nadir paylar azalmıyor (${word})`);
      }
    }
  }
});
