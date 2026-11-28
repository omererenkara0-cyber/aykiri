// AYKIRI — statik dosya sunucusu + isteğe bağlı dil modeli yargıcı.
//
//   npm start                      # http://localhost:3000
//   LLM_API_KEY=... LLM_BASE_URL=https://api.openai.com/v1 LLM_MODEL=gpt-4o-mini npm start
//
// Anahtar yoksa /api/judge "anahtar-yok" döner ve oyun yerel yargıçla çalışır.
// Anahtar hiçbir zaman tarayıcıya gitmez; yalnızca bu süreçte durur.

import { createServer as createHttpServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildJudgePrompt, parseJudgeReply, JUDGE_MAX_ANSWER } from "./src/judge.js";

const ROOT = fileURLToPath(new URL(".", import.meta.url));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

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

  function allowed(ip) {
    const now = Date.now();
    const b = buckets.get(ip);
    if (!b || now > b.reset) {
      buckets.set(ip, { count: 1, reset: now + 60000 });
      return true;
    }
    if (b.count >= cfg.rateLimit) return false;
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

  async function serveStatic(pathname, res) {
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
    if (!info || !info.isFile()) return sendJson(res, 404, { ok: false, reason: "yok" });

    const data = await readFile(file);
    res.writeHead(200, {
      "content-type": TYPES[extname(file)] || "application/octet-stream",
      "content-length": data.length,
      "cache-control": "no-cache",
    });
    res.end(data);
  }

  return createHttpServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");

      if (url.pathname === "/health") {
        return sendJson(res, 200, { ok: true, judge: Boolean(cfg.key) });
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
      return await serveStatic(url.pathname, res);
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
