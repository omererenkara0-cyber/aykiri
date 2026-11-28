// AYKIRI — odalar ekranı (arkadaşlarla oynama).
//
// Sunucu bir oda durum makinesi tutar; bu modül durumu düzenli aralıkla sorar (polling),
// fazına göre ekranı çizer ve host eylemlerini gönderir. Kimlik sekme başına (sessionStorage)
// saklanır: sayfa yenilenirse aynı oyuncu olarak devam edilir, yeni sekme temiz başlar.

import { tierOf, metersText } from "./core.js?v=13";

// Oda API'si: site kendi sunucusundaysa aynı köken, statik barındırmadaysa uzak sunucu.
const REMOTE_BASE = "https://aykiri-7zu1.onrender.com";
let apiBase = "";
const api = (path = "") => `${apiBase}/api/rooms${path}`;
const KEY = "aykiri.room";
const POLL_FAST = 900;
const POLL_SLOW = 2200;

const ERRORS = {
  "oda-yok": "Böyle bir oda yok. Kodu kontrol et.",
  dolu: "Oda dolu (en fazla 8 kişi).",
  basladi: "Bu odada tur başlamış. Kendi odanı kur.",
  isim: "Adın 2-14 harf olmalı.",
  kimlik: "Oturumun geçersiz. Yeniden katıl.",
  yetki: "Bunu yalnızca oda sahibi yapabilir.",
  faz: "Bu adım şu an geçerli değil.",
  sure: "Süre doldu, cevap sayılmadı.",
  eksik: "Başlatmak için en az 2 kişi gerek.",
  cevap: "Cevap boş olamaz.",
  gecersiz: "Bu bir cevap gibi görünmüyor.",
  "cok-fazla-istek": "Çok hızlı denedin, bir saniye bekle.",
  yogun: "Şu an çok oda var, biraz sonra dene.",
  sunucu: "Sunucuya ulaşılamadı.",
};

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const store = {
  read() {
    try {
      const raw = sessionStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  write(v) {
    try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch { /* gizli mod */ }
  },
  clear() {
    try { sessionStorage.removeItem(KEY); } catch { /* gizli mod */ }
  },
};

let hooks = { onEnter() {}, onExit() {}, onTotal() {}, onFlock() {} };
let socket = null; // { code, playerId, token, name }
let snap = null;
let clockSkew = 0; // sunucu saati - yerel saat
let pollId = null;
let tickId = null;
let lastKey = ""; // faz + soru + tur: değişince ekran yeniden çizilir
let lastQ = -1;
let lastTotal = 0;
let draft = "";

/* ---------------- yardımcılar ---------------- */

function errText(e) {
  return ERRORS[e && e.reason] || "Bir şey ters gitti, tekrar dene.";
}

async function call(path, body, method = "POST", timeoutMs = 12000) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw { reason: "sunucu" };
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    throw { reason: "sunucu" };
  }
  if (!data || !data.ok) throw { reason: (data && data.reason) || "sunucu" };
  return data;
}

function inviteLink(code) {
  return `${location.origin}${location.pathname}?oda=${code}`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    el.remove();
    return ok;
  }
}

function secondsLeft() {
  if (!snap || !snap.endsAt) return 0;
  return Math.max(0, (snap.endsAt - (Date.now() + clockSkew)) / 1000);
}

/* ---------------- dışarıya açılan ---------------- */

export function initRooms(h) {
  hooks = { ...hooks, ...h };
  return { open, close, resume: tryResume };
}

export async function open(codeFromUrl = "") {
  $("intro").hidden = true;
  $("result").hidden = true;
  $("hud").hidden = true;
  $("dock").hidden = true;
  $("rooms").hidden = false;
  hooks.onEnter();

  socket = null;
  snap = null;
  renderEntry(codeFromUrl);
  startClock();

  // Yalnızca davet linkiyle gelindiyse odaya dönülür; menüden gelince form kalır.
  const saved = store.read();
  if (!codeFromUrl || !saved || saved.code !== codeFromUrl) return;
  const seq = ++resumeSeq;
  socket = saved;
  let ok = false;
  try {
    ok = await tryResume();
  } catch {
    ok = false;
  }
  if (seq !== resumeSeq) return;
  if (!ok && $("roomBody").contains($("rCreate"))) {
    socket = null;
    snap = null;
    renderEntry(codeFromUrl);
  }
}

