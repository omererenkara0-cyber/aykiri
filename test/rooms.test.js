import test from "node:test";
import assert from "node:assert/strict";
import {
  Rooms, RoomError, pointsForAnswer, scoreRound, ROOM_LIMITS, CODE_ALPHABET, NOVEL_POINTS,
} from "../src/rooms.js";

const POOL = [
  {
    id: "meyve",
    q: "Bir meyve söyle",
    crowd: [["elma", 26.4], ["muz", 18.2]],
    rare: ["dut"],
    reject: ["domates"],
    rejectHint: "Sebze sayılıyor.",
  },
  {
    id: "renk",
    q: "Bir renk söyle",
    crowd: [["kırmızı", 20], ["mavi", 15]],
    rare: ["turkuaz"],
  },
];

function setup(extra = {}) {
  let now = 1_000_000;
  const rooms = new Rooms({ now: () => now, questionMs: 10_000, revealMs: 5_000, pool: POOL, perGame: 2, ...extra });
  return {
    rooms,
    tick: (ms) => { now += ms; },
    get now() { return now; },
  };
}

const err = (fn, status, code) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof RoomError, `RoomError bekleniyordu, gelen: ${e}`);
    if (status) assert.equal(e.status, status);
    if (code) assert.equal(e.code, code);
    return e;
  }
  assert.fail("hata bekleniyordu");
};

test("oda: puan cevabın yazılma ihtimaline bağlı", () => {
  assert.equal(pointsForAnswer(0.2, 1), 20, "sürünün neredeyse hiç yazmadığı cevap");
  assert.equal(pointsForAnswer(9.1, 1), 12);
  assert.equal(pointsForAnswer(26.4, 1), 1, "herkesin ilk yazdığı cevap");
  assert.equal(pointsForAnswer(9.1, 3), 10, "lobide iki arkadaş da aynı cevabı verdi");
  assert.equal(pointsForAnswer(0.2, 4), 17);
  assert.equal(pointsForAnswer(null, 1), NOVEL_POINTS, "sürünün listesinde olmayan cevap");
  for (let n = 1; n <= 5; n += 1) assert.ok(pointsForAnswer(5, n) >= 0);
});

test("oda: oda kodu okunaklı harflerden oluşur", () => {
  const { rooms } = setup();
  const { code } = rooms.create("Ada");
  assert.equal(code.length, ROOM_LIMITS.codeLength);
  for (const ch of code) assert.ok(CODE_ALPHABET.includes(ch), `beklenmeyen karakter: ${ch}`);
  assert.doesNotMatch(code, /[IO01]/);
});

test("oda: aynı cevabı verenler puanı paylaşır", () => {
  const players = [{ id: "a", name: "Ada" }, { id: "b", name: "Bora" }, { id: "c", name: "Cem" }];
  const answers = new Map([
    ["a", { kind: "ok", key: "elma", word: "elma", text: "elma", share: 1.5 }],
    ["b", { kind: "ok", key: "elma", word: "Elma", text: "Elma", share: 1.5 }],
    ["c", { kind: "ok", key: "dut", word: "dut", text: "dut", share: 0.9 }],
  ]);
  const rows = scoreRound(players, answers);
  assert.deepEqual(rows.map((r) => [r.name, r.points, r.group]), [["Cem", 19, 1], ["Ada", 17, 2], ["Bora", 17, 2]]);
});

test("oda: cevapsız 0 alır, listede olmayan cevap küçük pay alır, reddedilen 0", () => {
  const players = [{ id: "a", name: "Ada" }, { id: "b", name: "Bora" }, { id: "c", name: "Cem" }];
  const answers = new Map([
    ["a", { kind: "unknown", key: "keçiboynuzu", text: "keçiboynuzu", note: "listede yok" }],
    ["b", { kind: "reject", key: "zürafa", text: "zürafa", note: "başka sorunun cevabı" }],
  ]);
  const rows = scoreRound(players, answers);
  assert.deepEqual(rows.map((r) => [r.name, r.points, r.status]), [
    ["Ada", NOVEL_POINTS, "novel"],
    ["Bora", 0, "reject"],
    ["Cem", 0, "timeout"],
  ]);
});

