import {
  matchAnswer, metersForMatch, metersForShare, crowdLine, tierOf, metersText, missingTo,
  buildAnswerIndex, HERD_ESCAPE, BLACK_SHEEP,
} from "./core.js?v=13";
import { POOL, randomQuestions, QUESTIONS_PER_GAME } from "./questions.js?v=13";
import { Scene } from "./scene.js?v=13";
import { initRooms, inviteCodeFromUrl, roomsAvailable } from "./room-ui.js?v=13";

const $ = (id) => document.getElementById(id);
const QN = QUESTIONS_PER_GAME;
const SECONDS = 30;
const STATS_KEY = "aykiri.stats";
const JUDGE_TRIES = 2;      // soru başına dil modeline en fazla kaç soru
const JUDGE_TIMEOUT = 9000; // ms; sunucu tarafı da en fazla ~7 sn bekler
const RETRY = " Süre bitmeden başka bir cevap dene!";

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* gizli mod: oyun yine çalışsın */ }
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const scene = new Scene($("scene"));
const INDEX = buildAnswerIndex(POOL);

const S = {
  screen: "intro",
  qs: [],
  i: 0,
  total: 0,
  per: [],
  busy: false,
  over: false,
  round: 1,
  timer: null,
  deadline: 0,
  timerTotal: SECONDS,
  judgeTries: 0,
};

let judgeState = "unknown"; // unknown | on | off (sunucuda yargıç var mı)

/* ---------------- menü ---------------- */

function renderMenu() {
  const stats = store.get(STATS_KEY, null);
  if (!stats || !stats.played) {
    $("statsLine").textContent = "Henüz istatistik yok. İlk turu sen başlat.";
    return;
  }
  const avg = stats.sum / stats.played;
  $("statsLine").textContent =
    `${stats.played} tur · en iyi ${metersText(stats.best)} m · ortalama ${metersText(avg)} m`;
}

function showScreen(name) {
  S.screen = name;
  $("intro").hidden = name !== "intro";
  $("result").hidden = name !== "result";
  const playing = name === "play";
  $("hud").hidden = !playing;
  $("dock").hidden = !playing;
}

/* ---------------- oyun ---------------- */

function startGame() {
  const stats = store.get(STATS_KEY, null);
  S.round = stats && stats.played ? stats.played + 1 : 1;
  S.qs = randomQuestions();
  S.i = 0;
  S.total = 0;
  S.per = [];
  S.busy = false;
  S.over = false;

  scene.resetScene();
  renderHud();
  showScreen("play");
  loadQuestion();
}

function loadQuestion() {
  const q = S.qs[S.i];
  if (!q) return finish();

  $("question").textContent = q.q;
  $("qcount").textContent = `SORU ${S.i + 1}/${QN}`;
  $("answer").value = "";
  $("answer").disabled = false;
  $("send").disabled = false;
  $("msg").classList.remove("bad", "good");
  $("msg").textContent = "Aklına ilk geleni değil, kimsenin düşünmediğini yaz.";
  S.judgeTries = 0;
  startTimer(SECONDS);
  renderHud();
  if (!isTouch()) $("answer").focus();
}

function isTouch() { return window.matchMedia("(hover: none)").matches; }

function startTimer(seconds, total = SECONDS) {
  stopTimer();
  S.timerTotal = total;
  S.deadline = performance.now() + seconds * 1000;
  $("timerFill").style.width = `${(seconds / total) * 100}%`;
  $("timer").classList.toggle("low", seconds <= 10);
  S.timer = setInterval(() => {
    const left = Math.max(0, (S.deadline - performance.now()) / 1000);
    $("timerFill").style.width = `${(left / S.timerTotal) * 100}%`;
    $("timer").classList.toggle("low", left <= 10);
    if (left <= 0) {
      stopTimer();
      timedOut();
    }
  }, 100);
}

function stopTimer() {
  if (S.timer) clearInterval(S.timer);
  S.timer = null;
}

