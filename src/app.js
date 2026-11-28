import {
  matchAnswer, metersForShare, crowdLine, tierOf, metersText, missingTo,
  HERD_ESCAPE, BLACK_SHEEP,
} from "./core.js";
import { randomQuestions, QUESTIONS_PER_GAME } from "./questions.js";
import { Scene } from "./scene.js";

const $ = (id) => document.getElementById(id);
const QN = QUESTIONS_PER_GAME;
const SECONDS = 30;
const STATS_KEY = "aykiri.stats";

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
};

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
  startTimer(SECONDS);
  renderHud();
  if (!isTouch()) $("answer").focus();
}

function isTouch() { return window.matchMedia("(hover: none)").matches; }

function startTimer(seconds) {
  stopTimer();
  S.deadline = performance.now() + seconds * 1000;
  $("timerFill").style.width = "100%";
  $("timer").classList.remove("low");
  S.timer = setInterval(() => {
    const left = Math.max(0, (S.deadline - performance.now()) / 1000);
    $("timerFill").style.width = `${(left / seconds) * 100}%`;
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
  const m = matchAnswer(raw, q);

  const retry = " Süre bitmeden başka bir cevap dene!";
  if (m.kind === "reject") { rejectAnswer(`“${raw}” olmadı. ${m.reason}${retry}`); return; }
  if (m.kind === "invalid") { rejectAnswer(`“${raw}” kabul edilmedi. ${m.reason}${retry}`); return; }
  if (m.kind === "unknown") {
    rejectAnswer(`“${raw}” sürünün dağarcığında yok. Bilindik ama az söylenen bir cevap dene.`);
    return;
  }
  if (m.kind !== "crowd") return;

  S.busy = true;
  stopTimer();
  $("answer").disabled = true;
  $("send").disabled = true;
  setMsg("Sürü düşünüyor…", "");
  await sleep(340);

  const meters = metersForShare(m.share);
  const total = Math.round((S.total + meters) * 10) / 10;
  S.total = total;
  S.per.push({ q: q.q, word: m.word, meters, share: m.share, timeout: false });

  scene.setTarget(total, false);
  scene.hop();
  scene.pop(`+${metersText(meters)} m`, meters >= 12 ? "#f2d17a" : meters >= 4 ? "#e9b23c" : "#cfc6ad");

  const shareText = String(m.share).replace(".", ",");
  setMsg(`“${m.word}”: sürünün %${shareText}'i de bunu dedi. ${crowdLine(m.share)} +${metersText(meters)} m`,
    meters >= 4 ? "good" : "");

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

renderMenu();
renderHud();
showScreen("intro");