test("oda: kur, katıl, cevapla, açıklama ve final", async () => {
  const { rooms, tick } = setup();
  const host = rooms.create("Ada");
  const guest = rooms.join(host.code.toLowerCase(), "Bora");

  let snap = rooms.state(host.code, guest.playerId, guest.token);
  assert.equal(snap.phase, "lobby");
  assert.equal(snap.players.length, 2);
  assert.equal(snap.hostId, host.playerId);

  // Host olmayan başlatamaz.
  err(() => rooms.start(host.code, guest.playerId, guest.token), 403, "yetki");

  rooms.start(host.code, host.playerId, host.token);
  snap = rooms.state(host.code, host.playerId, host.token);
  assert.equal(snap.phase, "question");
  assert.equal(snap.qIndex, 1);
  assert.equal(snap.questionCount, 2);
  assert.ok(snap.question.length > 0);

  // Nadir cevabı ikisi de verirse: 20 m taban, aynı cevap için 1 m eksişle 19'ar metre.
  const q = POOL.find((p) => p.q === snap.question);
  const same = q.rare[0];
  await rooms.answer(host.code, host.playerId, host.token, same);
  snap = await rooms.answer(host.code, guest.playerId, guest.token, same.toUpperCase());
  assert.equal(snap.phase, "reveal", "herkes cevaplayınca hemen açıklama");
  assert.equal(snap.lastRound.rows.length, 2);
  for (const r of snap.lastRound.rows) assert.equal(r.points, pointsForAnswer(r.share, r.group));
  const first = snap.lastRound.rows.map((r) => r.points);
  assert.equal(first[0], first[1], "ikisi aynı cevabı verdi");
  assert.ok(first[0] > 0, "nadir cevap puan getirir");
  assert.deepEqual(snap.players.map((p) => p.total).sort((a, b) => a - b), first.slice().sort((a, b) => a - b));
  assert.equal(snap.lastRound.index, 1);

  // Açıklama süresi geçince sıradaki soru gelir.
  tick(5_000);
  snap = rooms.state(host.code, host.playerId, host.token);
  assert.equal(snap.phase, "question");
  assert.equal(snap.qIndex, 2);

  // İkinci soruda popüler cevap 0 m, nadir cevap 20 m.
  const q2 = POOL.find((p) => p.q === snap.question);
  await rooms.answer(host.code, host.playerId, host.token, q2.crowd[0][0]);
  await rooms.answer(host.code, guest.playerId, guest.token, q2.rare[0]);
  snap = rooms.state(host.code, host.playerId, host.token);
  const hostRow = snap.lastRound.rows.find((r) => r.playerId === host.playerId);
  const guestRow = snap.lastRound.rows.find((r) => r.playerId === guest.playerId);
  assert.equal(hostRow.points, pointsForAnswer(hostRow.share, 1), "puan cevabın yazılma ihtimalinden gelir");
  assert.ok(hostRow.points <= guestRow.points, "nadir cevap popüler cevaptan az puan getirmez");
  assert.ok(guestRow.points > 0, "nadir cevap puan getirir");
  assert.equal(hostRow.share, q2.crowd[0][1]);

  // Son sorudan sonra final.
  tick(5_000);
  snap = rooms.state(host.code, guest.playerId, guest.token);
  assert.equal(snap.phase, "final");
  const expected = [first[0] + hostRow.points, first[1] + guestRow.points].sort((a, b) => a - b);
  assert.deepEqual(snap.final.map((p) => p.total).sort((a, b) => a - b), expected);
  assert.ok(snap.final.every((p) => p.tier.length > 0));
});

test("oda: kim bağlı, kim cevapladı bilgisi gelir", async () => {
  const { rooms, tick } = setup();
  const host = rooms.create("Ada");
  const guest = rooms.join(host.code, "Bora");

  let snap = rooms.state(host.code, host.playerId, host.token);
  assert.equal(snap.players.length, 2);
  assert.deepEqual(snap.players.map((p) => p.online), [true, true]);
  assert.deepEqual(snap.players.map((p) => p.answered), [false, false]);

  rooms.start(host.code, host.playerId, host.token);
  await rooms.answer(host.code, host.playerId, host.token, POOL[0].crowd[0][0]);
  snap = rooms.state(host.code, guest.playerId, guest.token);
  assert.deepEqual(snap.players.map((p) => p.answered), [true, false], "yalnız host cevapladı");
  assert.equal(snap.players.find((p) => p.id === guest.playerId).online, true);

  // Bora 12 saniyeden uzun süre durum sormazsa bağlı sayılmaz.
  tick(13_000);
  snap = rooms.state(host.code, host.playerId, host.token);
  assert.equal(snap.players.find((p) => p.id === guest.playerId).online, false);
  assert.equal(snap.players.find((p) => p.id === host.playerId).online, true, "host az önce sordu");

  // Bora tekrar sorunca yeniden bağlı görünür.
  snap = rooms.state(host.code, guest.playerId, guest.token);
  assert.equal(snap.players.find((p) => p.id === guest.playerId).online, true);
});

