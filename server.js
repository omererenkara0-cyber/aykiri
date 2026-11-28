// AYKIRI — statik dosya sunucusu + isteğe bağlı dil modeli yargıcı.
//
//   npm start                      # http://localhost:3000
//   LLM_API_KEY=... LLM_BASE_URL=https://api.openai.com/v1 LLM_MODEL=gpt-4o-mini npm start
//
// Anahtar yoksa /api/judge "anahtar-yok" döner ve oyun yerel yargıçla çalışır.
// Anahtar hiçbir zaman tarayıcıya gitmez; yalnızca bu süreçte durur.

import { createServer as createHttpServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildJudgePrompt, parseJudgeReply, JUDGE_MAX_ANSWER } from "./src/judge.js";
import { Rooms, RoomError, ROOM_LIMITS } from "./src/rooms.js";

const ROOT = fileURLToPath(new URL(".", import.meta.url));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const SECURITY = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "SAMEORIGIN",
  "content-security-policy": [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join("; "),
};

const HOST_RE = /^[a-z0-9.-]+(:\d+)?$/i;

/** İsteğin geldiği adres (proxy başlıkları varsa onlar). */
function siteOrigin(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  if (!HOST_RE.test(host)) return "";
  return `${proto === "https" ? "https" : "http"}://${host}`;
}

/** index.html'e mutlak canonical/og:url ekler, sosyal kart adresini tam yapar. */
function withSiteUrl(html, origin) {
  if (!origin) return html;
  const tags = `<link rel="canonical" href="${origin}/">\n<meta property="og:url" content="${origin}/">`;
  return html
    .replaceAll('content="og-image.png"', `content="${origin}/og-image.png"`)
    .replace("</head>", `${tags}\n</head>`);
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  });
  res.end(body);
}

function readJson(req, limit) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