export function close(sendLeave = true) {
  stopPolling();
  stopWake();
  stopClock();
  const old = socket;
  socket = null;
  snap = null;
  lastKey = "";
  draft = "";
  store.clear();
  $("rooms").hidden = true;
  $("roomBody").innerHTML = "";
  $("intro").hidden = false;
  hooks.onExit();
  if (old && sendLeave) call(api(`/${old.code}/leave`), { pid: old.playerId, token: old.token }).catch(() => {});
}

async function tryResume() {
  if (!socket) return false;
  try {
    const data = await call(api(`/${socket.code}?pid=${encodeURIComponent(socket.playerId)}&token=${encodeURIComponent(socket.token)}`), null, "GET");
    snap = data;
    lastKey = "";
    render();
    startPolling();
    return true;
  } catch (e) {
    if (e.reason === "kimlik" || e.reason === "oda-yok") {
      store.clear();
      socket = null;
      return false;
    }
    throw e;
  }
}

/* ---------------- akış ---------------- */

function startPolling() {
  stopPolling();
  pollId = setTimeout(pollOnce, document.hidden ? POLL_SLOW : POLL_FAST);
}

/** Sekmeye dönünce beklemeden tazele. */
document.addEventListener("visibilitychange", () => {
  if (!socket || document.hidden) return;
  stopPolling();
  pollOnce();
});

function stopPolling() {
  if (pollId) clearTimeout(pollId);
  pollId = null;
}

async function pollOnce() {
  if (!socket) {
    pollId = setTimeout(pollOnce, POLL_FAST);
    return;
  }
  // Sekme arkada olsa da durum sorulur; yoksa oyuncu kopuk görünür.
  try {
    const data = await call(api(`/${socket.code}?pid=${encodeURIComponent(socket.playerId)}&token=${encodeURIComponent(socket.token)}`), null, "GET");
    snap = data;
    render();
  } catch (e) {
    if (e.reason === "kimlik" || e.reason === "oda-yok") {
      store.clear();
      socket = null;
      snap = null;
      lastKey = "";
      renderEntry("");
      setMsg(e.reason === "oda-yok" ? ERRORS["oda-yok"] : "Oda kapandı.");
      return;
    }
  }
  pollId = setTimeout(pollOnce, snap && snap.phase === "final" ? POLL_SLOW : POLL_FAST);
}

function startClock() {
  stopClock();
  tickId = setInterval(updateLive, 100);
}

function stopClock() {
  if (tickId) clearInterval(tickId);
  tickId = null;
}

function setMsg(text, bad = true) {
  const el = $("rMsg");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("bad", Boolean(text) && bad);
  el.classList.toggle("good", Boolean(text) && !bad);
}

/* ---------------- çizim ---------------- */

function render() {
  if (!snap) return;
  clockSkew = snap.serverNow - Date.now();
  const key = `${snap.phase}:${snap.qIndex}:${snap.round}`;
  if (key !== lastKey) {
    lastKey = key;
    if (snap.phase === "question" && snap.qIndex !== lastQ) draft = "";
    lastQ = snap.qIndex;
    lastTotal = snap.you.total;
    rebuild();
  } else {
    updateLive();
  }
  if (snap.you.total !== lastTotal) {
    lastTotal = snap.you.total;
    hooks.onTotal(snap.you.total);
  }
  hooks.onFlock(snap.phase === "lobby" ? null : flockList());
}

