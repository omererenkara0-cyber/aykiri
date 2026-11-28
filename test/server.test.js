import test from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "../server.js";

/** Sahte LLM uç noktası: /v1/chat/completions'a verilen yanıtı döner. */
async function startStub(handler) {
  const server = createHttpServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => new Promise((r) => server.close(r)),
  };
}

async function startApp(env) {
  const server = createServer(env);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((r) => server.close(r)),
  };
}

function chatReply(content) {
  return (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  };
}

test("sunucu: anahtar yoksa yargıç kapalı, oyun yine çalışır", async (t) => {
  const app = await startApp({ LLM_API_KEY: "" });
  t.after(app.close);

  const health = await (await fetch(`${app.base}/health`)).json();
  assert.deepEqual(health, { ok: true, judge: false });

  const res = await fetch(`${app.base}/api/judge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "Bir meyve söyle", answer: "pitaya" }),
  });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(data, { ok: false, reason: "anahtar-yok" });
});

test("sunucu: geçerli cevabı payıyla döner, anahtarı sızdırmaz", async (t) => {
  const stub = await startStub(chatReply('{"fits": true, "share": 0.7, "note": "nadir ama geçerli"}'));
  t.after(stub.close);
  const app = await startApp({ LLM_API_KEY: "test-key", LLM_BASE_URL: stub.url });
  t.after(app.close);

  const health = await (await fetch(`${app.base}/health`)).json();
  assert.deepEqual(health, { ok: true, judge: true });

  const res = await fetch(`${app.base}/api/judge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "Bir meyve söyle", answer: "pitaya" }),
  });
  const raw = await res.text();
  assert.ok(!raw.includes("test-key"), "yanıt anahtarı sızdırıyor");
  assert.deepEqual(JSON.parse(raw), { ok: true, fits: true, share: 0.7, note: "nadir ama geçerli" });
});

test("sunucu: kategori dışı cevap fits=false döner", async (t) => {
  const stub = await startStub(chatReply('{"fits": false, "share": 0, "note": "kışlık giysi değil"}'));
  t.after(stub.close);
  const app = await startApp({ LLM_API_KEY: "k", LLM_BASE_URL: stub.url });
  t.after(app.close);

  const data = await (
    await fetch(`${app.base}/api/judge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Kışın giyilen bir şey söyle", answer: "zürafa" }),
    })
  ).json();
  assert.equal(data.ok, true);
  assert.equal(data.fits, false);
  assert.equal(data.share, null);
});

test("sunucu: model saçmalarsa veya hata verirse oyun yerel yargıca düşer", async (t) => {
  const garbage = await startStub(chatReply("Bilmiyorum ki."));
  t.after(garbage.close);
  const broken = await startStub((_req, res) => {
    res.writeHead(500, { "content-type": "application/json" });
    res.end("{}");
  });
  t.after(broken.close);

  const appGarbage = await startApp({ LLM_API_KEY: "k", LLM_BASE_URL: garbage.url });
  t.after(appGarbage.close);
  const appBroken = await startApp({ LLM_API_KEY: "k", LLM_BASE_URL: broken.url });
  t.after(appBroken.close);

  const post = (base) => fetch(`${base}/api/judge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "Bir meyve söyle", answer: "pitaya" }),
  }).then((r) => r.json());

  assert.deepEqual(await post(appGarbage.base), { ok: false, reason: "cevap-cozulemedi" });
  assert.deepEqual(await post(appBroken.base), { ok: false, reason: "upstream-500" });
});

test("sunucu: yanıt vermeyen modele zaman aşımı koyar", async (t) => {
  const slow = await startStub((_req, res) => {
    setTimeout(() => { res.writeHead(200); res.end("{}"); }, 400);
  });
  t.after(slow.close);
  const app = await startApp({ LLM_API_KEY: "k", LLM_BASE_URL: slow.url, JUDGE_TIMEOUT_MS: "80" });
  t.after(app.close);

  const t0 = Date.now();
  const data = await (
    await fetch(`${app.base}/api/judge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Bir meyve söyle", answer: "pitaya" }),
    })
  ).json();
  assert.equal(data.ok, false);
  assert.equal(data.reason, "erisilemedi");
  assert.ok(Date.now() - t0 < 380, "zaman aşımı çok geç döndü");
});

test("sunucu: hatalı istekleri reddeder", async (t) => {
  const stub = await startStub(chatReply('{"fits": true, "share": 1}'));
  t.after(stub.close);
  const app = await startApp({ LLM_API_KEY: "k", LLM_BASE_URL: stub.url });
  t.after(app.close);

  const get = await fetch(`${app.base}/api/judge`);
  assert.equal(get.status, 405);

  const long = await fetch(`${app.base}/api/judge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "Bir meyve söyle", answer: "a".repeat(41) }),
  });
  assert.equal(long.status, 400);

  const empty = await fetch(`${app.base}/api/judge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "", answer: "" }),
  });
  assert.equal(empty.status, 400);
});

test("sunucu: dakikalık istek sınırı", async (t) => {
  const stub = await startStub(chatReply('{"fits": true, "share": 1}'));
  t.after(stub.close);
  const app = await startApp({ LLM_API_KEY: "k", LLM_BASE_URL: stub.url, JUDGE_RATE_LIMIT: "1" });
  t.after(app.close);

  const body = JSON.stringify({ question: "Bir meyve söyle", answer: "pitaya" });
  const post = () => fetch(`${app.base}/api/judge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });

  assert.equal((await post()).status, 200);
  const second = await post();
  assert.equal(second.status, 429);
  assert.equal((await second.json()).ok, false);
});

test("sunucu: statik dosyaları sunar, dizin dışına çıkmayı engeller", async (t) => {
  const app = await startApp({});
  t.after(app.close);

  const home = await fetch(`${app.base}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type"), /text\/html/);
  assert.match(await home.text(), /AYKIRI/);

  const core = await fetch(`${app.base}/src/core.js`);
  assert.equal(core.status, 200);
  assert.match(core.headers.get("content-type"), /javascript/);

  const escape = await fetch(`${app.base}/..%2f..%2fetc/passwd`);
  assert.equal(escape.status, 403);

  const missing = await fetch(`${app.base}/yok.html`);
  assert.equal(missing.status, 404);
});