export function createServer(env = process.env) {
  const cfg = {
    key: (env.LLM_API_KEY || "").trim(),
    base: (env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: env.LLM_MODEL || "gpt-4o-mini",
    rateLimit: Number(env.JUDGE_RATE_LIMIT || 40),
    timeoutMs: Number(env.JUDGE_TIMEOUT_MS || 7000),
  };

  const buckets = new Map();

  function allowed(ip, bucket = "judge", limit = cfg.rateLimit) {
    const now = Date.now();
    const key = `${bucket}:${ip}`;
    const b = buckets.get(key);
    if (!b || now > b.reset) {
      buckets.set(key, { count: 1, reset: now + 60000 });
      return true;
    }
    if (b.count >= limit) return false;
    b.count += 1;
    return true;
  }

  async function askJudge(question, answer) {
    const { system, user } = buildJudgePrompt(question, answer);
    let res;
    try {
      res = await fetch(`${cfg.base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key}` },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0,
          max_tokens: 120,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch {
      return { ok: false, reason: "erisilemedi" };
    }
    if (!res.ok) return { ok: false, reason: `upstream-${res.status}` };

    let data;
    try {
      data = await res.json();
    } catch {
      return { ok: false, reason: "cevap-cozulemedi" };
    }

    const parsed = parseJudgeReply(data?.choices?.[0]?.message?.content ?? "");
    if (!parsed) return { ok: false, reason: "cevap-cozulemedi" };
    return { ok: true, ...parsed };
  }

  const rooms = new Rooms({
    questionMs: Number(env.ROOM_QUESTION_MS || 20000),
    revealMs: Number(env.ROOM_REVEAL_MS || 9000),
    judge: cfg.key ? (question, answer) => askJudge(question, answer) : null,
  });

  const ROOM_PATH = /^\/api\/rooms(?:\/([A-Za-z0-9]{4,8}))?(?:\/(join|start|answer|next|leave))?$/;

  function roomFail(res, e) {
    if (e instanceof RoomError) return sendJson(res, e.status, { ok: false, reason: e.code });
    return sendJson(res, 500, { ok: false, reason: "sunucu" });
  }

  async function handleRooms(req, res, url) {
    const ip = req.socket.remoteAddress || "?";
    const m = ROOM_PATH.exec(url.pathname);
    if (!m) return sendJson(res, 404, { ok: false, reason: "yol" });

    const code = m[1] || "";
    const action = m[2] || "";

    // Oda listesi / yeni oda
    if (!code) {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, reason: "metod" });
      if (!allowed(ip, "room-create", 12)) return sendJson(res, 429, { ok: false, reason: "cok-fazla-istek" });
      const body = await readJson(req, 2048);
      if (!body) return sendJson(res, 400, { ok: false, reason: "govde" });
      try {
        return sendJson(res, 200, { ok: true, ...rooms.create(body.name) });
      } catch (e) {
        return roomFail(res, e);
      }
    }

    // Oyuncuya özel durum (istemci bunu düzenli aralıkla sorar)
    if (!action) {
      if (req.method !== "GET") return sendJson(res, 405, { ok: false, reason: "metod" });
      if (!allowed(ip, "room-state", 3000)) return sendJson(res, 429, { ok: false, reason: "cok-fazla-istek" });
      try {
        const pid = url.searchParams.get("pid") || "";
        const token = url.searchParams.get("token") || "";
        return sendJson(res, 200, rooms.state(code, pid, token));
      } catch (e) {
        return roomFail(res, e);
      }
    }

    if (req.method !== "POST") return sendJson(res, 405, { ok: false, reason: "metod" });

    const limit = action === "answer" ? 120 : action === "join" ? 20 : 60;
    if (!allowed(ip, `room-${action}`, limit)) return sendJson(res, 429, { ok: false, reason: "cok-fazla-istek" });

    const body = await readJson(req, 4096);
    if (!body) return sendJson(res, 400, { ok: false, reason: "govde" });
    const pid = typeof body.pid === "string" ? body.pid : "";
    const token = typeof body.token === "string" ? body.token : "";

    try {
      if (action === "join") return sendJson(res, 200, { ok: true, ...rooms.join(code, body.name) });
      if (action === "start") return sendJson(res, 200, rooms.start(code, pid, token));
      if (action === "answer") {
        const text = typeof body.answer === "string" ? body.answer : "";
        if (text.length > ROOM_LIMITS.answerMax) return sendJson(res, 400, { ok: false, reason: "cevap" });
        return sendJson(res, 200, await rooms.answer(code, pid, token, text));
      }
      if (action === "next") return sendJson(res, 200, rooms.next(code, pid, token));
      return sendJson(res, 200, { ok: true, ...rooms.leave(code, pid, token) });
    } catch (e) {
      return roomFail(res, e);
    }
  }

  async function serveStatic(pathname, req, res) {
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      return sendJson(res, 400, { ok: false, reason: "yol" });
    }
    if (rel.endsWith("/")) rel += "index.html";

    const file = join(ROOT, rel);
    if (!file.startsWith(ROOT)) return sendJson(res, 403, { ok: false, reason: "yol" });

    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile()) return await sendNotFound(res, req);

    const ext = extname(file);
    const raw = await readFile(file);
    // Sunucu, HTML'i isteğe göre değiştirdiği için ETag ham içerikten değil son halinden üretilir.
    const data = ext === ".html" ? Buffer.from(withSiteUrl(raw.toString("utf8"), siteOrigin(req)), "utf8") : raw;
    const etag = `"${createHash("sha1").update(data).digest("base64url").slice(0, 20)}"`;
    const headers = {
      "content-type": TYPES[ext] || "application/octet-stream",
      "cache-control": "no-cache",
      etag,
      ...SECURITY,
    };

    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }

    headers["content-length"] = data.length;
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : data);
  }

  async function sendNotFound(res, req) {
    const page = await readFile(join(ROOT, "404.html")).catch(() => null);
    if (!page) return sendJson(res, 404, { ok: false, reason: "yok" });
    res.writeHead(404, {
      "content-type": "text/html; charset=utf-8",
      "content-length": page.length,
      "cache-control": "no-cache",
      ...SECURITY,
    });
    res.end(req.method === "HEAD" ? undefined : page);
  }

  return createHttpServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");

      // Statik bir adresten (GitHub Pages gibi) bu sunucunun odalarına erişilebilsin.
      if (url.pathname === "/health" || url.pathname.startsWith("/api/")) {
        res.setHeader("access-control-allow-origin", "*");
        res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
        res.setHeader("access-control-allow-headers", "content-type");
        res.setHeader("access-control-max-age", "600");
        if (req.method === "OPTIONS") {
          res.writeHead(204).end();
          return;
        }
      }

      if (url.pathname === "/health") {
        return sendJson(res, 200, { ok: true, rooms: true, judge: Boolean(cfg.key) });
      }

      if (url.pathname.startsWith("/api/rooms")) {
        return await handleRooms(req, res, url);
      }

      if (url.pathname === "/api/judge") {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, reason: "metod" });
        if (!allowed(req.socket.remoteAddress || "?")) {
          return sendJson(res, 429, { ok: false, reason: "cok-fazla-istek" });
        }
        if (!cfg.key) return sendJson(res, 200, { ok: false, reason: "anahtar-yok" });

        const body = await readJson(req, 4096);
        if (!body) return sendJson(res, 400, { ok: false, reason: "govde" });

        const question = typeof body.question === "string" ? body.question.trim() : "";
        const answer = typeof body.answer === "string" ? body.answer.trim() : "";
        if (!question || !answer || answer.length > JUDGE_MAX_ANSWER) {
          return sendJson(res, 400, { ok: false, reason: "cevap" });
        }

        return sendJson(res, 200, await askJudge(question, answer));
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        return sendJson(res, 405, { ok: false, reason: "metod" });
      }
      return await serveStatic(url.pathname, req, res);
    } catch {
      return sendJson(res, 500, { ok: false, reason: "sunucu" });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, () => {
    const judge = process.env.LLM_API_KEY ? "açık" : "kapalı (yerel yargıç)";
    console.log(`AYKIRI http://localhost:${port} · dil modeli yargıcı ${judge}`);
  });
}