/** Sahne için oyuncu listesi: her oyuncu kendi metresinde bir koyun. */
function flockList() {
  return snap.players.map((p) => ({
    id: p.id,
    name: p.name,
    meters: p.total,
    mine: p.id === snap.youId,
    answered: p.answered,
    online: p.online !== false,
  }));
}

/** Üstteki canlı oyuncu şeridi: kim bağlı, kim cevapladı. */
function rosterHtml() {
  return snap.players
    .map((p) => {
      const cls = [
        "rpill",
        p.id === snap.youId ? "me" : "",
        p.online === false ? "off" : "",
        snap.phase === "question" && p.answered ? "done" : "",
      ].filter(Boolean).join(" ");
      const tick = snap.phase === "question" && p.answered ? '<b class="tick" aria-label="cevapladı">✓</b>' : "";
      return `<span class="${cls}"><i class="pdot"></i>${esc(p.name)}${tick}</span>`;
    })
    .join("");
}

function rebuild() {
  if (!snap) return renderEntry("");
  if (snap.phase === "lobby") return renderLobby();
  if (snap.phase === "question") return renderQuestion();
  if (snap.phase === "reveal") return renderReveal();
  return renderFinal();
}

let roomsReady = null; // null: bakılıyor, true: odalar var, false: hiçbir yerde yok

async function healthOk(base, ms) {
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(ms), cache: "no-store" });
    const data = await res.json();
    return Boolean(data && data.ok && data.rooms);
  } catch {
    return false;
  }
}

/**
 * Önce kendi kökenine bakar (sunucu sürümü). Yoksa uzak oda sunucusuna geçer:
 * statik barındırmada (GitHub Pages) oyun buradan, odalar oradan çalışır.
 */
async function probeRooms() {
  if (roomsReady !== null) return roomsReady;
  if (await healthOk("", 3000)) {
    apiBase = "";
    roomsReady = true;
  } else {
    apiBase = REMOTE_BASE;
    roomsReady = await healthOk(REMOTE_BASE, 20000);
  }
  return roomsReady;
}

export const roomsAvailable = probeRooms;

/** Başarısız denemeden sonra yeniden bakar (sunucu uykudan uyanmış olabilir). */
export async function retryRooms() {
  roomsReady = null;
  apiBase = "";
  return probeRooms();
}

function renderEntry(code = "") {
  const wait = roomsReady === null;
  const wake = roomsReady !== true;
  const savedRoom = store.read();
  $("roomBody").innerHTML = `
    <p class="eyebrow">arkadaşlarla</p>
    <h2 class="rtitle">Oda kur ya da koda katıl</h2>
    <p class="note">Aynı 5 soru, aynı süre. Puan cevabın sürüde ne kadar yaygın olduğuna bağlı:
      sürünün pek aklına gelmeyen cevap 20'ye yakın, hep söylenen cevap 0'a yakın.
      Lobide aynı cevabı veren her arkadaşın 1 metre götürür.</p>
    ${roomsReady === false ? `<p class="msg bad">Oda sunucusuna şu an ulaşılamıyor. Yeniden deniyorum…
      Tek kişilik oyun bu arada çalışıyor.</p>` : ""}
    ${roomsReady === null && wake ? `<p class="note waking">Oda sunucusuna bağlanılıyor…</p>` : ""}
    <label class="field"><span>Adın</span>
      <input id="rName" maxlength="14" placeholder="Örn. Deniz" autocomplete="nickname" spellcheck="false">
    </label>
    <div class="actions"><button id="rCreate" class="btn primary" type="button">Oda kur</button></div>
    <div class="join-row">
      <input id="rCode" class="code-input" maxlength="5" placeholder="KOD" aria-label="Oda kodu" autocapitalize="characters" spellcheck="false" value="${esc(code)}">
      <button id="rJoin" class="btn ghost" type="button">Koda katıl</button>
    </div>
    <p class="msg" id="rMsg"></p>
    ${savedRoom ? `<div class="actions"><button id="rResume" class="btn ghost" type="button">Kaldığın odaya dön: ${esc(savedRoom.code)}</button></div>` : ""}
    <div class="actions"><button id="rBack" class="btn ghost" type="button">Geri</button></div>
  `;
  const name = (store.read() || {}).name || "";
  if (name) $("rName").value = name;
  if (code) $("rCode").value = code.toUpperCase();

  $("rName").addEventListener("input", () => setMsg(""));
  $("rCode").addEventListener("input", (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z2-9]/g, ""); });
  $("rCreate").addEventListener("click", () => createRoom());
  $("rJoin").addEventListener("click", () => joinRoom());
  $("rCode").addEventListener("keydown", (e) => { if (e.key === "Enter") joinRoom(); });
  $("rName").addEventListener("keydown", (e) => { if (e.key === "Enter") ($("rCode").value ? joinRoom() : createRoom()); });
  $("rBack").addEventListener("click", () => close());
  if (savedRoom) $("rResume").addEventListener("click", () => resumeSaved());
  if (wait) {
    probeRooms().then(() => {
      if ($("roomBody").contains($("rCreate"))) renderEntry($("rCode") ? $("rCode").value : "");
    });
  }
  if (wake) startWake();
  else stopWake();
  startClock();
  if (window.matchMedia("(hover: hover)").matches) $("rName").focus();
}

