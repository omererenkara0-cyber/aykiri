// AYKIRI — oda (arkadaşlarla oynama) mantığı.
//
// Sunucuda yaşayan, bellekte tutulan odalar. Her oda kendi faz makinesini yürütür:
//   lobby → question → reveal → question → … → final
// Fazlar zaman damgasıyla ilerler; istek geldiğinde "şimdi" hesaplanıp geçiş yapılır,
// böylece ayrı zamanlayıcı tutmak gerekmez (sunucu boşta uyur, oda kaybolmaz).
//
// Puanlama odadaki gerçek oyunculara göre: aynı cevabı veren kaç kişi varsa o kadar az metre.

import { randomInt, randomBytes, randomUUID } from "node:crypto";
import { MAX_PER_QUESTION, buildAnswerIndex, matchAnswer, metersForShare, norm, tierOf } from "./core.js";
import { POOL, QUESTIONS_PER_GAME, randomQuestions } from "./questions.js";

export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // I, O, 0, 1 yok

export const ROOM_LIMITS = {
  codeLength: 5,
  maxPlayers: 8,
  minPlayers: 2,
  nameMin: 2,
  nameMax: 14,
  answerMax: 40,
  roomTtlMs: 3 * 60 * 60 * 1000, // 3 saat dokunulmayan oda silinir
  maxRooms: 400,
};

/** Sürünün listesinde olmayan ama soruya uyan cevap; tek kişiye yakın sayılır. */
export const NOVEL_POINTS = 10;

/**
 * Cevabın sürüde yazılma ihtimali (%) → kazanılan metre.
 * Sürünün %1'i yazıyorsa 19 m, %20'si yazıyorsa 0 m; lobide aynı cevabı veren her
 * arkadaş 1 m daha götürür.
 */
export function pointsForAnswer(share, sameAnswerCount = 1) {
  const n = Math.max(1, Math.floor(Number(sameAnswerCount) || 1));
  const known = share !== null && share !== undefined && Number.isFinite(Number(share));
  const base = known ? metersForShare(share) : NOVEL_POINTS;
  return Math.max(0, base - (n - 1));
}

export class RoomError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function cleanName(raw) {
  const name = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (name.length < ROOM_LIMITS.nameMin || name.length > ROOM_LIMITS.nameMax) {
    throw new RoomError(400, "isim");
  }
  if (!/\p{L}/u.test(name)) throw new RoomError(400, "isim");
  return name;
}

const token = () => randomBytes(12).toString("base64url");
const ONLINE_MS = 12_000; // bu süre içinde durum soran oyuncu "bağlı" sayılır

function newCode() {
  let out = "";
  for (let i = 0; i < ROOM_LIMITS.codeLength; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/**
 * Cevapları oyuncu sayısına göre puanlar.
 * rows: her oyuncu için tek satır (cevap yoksa "timeout", tanınmadıysa "unknown"…).
 */
export function scoreRound(players, answers) {
  const get = (id) => (answers instanceof Map ? answers.get(id) : answers[id]);
  const groups = new Map();

  for (const p of players) {
    const a = get(p.id);
    if (a && a.kind === "ok") {
      if (!groups.has(a.key)) groups.set(a.key, []);
      groups.get(a.key).push(p.id);
    }
  }

  const rows = players.map((p) => {
    const a = get(p.id);
    if (!a) return { playerId: p.id, name: p.name, answer: "", points: 0, status: "timeout", note: "Süre doldu", group: 0 };
    if (a.kind === "unknown") {
      const share = Number.isFinite(a.share) ? a.share : null;
      return {
        playerId: p.id,
        name: p.name,
        answer: a.text,
        points: share === null ? NOVEL_POINTS : pointsForAnswer(share, 1),
        share,
        estimated: true,
        status: "novel",
        note: a.note || "",
        group: 0,
      };
    }
    if (a.kind !== "ok") {
      return { playerId: p.id, name: p.name, answer: a.text, points: 0, status: a.kind, note: a.note || "", group: 0 };
    }
    const group = groups.get(a.key).length;
    const share = Number.isFinite(a.share) ? a.share : null;
    return {
      playerId: p.id,
      name: p.name,
      answer: a.word || a.text,
      points: pointsForAnswer(share, group),
      share,
      status: "ok",
      note: "",
      group,
    };
  });

  rows.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, "tr"));
  return rows;
}

export class Rooms {
  #rooms = new Map();
  #now;
  #questionMs;
  #revealMs;
  #judge;
  #pool;
  #index;
  #perGame;
  #lastSweep = 0;

  constructor({ now, questionMs = 20000, revealMs = 9000, judge = null, pool = POOL, perGame = QUESTIONS_PER_GAME } = {}) {
    this.#now = now || (() => Date.now());
    this.#questionMs = questionMs;
    this.#revealMs = revealMs;
    this.#judge = judge;
    this.#pool = pool;
    this.#perGame = perGame;
    this.#index = buildAnswerIndex(pool);
  }