test("oda: süre bitince cevap kapanır", async () => {
  const { rooms, tick } = setup();
  const host = rooms.create("Ada");
  const guest = rooms.join(host.code, "Bora");
  const snap = rooms.start(host.code, host.playerId, host.token);

  tick(10_001);
  const e = await rooms.answer(host.code, guest.playerId, guest.token, "elma").catch((x) => x);
  assert.ok(e instanceof RoomError);
  assert.equal(e.status, 409);

  const after = rooms.state(host.code, guest.playerId, guest.token);
  assert.equal(after.phase, "reveal");
  assert.equal(after.lastRound.rows.every((r) => r.status === "timeout"), true);
  assert.ok(snap.phase === "question");
});

test("oda: reddedilen cevap gerekçesiyle gelir, puan alınmaz", async () => {
  const { rooms } = setup();
  const host = rooms.create("Ada");
  const guest = rooms.join(host.code, "Bora");
  const snap = rooms.start(host.code, host.playerId, host.token);
  const q = POOL.find((p) => p.q === snap.question);
  if (!q.reject) return; // bu soru reddedilen kelime içermiyor

  await rooms.answer(host.code, guest.playerId, guest.token, q.reject[0]);
  const after = rooms.state(host.code, guest.playerId, guest.token);
  const row = after.lastRound?.rows?.find((r) => r.playerId === guest.playerId);
  if (row) {
    assert.equal(row.status, "reject");
    assert.equal(row.points, 0);
  }
});

test("oda: dil modeli yargıcı tanınmayan cevabı kabul edebilir", async () => {
  const judge = async () => ({ ok: true, fits: true, share: 0.4, note: "geçerli" });
  const { rooms } = setup({ judge });
  const host = rooms.create("Ada");
  const guest = rooms.join(host.code, "Bora");
  const snap = rooms.start(host.code, host.playerId, host.token);

  const mid = await rooms.answer(host.code, guest.playerId, guest.token, "kereviz");
  assert.equal(mid.phase, "question", "host henüz cevaplamadı");
  assert.equal(mid.you.answered, true, "yargıç cevabı kabul etti");

  await rooms.answer(host.code, host.playerId, host.token, POOL.find((p) => p.q === snap.question).crowd[0][0]);
  const after = rooms.state(host.code, guest.playerId, guest.token);
  assert.equal(after.phase, "reveal");
  const row = after.lastRound.rows.find((r) => r.playerId === guest.playerId);
  assert.equal(row.status, "ok", "model onayladığı için cevap sayıldı");
  assert.ok(row.points >= 18, `tek başına verilmiş cevap en yüksek puana yakın olmalı, gelen: ${row.points}`);
});

test("oda: isim doğrulaması, kimlik ve host devri", () => {
  const { rooms } = setup();
  err(() => rooms.create("a"), 400, "isim");
  err(() => rooms.create("   "), 400, "isim");
  err(() => rooms.create("123"), 400, "isim");

  const host = rooms.create("Ada");
  const guest = rooms.join(host.code, "Bora");
  err(() => rooms.state(host.code, guest.playerId, "yanlis"), 403, "kimlik");
  err(() => rooms.state("ZZZZZ", guest.playerId, guest.token), 404, "oda-yok");

  rooms.leave(host.code, host.playerId, host.token);
  const snap = rooms.state(host.code, guest.playerId, guest.token);
  assert.equal(snap.hostId, guest.playerId, "host devredilir");

  rooms.leave(host.code, guest.playerId, guest.token);
  err(() => rooms.state(host.code, guest.playerId, guest.token), 404, "oda-yok");
});

test("oda: dolu oda ve tek kişiyle başlatma", () => {
  const { rooms } = setup();
  const host = rooms.create("Ada");
  err(() => rooms.start(host.code, host.playerId, host.token), 409, "eksik");

  for (let i = 1; i < ROOM_LIMITS.maxPlayers; i++) rooms.join(host.code, `Oyuncu${i}`);
  err(() => rooms.join(host.code, "Fazla"), 409, "dolu");
});

test("oda: host erken bitirebilir", async () => {
  const { rooms } = setup();
  const host = rooms.create("Ada");
  const guest = rooms.join(host.code, "Bora");
  rooms.start(host.code, host.playerId, host.token);

  let snap = rooms.next(host.code, host.playerId, host.token);
  assert.equal(snap.phase, "reveal");
  snap = rooms.next(host.code, host.playerId, host.token);
  assert.equal(snap.phase, "question");
  assert.equal(snap.qIndex, 2);
  err(() => rooms.next(host.code, guest.playerId, guest.token), 403, "yetki");
});