let resumeSeq = 0;

let wakeTimer = 0;

function stopWake() {
  if (wakeTimer) clearInterval(wakeTimer);
  wakeTimer = 0;
}

/** Sunucu uykudaysa giriş ekranı açıkken 5 saniyede bir dürt. */
function startWake() {
  if (wakeTimer) return;
  let tries = 0;
  wakeTimer = setInterval(async () => {
    if (!$("roomBody") || !$("roomBody").contains($("rCreate"))) return stopWake();
    if (roomsReady === true) return stopWake();
    tries += 1;
    if (tries > 36) return stopWake();
    if (await retryRooms()) {
      stopWake();
      if ($("roomBody").contains($("rCreate"))) renderEntry($("rCode") ? $("rCode").value : "");
    }
  }, 5000);
}

/** Oda ucu hazır değilse tıklama anında bir kez daha dener. */
async function ensureRooms() {
  if (roomsReady === true) return true;
  setMsg("Oda sunucusuna bağlanılıyor…");
  if (await retryRooms()) {
    setMsg("");
    return true;
  }
  startWake();
  setMsg("Sunucu uyuyor olabilir, uyandırıyorum… (30-60 sn sürebilir)");
  return true;
}

async function resumeSaved() {
  const saved = store.read();
  if (!saved) return renderEntry("");
  resumeSeq += 1;
  if (!(await ensureRooms())) return;
  socket = saved;
  setMsg("Odaya dönülüyor…");
  let ok = false;
  try {
    ok = await tryResume();
  } catch {
    ok = false;
  }
  if (ok) return;
  socket = null;
  snap = null;
  store.clear();
  renderEntry("");
  setMsg("O oda kapanmış. Yeni oda kurabilirsin.");
}

async function createRoom() {
  resumeSeq += 1;
  if (!(await ensureRooms())) return;
  const name = $("rName").value.trim();
  if (!name) return setMsg("Adını yaz.");
  $("rCreate").disabled = true;
  setMsg("Oda kuruluyor…");
  try {
    const data = await call(api(), { name }, "POST", 75000);
    socket = { code: data.code, playerId: data.playerId, token: data.token, name };
    store.write(socket);
    snap = await call(api(`/${data.code}?pid=${encodeURIComponent(data.playerId)}&token=${encodeURIComponent(data.token)}`), null, "GET");
    lastKey = "";
    render();
    startPolling();
  } catch (e) {
    setMsg(errText(e));
  } finally {
    const b = $("rCreate");
    if (b) b.disabled = false;
  }
}