  get size() {
    return this.#rooms.size;
  }

  /** Oda kur; kuran oyuncu host olur. */
  create(name) {
    this.#sweep();
    if (this.#rooms.size >= ROOM_LIMITS.maxRooms) throw new RoomError(503, "yogun");

    let code = newCode();
    while (this.#rooms.has(code)) code = newCode();

    const player = this.#newPlayer(cleanName(name));
    const t = this.#now();
    this.#rooms.set(code, {
      code,
      createdAt: t,
      touchedAt: t,
      phase: "lobby",
      hostId: player.id,
      players: [player],
      questions: [],
      qIndex: -1,
      deadline: 0,
      answers: new Map(),
      lastRound: null,
      round: 1,
    });
    return { code, playerId: player.id, token: player.token };
  }

  /** Koda katıl. */
  join(code, name) {
    const room = this.#room(code);
    this.#advance(room);
    if (room.phase !== "lobby") throw new RoomError(409, "basladi");
    if (room.players.length >= ROOM_LIMITS.maxPlayers) throw new RoomError(409, "dolu");

    const player = this.#newPlayer(cleanName(name));
    room.players.push(player);
    room.touchedAt = this.#now();
    return { code: room.code, playerId: player.id, token: player.token };
  }

  /** Odanın oyuncuya özel görünümü. */
  state(code, playerId, tokenValue) {
    const room = this.#room(code);
    const me = this.#auth(room, playerId, tokenValue);
    this.#advance(room);
    room.touchedAt = this.#now();
    return this.#snapshot(room, me);
  }

  /** Host turu başlatır. */
  start(code, playerId, tokenValue) {
    const room = this.#room(code);
    const me = this.#auth(room, playerId, tokenValue);
    this.#advance(room);
    if (me.id !== room.hostId) throw new RoomError(403, "yetki");
    if (room.phase !== "lobby" && room.phase !== "final") throw new RoomError(409, "faz");
    if (room.players.length < ROOM_LIMITS.minPlayers) throw new RoomError(409, "eksik");

    room.round += 1;
    room.questions = randomQuestions(this.#pool, this.#perGame);
    room.qIndex = 0;
    room.answers = new Map();
    room.lastRound = null;
    this.#beginQuestion(room);
    return this.#snapshot(room, me);
  }

  /** Cevap gönder (yeniden gönderilebilir, son cevap geçerli). */
  async answer(code, playerId, tokenValue, raw) {
    const room = this.#room(code);
    const me = this.#auth(room, playerId, tokenValue);
    this.#advance(room);
    if (room.phase !== "question") throw new RoomError(409, "faz");

    const text = String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, ROOM_LIMITS.answerMax);
    if (!text) throw new RoomError(400, "cevap");
    if (!norm(text)) throw new RoomError(400, "gecersiz");

    const qIndex = room.qIndex;
    const question = room.questions[qIndex];
    let verdict = this.#judgeOne(text, question);

    if (verdict.kind === "unknown" && this.#judge) {
      const judged = await this.#askJudge(question, text);
      if (judged) verdict = judged;
    }

    // Model beklenirken süre bittiyse cevap sayılmaz.
    if (room.qIndex !== qIndex || room.phase !== "question") throw new RoomError(409, "sure");

    room.answers.set(me.id, { ...verdict, text });
    room.touchedAt = this.#now();

    // Herkes cevapladıysa süreyi beklemeden açıklamaya geç.
    if (room.players.every((p) => room.answers.has(p.id))) this.#reveal(room);
    else this.#advance(room);

    return this.#snapshot(room, me);
  }

  /** Host: soruyu erken kapat ya da açıklamayı geç. */
  next(code, playerId, tokenValue) {
    const room = this.#room(code);
    const me = this.#auth(room, playerId, tokenValue);
    this.#advance(room);
    if (me.id !== room.hostId) throw new RoomError(403, "yetki");

    if (room.phase === "question") this.#reveal(room);
    else if (room.phase === "reveal") this.#nextQuestion(room);
    else throw new RoomError(409, "faz");
    return this.#snapshot(room, me);
  }

  /** Odadan çık; host giderse host devredilir. */
  leave(code, playerId, tokenValue) {
    const room = this.#room(code);
    const me = this.#auth(room, playerId, tokenValue);
    room.players = room.players.filter((p) => p.id !== me.id);
    room.answers.delete(me.id);

    if (!room.players.length) {
      this.#rooms.delete(room.code);
      return { ok: true };
    }
    if (room.hostId === me.id) room.hostId = room.players[0].id;
    room.touchedAt = this.#now();
    this.#advance(room);
    return { ok: true };
  }

