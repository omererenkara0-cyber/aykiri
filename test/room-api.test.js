import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../server.js";
import { POOL } from "../src/questions.js";
import { pointsForAnswer } from "../src/rooms.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startApp(env = {}) {
  const server = createServer(env);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    close: () => new Promise((r) => server.close(r)),
    post: (path, body) =>
      fetch(base + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body ?? {}),
      }).then(async (r) => ({ status: r.status, body: await r.json() })),
    get: (path) => fetch(base + path).then(async (r) => ({ status: r.status, body: await r.json() })),
  };
}

const state = (app, code, p) => app.get(`/api/rooms/${code}?pid=${p.playerId}&token=${p.token}`);

function answerFor(questionText) {
  const q = POOL.find((x) => x.q === questionText);
  assert.ok(q, `soru havuzda bulunamadı: ${questionText}`);
  return q.crowd[q.crowd.length - 1];
}

test("oda API: kur, katıl, oyna, final", async (t) => {
  const app = await startApp({ ROOM_QUESTION_MS: "400", ROOM_REVEAL_MS: "150" });
  t.after(app.close);

  const host = await app.post("/api/rooms", { name: "Ada" });
  assert.equal(host.status, 200);
  const { code, playerId, token } = host.body;
  assert.match(code, /^[A-Z2-9]{5}$/);

  const guest = await app.post(`/api/rooms/${code}/join`, { name: "Bora" });
  assert.equal(guest.status, 200);
  assert.equal(guest.body.code, code);

  let s = await state(app, code, host.body);
  assert.equal(s.body.phase, "lobby");
  assert.equal(s.body.players.length, 2);
  assert.equal(s.body.players.find((p) => p.id === playerId).host, true);

  // Katılma sırası: lobide olmayan isimler
  const badName = await app.post(`/api/rooms/${code}/join`, { name: "x" });
  assert.equal(badName.status, 400);
  assert.equal(badName.body.reason, "isim");

  const started = await app.post(`/api/rooms/${code}/start`, { pid: playerId, token });
  assert.equal(started.body.phase, "question");
  assert.equal(started.body.qIndex, 1);
  assert.equal(started.body.questionCount, 5);

  let total = 0;
  // 5 soruyu iki oyuncuyla oyna
  for (let i = 1; i <= 5; i++) {
    const q = await state(app, code, host.body);
    assert.equal(q.body.phase, "question");
    assert.equal(q.body.qIndex, i);

    const [word, share] = answerFor(q.body.question);
    const a1 = await app.post(`/api/rooms/${code}/answer`, { pid: host.body.playerId, token, answer: word });
    assert.equal(a1.status, 200);

    const a2 = await app.post(`/api/rooms/${code}/answer`, { pid: guest.body.playerId, token: guest.body.token, answer: word });
    assert.equal(a2.status, 200);
    assert.equal(a2.body.phase, "reveal", "iki cevap gelince açıklama başlar");
    assert.equal(a2.body.lastRound.index, i);
    assert.equal(a2.body.lastRound.rows.length, 2);
    const rows = a2.body.lastRound.rows;
    assert.equal(rows.length, 2);
    for (const r of rows) {
      assert.equal(r.points, pointsForAnswer(r.share, 2), "puan cevabın yazılma ihtimalinden gelir");
      assert.ok(r.points >= 0 && r.points <= 20);
    }
    assert.equal(rows[0].points, rows[1].points, "ikisi de aynı cevabı verdi");
    total += rows[0].points;

    if (i < 5) {
      await sleep(450);
      const next = await state(app, code, host.body);
      assert.equal(next.body.phase, "question");
      assert.equal(next.body.qIndex, i + 1);
    }
  }

  await sleep(450);
  const final = await state(app, code, guest.body);
  assert.equal(final.body.phase, "final");
  assert.equal(final.body.final.length, 2);
  assert.equal(final.body.final[0].total, total);
  assert.ok(final.body.final[0].tier.length > 0);
});

test("oda API: hatalar ve süre dolması", async (t) => {
  const app = await startApp({ ROOM_QUESTION_MS: "150", ROOM_REVEAL_MS: "100" });
  t.after(app.close);

  assert.equal((await app.get("/api/rooms")).status, 405);
  assert.equal((await app.post("/api/rooms", { name: "" })).status, 400);
  const missing = await app.get("/api/rooms/ZZZZZ?pid=a&token=b");
  assert.equal(missing.status, 404);
  assert.equal(missing.body.reason, "oda-yok");

  const { code, playerId, token } = (await app.post("/api/rooms", { name: "Ada" })).body;
  assert.equal((await state(app, code, { playerId, token: "yanlis" })).status, 403);

  // Tek kişiyle başlatılamaz
  const lonely = await app.post(`/api/rooms/${code}/start`, { pid: playerId, token });
  assert.equal(lonely.status, 409);
  assert.equal(lonely.body.reason, "eksik");

  const guest = (await app.post(`/api/rooms/${code}/join`, { name: "Bora" })).body;
  await app.post(`/api/rooms/${code}/start`, { pid: playerId, token });

  await sleep(200); // soru süresi geçti
  const late = await app.post(`/api/rooms/${code}/answer`, { pid: playerId, token, answer: "elma" });
  assert.equal(late.status, 409);
  const revealed = await state(app, code, { playerId, token });
  assert.equal(revealed.body.phase, "reveal");
  assert.equal(revealed.body.lastRound.rows.every((r) => r.status === "timeout"), true);

  // Host çıkarsa oda devam eder, son kişi de çıkarsa kapanır
  await app.post(`/api/rooms/${code}/leave`, { pid: playerId, token });
  const still = await state(app, code, guest);
  assert.equal(still.status, 200);
  assert.equal(still.body.hostId, guest.playerId, "host devredildi");

  await app.post(`/api/rooms/${code}/leave`, { pid: guest.playerId, token: guest.token });
  const gone = await state(app, code, guest);
  assert.equal(gone.status, 404);
});