async function joinRoom() {
  resumeSeq += 1;
  const code = ($("rCode").value || "").trim().toUpperCase();
  if (code.length < 4) return setMsg("Oda kodunu yaz.");
  if (!(await ensureRooms())) return;
  const name = $("rName").value.trim();
  if (!name) return setMsg("Adını yaz.");
  $("rJoin").disabled = true;
  setMsg("Odaya katılıyorum…");
  try {
    const data = await call(api(`/${code}/join`), { name }, "POST", 75000);
    socket = { code: data.code, playerId: data.playerId, token: data.token, name };
    store.write(socket);
    snap = await call(api(`/${data.code}?pid=${encodeURIComponent(data.playerId)}&token=${encodeURIComponent(data.token)}`), null, "GET");
    lastKey = "";
    render();
    startPolling();
  } catch (e) {
    setMsg(errText(e));
  } finally {
    const b = $("rJoin");
    if (b) b.disabled = false;
  }
}

function playerChips() {
  return `<ul class="rplayers">${snap.players
    .map(
      (p) => `<li${p.id === snap.youId ? ' class="me"' : ""}>
        <i class="pdot${p.online === false ? " off" : ""}"></i>
        <span class="pname">${esc(p.name)}</span>
        ${p.host ? '<span class="tag ghost">sahip</span>' : ""}
      </li>`
    )
    .join("")}</ul>`;
}

function renderLobby() {
  const canStart = snap.you.host && snap.players.length >= 2;
  $("roomBody").innerHTML = `
    <p class="eyebrow">oda kodu</p>
    <div class="rcode-row">
      <strong class="rcode">${esc(snap.code)}</strong>
      <button class="btn ghost small" id="rCopy" type="button">Bağlantıyı kopyala</button>
    </div>
    <div id="rPlayers">${playerChips()}</div>
    <div class="actions">
      ${snap.you.host ? `<button id="rStart" class="btn primary" type="button" ${canStart ? "" : "disabled"}>Tur başlat</button>` : ""}
      <button id="rLeave" class="btn ghost" type="button">Çık</button>
    </div>
    <p class="note" id="rHint">${snap.you.host
      ? (snap.players.length < 2 ? "En az 2 kişi olunca başlatabilirsin. Kodu paylaş." : "Hazır olduğunda turu başlat.")
      : "Oda sahibinin turu başlatması bekleniyor."}</p>
    <p class="msg" id="rMsg"></p>
  `;
  $("rCopy").addEventListener("click", async () => {
    const ok = await copyText(inviteLink(snap.code));
    setMsg(ok ? `Bağlantı kopyalandı: ${inviteLink(snap.code)}` : `Bağlantı: ${inviteLink(snap.code)}`, !ok);
  });
  const start = $("rStart");
  if (start) start.addEventListener("click", () => hostAction("start", start));
  $("rLeave").addEventListener("click", () => leaveRoom());
  startClock();
}

function renderQuestion() {
  $("roomBody").innerHTML = `
    <div class="rrow-top">
      <span class="tag ghost">SORU ${snap.qIndex}/${snap.questionCount}</span>
      <span class="tag ghost" id="rCount"></span>
    </div>
    <div class="rroster" id="rRoster">${rosterHtml()}</div>
    <p class="q">${esc(snap.question)}</p>
    <form id="rForm" autocomplete="off" novalidate>
      <input id="rAnswer" maxlength="40" placeholder="Cevabını yaz…" aria-label="Cevabın" autocapitalize="off" spellcheck="false" value="${esc(draft)}">
      <button id="rSend" type="submit">Gönder</button>
    </form>
    <div class="timer" id="rTimer"><div id="rTimerFill"></div></div>
    <p class="msg" id="rMsg"></p>
    <p class="note">${snap.you.host ? '<button class="linkbtn" id="rNext" type="button">Soruyu erken kapat</button>' : "Kimseyle aynı cevabı vermemeye çalış."}</p>
  `;

  const input = $("rAnswer");
  input.addEventListener("input", () => { draft = input.value; });
  $("rForm").addEventListener("submit", (e) => {
    e.preventDefault();
    sendAnswer();
  });
  const next = $("rNext");
  if (next) next.addEventListener("click", () => hostAction("next", next));

  if (snap.you.answered) markAnswered();
  else if (window.matchMedia("(hover: hover)").matches) input.focus();
  startClock();
  updateLive();
}