/** Kalan süreyi döndürür ve sayacı durdurur (yargıç beklerken süre işlemesin). */
function pauseTimer() {
  const left = S.deadline ? Math.max(0, (S.deadline - performance.now()) / 1000) : SECONDS;
  stopTimer();
  return left;
}

/** Sayacı kalan süreyle yeniden başlatır; süre bittiyse tur ilerler. */
function resumeTimer(seconds) {
  if (S.over) return false;
  if (seconds <= 0.4) { timedOut(); return true; }
  startTimer(seconds, S.timerTotal);
  return false;
}

async function timedOut() {
  if (S.busy || S.over) return;
  S.busy = true;
  $("answer").disabled = true;
  $("send").disabled = true;
  S.per.push({ q: S.qs[S.i].q, word: "—", meters: 0, share: null, timeout: true });
  scene.pop("Süre doldu", "#e07b5f");
  setMsg("Süre doldu! Bu sorudan +0 m.", "bad");
  renderHud();
  await sleep(1400);
  S.busy = false;
  nextQuestion();
}

async function submitAnswer() {
  if (S.busy || S.over || S.screen !== "play") return;
  const raw = $("answer").value.trim();
  if (!raw) return;

  const q = S.qs[S.i];
  const m = matchAnswer(raw, q, { index: INDEX });

  if (m.kind === "reject") { rejectAnswer(`“${raw}” olmadı. ${m.reason}${RETRY}`); return; }
  if (m.kind === "invalid") { rejectAnswer(`“${raw}” kabul edilmedi. ${m.reason}${RETRY}`); return; }
  if (m.kind === "unknown") { await askHerd(raw, q, m); return; }
  if (m.kind !== "crowd") return;

  S.busy = true;
  stopTimer();
  await accept({ word: m.word, share: m.share });
}

/**
 * Sürünün listesinde olmayan cevap: yargıç varsa payı o belirler.
 * Yargıç yoksa cevap yine sayılır (NOVEL_METERS), böylece "listede yok" diye puan kaybı olmaz.
 */
async function askHerd(raw, q, m) {
  const novel = () => novelAccept(raw, m);
  if (judgeState === "off" || S.judgeTries >= JUDGE_TRIES) { await novel(); return; }

  S.judgeTries += 1;
  const left = pauseTimer();
  S.busy = true;
  $("answer").disabled = true;
  $("send").disabled = true;
  setMsg("Sürü bunu tanımadı, bir bilene soruyor…", "");

  const verdict = await askJudge(q.q, raw);
  if (!verdict) {
    if (!releaseInput(left)) await novel();
    return;
  }
  if (!verdict.fits) {
    if (!releaseInput(left)) rejectAnswer(`“${raw}” bu soruya uymuyor.${sentence(verdict.note)}${RETRY}`);
    return;
  }
  await accept({ word: raw, share: verdict.share, note: verdict.note, judged: true });
}

/** Listede olmayan cevabı küçük bir payla kabul et. */
async function novelAccept(raw, m) {
  if (S.over || S.screen !== "play") return;
  S.busy = true;
  stopTimer();
  await accept({ word: m.word || raw, share: m.share ?? null, meters: metersForMatch(m), estimated: true });
}

async function askJudge(question, answer) {
  if (judgeState === "off") return null;
  try {
    const res = await fetch("api/judge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question, answer }),
      signal: AbortSignal.timeout(JUDGE_TIMEOUT),
    });
    if (!res.ok) { judgeState = "off"; return null; }
    const data = await res.json();
    if (!data || !data.ok) { judgeState = "off"; return null; }
    judgeState = "on";
    return data;
  } catch {
    judgeState = "off";
    return null;
  }
}

/** Girdiyi açar, sayacı devam ettirir. Süre bittiyse true döner. */
function releaseInput(left) {
  S.busy = false;
  $("answer").disabled = false;
  $("send").disabled = false;
  const ended = resumeTimer(left);
  if (!ended) $("answer").focus();
  return ended;
}