  /* ---------------- iç işler ---------------- */

  #newPlayer(name) {
    return { id: randomUUID(), name, token: token(), total: 0, joinedAt: this.#now(), lastSeen: this.#now() };
  }

  #room(code) {
    const key = String(code || "").trim().toUpperCase();
    const room = this.#rooms.get(key);
    if (!room) throw new RoomError(404, "oda-yok");
    return room;
  }

  #auth(room, playerId, tokenValue) {
    const me = room.players.find((p) => p.id === playerId && p.token === tokenValue);
    if (!me) throw new RoomError(403, "kimlik");
    return me;
  }

  #judgeOne(text, question) {
    const m = matchAnswer(text, question, { index: this.#index });
    if (m.kind === "crowd") return { kind: "ok", key: norm(m.word), word: m.word, share: m.share };
    if (m.kind === "unknown") {
      return {
        kind: "unknown",
        key: norm(text),
        word: text,
        share: m.share ?? null,
        estimated: true,
        note: "Sürünün listesinde yok, kimse de demedi.",
      };
    }
    if (m.kind === "reject") return { kind: "reject", key: norm(text), word: text, note: m.reason || "" };
    return { kind: "invalid", key: norm(text), word: text, note: m.reason || "Cevap gibi görünmüyor." };
  }

  async #askJudge(question, text) {
    try {
      const v = await this.#judge(question.q, text);
      if (!v || !v.ok || !v.fits) return null;
      const share = Number.isFinite(v.share) ? v.share : null;
      return { kind: "ok", key: norm(text), word: text, share };
    } catch {
      return null;
    }
  }

  #beginQuestion(room) {
    room.phase = "question";
    room.deadline = this.#now() + this.#questionMs;
    room.answers = new Map();
  }

  #reveal(room) {
    const question = room.questions[room.qIndex];
    const rows = scoreRound(room.players, room.answers);
    for (const row of rows) {
      const p = room.players.find((x) => x.id === row.playerId);
      if (p) p.total = Math.round((p.total + row.points) * 10) / 10;
    }
    room.lastRound = {
      index: room.qIndex + 1,
      total: room.questions.length,
      question: question ? question.q : "",
      rows: rows.map((r) => ({ ...r, total: (room.players.find((p) => p.id === r.playerId) || {}).total || 0 })),
    };
    room.phase = "reveal";
    room.deadline = this.#now() + this.#revealMs;
  }

  #nextQuestion(room) {
    room.qIndex += 1;
    if (room.qIndex >= room.questions.length) {
      room.phase = "final";
      room.deadline = 0;
      room.answers = new Map();
      return;
    }
    this.#beginQuestion(room);
  }

  /** Faz geçişlerini zamana göre uygula. */
  #advance(room) {
    const now = this.#now();
    for (let guard = 0; guard < 12; guard++) {
      if (room.phase === "question") {
        if (now < room.deadline) return;
        this.#reveal(room);
        continue;
      }
      if (room.phase === "reveal") {
        if (now < room.deadline) return;
        this.#nextQuestion(room);
        continue;
      }
      return;
    }
  }

  #sweep() {
    const now = this.#now();
    if (now - this.#lastSweep < 30_000) return;
    this.#lastSweep = now;
    for (const [code, room] of this.#rooms) {
      if (now - room.touchedAt > ROOM_LIMITS.roomTtlMs) this.#rooms.delete(code);
    }
  }

  #snapshot(room, me) {
    const now = this.#now();
    me.lastSeen = now;
    const question = room.phase === "question" ? room.questions[room.qIndex] : null;
    const mine = room.answers.get(me.id);

    return {
      ok: true,
      code: room.code,
      phase: room.phase,
      round: room.round,
      hostId: room.hostId,
      youId: me.id,
      serverNow: now,
      endsAt: room.phase === "question" || room.phase === "reveal" ? room.deadline : 0,
      questionCount: room.questions.length,
      questionSeconds: Math.round(this.#questionMs / 100) / 10,
      revealSeconds: Math.round(this.#revealMs / 100) / 10,
      qIndex: room.qIndex + 1,
      question: question ? question.q : "",
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        total: p.total,
        answered: room.answers.has(p.id),
        online: now - p.lastSeen < ONLINE_MS,
        host: p.id === room.hostId,
      })),
      you: {
        id: me.id,
        name: me.name,
        total: me.total,
        answered: Boolean(mine),
        answer: mine ? mine.text : "",
        host: me.id === room.hostId,
      },
      lastRound: room.lastRound,
      final: room.phase === "final" ? this.#standings(room) : null,
    };
  }

  #standings(room) {
    return room.players
      .map((p) => ({ id: p.id, name: p.name, total: p.total, tier: tierOf(p.total).title }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "tr"));
  }
}