function markAnswered() {
  const input = $("rAnswer");
  const send = $("rSend");
  if (input) input.disabled = true;
  if (send) send.disabled = true;
  const msg = $("rMsg");
  if (msg && snap.you.answer) {
    msg.textContent = `Cevabın kaydedildi: “${snap.you.answer}”. Diğerleri bekleniyor…`;
    msg.classList.add("good");
  }
  const roster = $("rRoster");
  if (roster) roster.innerHTML = rosterHtml();
}

async function sendAnswer() {
  const input = $("rAnswer");
  if (!input || !socket) return;
  const text = input.value.trim();
  if (!text) return setMsg("Bir cevap yaz.");
  input.disabled = true;
  if ($("rSend")) $("rSend").disabled = true;
  setMsg("Kontrol ediliyor…", false);
  try {
    snap = await call(api(`/${socket.code}/answer`), { pid: socket.playerId, token: socket.token, answer: text });
    render();
  } catch (e) {
    if (input) input.disabled = false;
    if ($("rSend")) $("rSend").disabled = false;
    setMsg(errText(e));
  }
}

const trNum = (n) => Number(n).toLocaleString("tr-TR", { maximumFractionDigits: 1 });

function renderReveal() {
  const round = snap.lastRound;
  const rows = (round ? round.rows : [])
    .map((r) => {
      const mine = r.playerId === snap.youId ? " me" : "";
      const label = r.status === "timeout" ? "—" : esc(r.answer);
      const pts = r.points > 0 ? `+${metersText(r.points)} m` : "0 m";
      const cls = r.points >= 15 ? "best" : r.points > 0 ? "mid" : "none";
      const shareLabel = r.estimated ? "tahmini yazılma ihtimali" : "yazılma ihtimali";
      const share = typeof r.share === "number" ? `<span class="rshare">${shareLabel} %${trNum(r.share)}</span>` : "";
      return `<li class="rrow${mine}">
        <span class="rname">${esc(r.name)}</span>
        <span class="rans${r.status === "ok" || r.status === "novel" ? "" : " dim"}">${label}${share}</span>
        <span class="rm ${cls}">${pts}</span>
      </li>`;
    })
    .join("");

  const mine = round && round.rows.find((r) => r.playerId === snap.youId);
  const mineLine = mine
    ? mine.points > 0
      ? `Bu soruda <b>+${metersText(mine.points)} m</b> kazandın. Toplam ${metersText(snap.you.total)} m.`
      : `Bu soruda metre yok. Toplam ${metersText(snap.you.total)} m.`
    : "";

  $("roomBody").innerHTML = `
    <p class="eyebrow">soru ${round ? round.index : snap.qIndex}/${snap.questionCount} · cevaplar</p>
    <p class="q">${esc(round ? round.question : snap.question)}</p>
    <div class="rroster" id="rRoster">${rosterHtml()}</div>
    <ul class="rrows">${rows}</ul>
    <p class="note">${mineLine}</p>
    <div class="timer" id="rTimer"><div id="rTimerFill"></div></div>
    <p class="msg" id="rMsg"></p>
    <p class="note">${snap.you.host ? '<button class="linkbtn" id="rNext" type="button">Sıradaki soru</button>' : "Sıradaki soru birazdan geliyor…"}</p>
  `;
  const next = $("rNext");
  if (next) next.addEventListener("click", () => hostAction("next", next));
  startClock();
  updateLive();
}