/** Serbest metni cümleye çevirir: büyük harf + son nokta. */
function sentence(text) {
  const s = String(text || "").trim().replace(/\s+/g, " ");
  if (!s) return "";
  const cap = s.charAt(0).toLocaleUpperCase("tr") + s.slice(1);
  return /[.!?…]$/.test(cap) ? ` ${cap}` : ` ${cap}.`;
}

/** Kabul edilen cevabı işler. Çağıran taraf S.busy = true yapmış ve sayacı durdurmuş olmalı. */
async function accept({ word, share = null, note = "", judged = false, meters, estimated = false }) {
  $("answer").disabled = true;
  $("send").disabled = true;
  setMsg("Sürü düşünüyor…", "");
  await sleep(340);

  const q = S.qs[S.i];
  const points = meters ?? Math.round(metersForShare(share));
  const total = Math.round((S.total + points) * 10) / 10;
  S.total = total;
  S.per.push({ q: q.q, word, meters: points, share, timeout: false });

  scene.setTarget(total, false);
  scene.hop();
  scene.pop(`+${metersText(points)} m`, points >= 12 ? "#f2d17a" : points >= 4 ? "#e9b23c" : "#cfc6ad");

  let head;
  if (share === null) {
    head = `“${word}”: sürünün listesinde yok, kimse de demedi.`;
  } else {
    const shareText = String(share).replace(".", ",");
    if (judged) head = `“${word}”: sürü bunu tanıdı (%${shareText}).${sentence(note)}`;
    else if (estimated) head = `“${word}”: listede yok, tahmini yazılma ihtimali %${shareText}.`;
    else head = `“${word}”: sürünün %${shareText}'i de bunu dedi.`;
  }
  const crowd = share === null ? "" : `${crowdLine(share)} `;
  setMsg(`${head} ${crowd}+${metersText(points)} m`, points >= 4 ? "good" : "");

  renderHud();
  await sleep(1500);
  S.busy = false;
  nextQuestion();
}

function rejectAnswer(text) {
  setMsg(text, "bad");
  $("form").classList.remove("shake");
  void $("form").offsetWidth;
  $("form").classList.add("shake");
  $("answer").select();
  $("answer").focus();
}

function nextQuestion() {
  if (S.over) return;
  S.i += 1;
  if (S.i >= QN || S.i >= S.qs.length) finish();
  else loadQuestion();
}

function renderHud() {
  const t = S.total;
  scene.setDark(t >= BLACK_SHEEP);
  $("dist").textContent = metersText(t);
  $("fill").style.width = `${Math.min(100, t)}%`;
  $("dist").classList.toggle("away", t >= HERD_ESCAPE && t < BLACK_SHEEP);
  $("dist").classList.toggle("black", t >= BLACK_SHEEP);
  $("fill").classList.toggle("away", t >= HERD_ESCAPE && t < BLACK_SHEEP);
  $("fill").classList.toggle("black", t >= BLACK_SHEEP);
  $("distHint").textContent = t >= BLACK_SHEEP
    ? "Kara Koyun oldun!"
    : t >= HERD_ESCAPE
      ? `${missingTo(BLACK_SHEEP, t)} m daha: kara koyun`
      : `${missingTo(HERD_ESCAPE, t)} m daha: sürüden kaç`;
}

function setMsg(text, cls = "") {
  const el = $("msg");
  el.textContent = text;
  el.classList.remove("bad", "good");
  if (cls) el.classList.add(cls);
}

async function finish() {
  if (S.over) return;
  S.over = true;
  stopTimer();
  $("dock").hidden = true;
  $("hud").hidden = true;

  const tier = tierOf(S.total);
  scene.setTarget(S.total);
  scene.finish(tier.key);

  const result = {
    round: S.round,
    total: S.total,
    per: S.per.slice(),
    tier: tier.key,
    title: tier.title,
    line: tier.line,
  };
  saveRun(result);

  await sleep(tier.key === "away" || tier.key === "black" ? 3600 : 2100);
  showResult(result);
}