function renderFinal() {
  const list = snap.final || [];
  const rows = list
    .map(
      (p, i) => `<li class="${p.id === snap.youId ? "me" : ""}">
        <span class="rk">${i + 1}</span>
        <span class="rname">${esc(p.name)}</span>
        <span class="rm">${metersText(p.total)} m</span>
        <em class="rtier">${esc(p.tier)}</em>
      </li>`
    )
    .join("");
  const me = list.findIndex((p) => p.id === snap.youId);
  const mine = me >= 0 ? list[me] : null;

  $("roomBody").innerHTML = `
    <p class="eyebrow">sonuç</p>
    <h2 class="rtitle">${mine ? esc(tierOf(mine.total).title) : "Tur bitti"}</h2>
    <p class="note">${mine ? `${metersText(mine.total)} metre · ${esc(mine.tier)}` : ""}</p>
    <div class="rroster" id="rRoster">${rosterHtml()}</div>
    <ol class="rank">${rows}</ol>
    <div class="actions">
      ${snap.you.host ? '<button id="rAgain" class="btn primary" type="button">Yeni tur</button>' : ""}
      <button id="rLeave" class="btn ghost" type="button">Çık</button>
    </div>
    <p class="msg" id="rMsg"></p>
  `;
  const again = $("rAgain");
  if (again) again.addEventListener("click", () => hostAction("start", again));
  $("rLeave").addEventListener("click", () => leaveRoom());
  stopClock();
  hooks.onTotal(snap.you.total);
}

/** Sayaç ve canlı alanlar (yeniden çizmeden). */
function updateLive() {
  if (!snap) return;
  const left = secondsLeft();
  const fill = $("rTimerFill");
  if (fill) {
    const span = snap.phase === "question" ? snap.questionSeconds : snap.revealSeconds;
    const pct = span > 0 ? Math.max(0, Math.min(100, (left / span) * 100)) : 0;
    fill.style.width = `${pct}%`;
    const timer = $("rTimer");
    if (timer) timer.classList.toggle("low", snap.phase === "question" && left <= 6);
  }

  const count = $("rCount");
  if (count && snap.phase === "question") {
    const done = snap.players.filter((p) => p.answered).length;
    count.textContent = `${done}/${snap.players.length} cevapladı${left > 0 ? ` · ${Math.ceil(left)} sn` : ""}`;
  }

  const players = $("rPlayers");
  if (players && snap.phase === "lobby") players.innerHTML = playerChips();

  const roster = $("rRoster");
  if (roster) {
    const html = rosterHtml();
    if (roster.innerHTML !== html) roster.innerHTML = html;
  }

  const hint = $("rHint");
  const startBtn = $("rStart");
  if (hint && snap.phase === "lobby") {
    const ready = snap.players.length >= 2;
    hint.textContent = snap.you.host
      ? (ready ? "Hazır olduğunda turu başlat." : "En az 2 kişi olunca başlatabilirsin. Kodu paylaş.")
      : "Oda sahibinin turu başlatması bekleniyor.";
    if (startBtn) startBtn.disabled = !ready;
  }

  if (snap.phase === "question" && snap.you.answered) markAnswered();
}

async function hostAction(action, button) {
  if (!socket) return;
  if (button) button.disabled = true;
  try {
    snap = await call(api(`/${socket.code}/${action}`), { pid: socket.playerId, token: socket.token });
    draft = "";
    render();
  } catch (e) {
    // Faz yarışı (ör. sunucu zaten ilerledi) hata mesajı göstermesin:
    // taze durumu çek, faz değiştiyse sessizce yeniden çiz.
    const before = snap && snap.phase;
    try {
      const fresh = await call(api(`/${socket.code}?pid=${socket.playerId}&token=${socket.token}`));
      if (fresh.phase !== before) {
        snap = fresh;
        render();
        return;
      }
    } catch { /* yok say */ }
    setMsg(errText(e));
  } finally {
    if (button) button.disabled = false;
  }
}

function leaveRoom() {
  close(true);
}

export function inviteCodeFromUrl() {
  const params = new URLSearchParams(location.search);
  const code = (params.get("oda") || "").trim().toUpperCase();
  return /^[A-Z2-9]{4,8}$/.test(code) ? code : "";
}