function saveRun(result) {
  const stats = store.get(STATS_KEY, { played: 0, best: 0, sum: 0, history: [] });
  stats.played += 1;
  stats.sum += result.total;
  stats.best = Math.max(stats.best, result.total);
  stats.history.push({ total: result.total, tier: result.tier });
  stats.history = stats.history.slice(-40);
  store.set(STATS_KEY, stats);
}

/* ---------------- sonuç kartı ---------------- */

function showResult(r) {
  showScreen("result");
  scene.setTarget(r.total, true);
  if (r.tier === "black") { scene.darkT = 1; scene.dark = 1; }
  scene.escape = null;

  $("rTag").textContent = `TUR ${r.round}`;
  $("rTitle").textContent = r.title;
  $("rMeters").textContent = metersText(r.total);
  $("rBars").innerHTML = r.per
    .map((p) => {
      const cls = p.timeout || !(p.meters > 0) ? "" : p.meters >= 15 ? "d4" : p.meters >= 10 ? "d3" : p.meters >= 4 ? "d2" : "d1";
      return `<i class="${cls}"></i>`;
    })
    .join("");
  $("rLine").textContent = r.total < HERD_ESCAPE
    ? `Sürüden kaçmak için ${missingTo(HERD_ESCAPE, r.total)} m eksik kaldı.`
    : r.line;

  $("rRows").innerHTML = r.per
    .map((p) => {
      const meters = p.timeout ? "+0 m" : `+${metersText(p.meters)} m`;
      const word = p.timeout ? "süre doldu" : p.word;
      return `<li><span class="rq">${escapeHtml(p.q)}</span><span class="ra">${escapeHtml(word)}</span><span class="rm">${meters}</span></li>`;
    })
    .join("");

  const stats = store.get(STATS_KEY, null);
  if (stats && stats.played) {
    const avg = stats.sum / stats.played;
    const best = r.total >= stats.best - 0.001 ? "Yeni rekor!" : `En iyin: ${metersText(stats.best)} m`;
    $("rNote").textContent = `${best} · ${stats.played} turun ortalaması ${metersText(avg)} m`;
  } else {
    $("rNote").textContent = "";
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ---------------- olaylar ---------------- */

$("form").addEventListener("submit", (e) => { e.preventDefault(); submitAnswer(); });
$("play").addEventListener("click", startGame);
$("again").addEventListener("click", startGame);
$("home").addEventListener("click", () => { renderMenu(); showScreen("intro"); });
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.screen === "result") { renderMenu(); showScreen("intro"); }
});

const rooms = initRooms({
  onEnter() {
    scene.resetScene();
    scene.setTarget(0, true);
    scene.setFocus(0.36);
  },
  onExit() {
    scene.resetScene();
    scene.setTarget(0, true);
    scene.setFocus(0.5);
  },
  onTotal(meters) {
    scene.setTarget(meters);
    scene.setDark(meters >= BLACK_SHEEP);
  },
  onFlock(list) {
    scene.setFlock(list);
  },
});

$("roomBtn").addEventListener("click", () => rooms.open(inviteCodeFromUrl()));

/** Statik barındırmada (GitHub Pages, Netlify) oda ucu yok: düğmeyi kapat. */
function noRooms() {
  // Düğme kilitlenmez: oda ekranı açılır ve sunucu uyanınca kendini düzeltir.
  $("roomBtn").title = "Oda sunucusuna şu an ulaşılamıyor; açınca yeniden denenecek.";
}

// Aynı kökende sunucu yoksa (statik barındırma) oda düğmesi uzak oda sunucusuna bağlanır.
roomsAvailable().then((ok) => {
  if (!ok) { noRooms(); return; }
  fetch("health", { cache: "no-store" })
    .then((r) => r.json())
    .then((d) => { if (d && d.judge) { judgeState = "on"; $("aiNote").hidden = false; } })
    .catch(() => {});
});

renderMenu();
renderHud();
showScreen("intro");

// Davet bağlantısıyla gelindiyse doğrudan oda ekranını aç.
if (inviteCodeFromUrl()) rooms.open(inviteCodeFromUrl());
