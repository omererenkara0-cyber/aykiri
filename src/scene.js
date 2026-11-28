// AYKIRI — sahne: tepeden görünüm bir mera, sürünün etrafında mesafe halkaları.
// Bütün çizimler prosedürel; hiçbir hazır görsel kullanılmıyor.

const TAU = Math.PI * 2;
const FLOCK_BASE_M = 5.5; // odalarda koyun sürünün hemen dışında başlar
const DIR = -Math.PI / 2 + 0.34; // sürü, oyuncunun sağ-üstünde durur
const HERD_N = 16;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INK = "#1b211d";

export class Scene {
  constructor(canvas) {
    this.cv = canvas;
    this.g = canvas.getContext("2d");
    this.W = 1; this.H = 1; this.dpr = 1;

    this.dist = 0;      // hedef metre
    this.shown = 0;     // ekranda yumuşayan metre
    this.dark = 0; this.darkT = 0;
    this.zoom = 22;
    this.cam = { x: 0, y: 0 };
    this.center = { x: 0.5, y: 0.5 }; // sahne merkezinin ekrandaki yeri (kesir)
    this.time = 0; this.last = 0;
    this.pops = []; this.dust = [];
    this.escape = null;
    this.pulse50 = 0; this.pulse80 = 0;
    this.was50 = false; this.was80 = false;

    const rnd = rng(7);
    this.herd = Array.from({ length: HERD_N }, () => ({
      x: (rnd() - 0.5) * 4.6,
      y: (rnd() - 0.5) * 3.8,
      ph: rnd() * TAU,
      tw: rnd() * 0.6 - 0.3,
      scale: 0.8 + rnd() * 0.24,
    }));
    this.player = { hop: 0, hopT: 0 };
    this.flock = null; // odalarda: oyuncu başına bir koyun

    this.resize = this.resize.bind(this);
    addEventListener("resize", this.resize);
    this.resize();

    this.tick = this.tick.bind(this);
    requestAnimationFrame(this.tick);
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = this.cv.clientWidth || window.innerWidth;
    this.H = this.cv.clientHeight || window.innerHeight;
    this.dpr = dpr;
    this.cv.width = Math.round(this.W * dpr);
    this.cv.height = Math.round(this.H * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  resetScene() {
    this.flock = null;
    this.dist = 0; this.shown = 0;
    this.dark = 0; this.darkT = 0;
    this.escape = null;
    this.pops.length = 0; this.dust.length = 0;
    this.was50 = this.was80 = false;
    this.pulse50 = this.pulse80 = 0;
  }

  setTarget(m, instant = false) {
    if (this.flock) return;
    this.dist = Number(m) || 0;
    if (instant) this.shown = this.dist;
  }

  setDark(on) {
    this.darkT = on ? 1 : 0;
  }

  finish(tierKey) {
    if (tierKey === "away" || tierKey === "black") {
      this.escape = { t: 0, dustAcc: 0 };
    }
    if (tierKey === "black") this.darkT = 1;
  }

  /**
   * Odalarda görünüm: sürü ortada durur, her oyuncunun koyunu kendi metresi kadar
   * uzakta, yelpaze şeklinde durur. `list` null ise tek kişilik görünüme döner.
   */
  setFlock(list) {
    if (!list) {
      this.flock = null;
      return;
    }
    this.center = { x: 0.5, y: 0.32 }; // oda kartı altta: sürü üst yarıda kalsın
    const prev = this.flock || new Map();
    const next = new Map();
    list.forEach((p, i) => {
      const old = prev.get(p.id);
      const shown = old ? old.shown : 0;
      const gained = old ? p.meters > old.meters + 0.05 : false;
      next.set(p.id, {
        id: p.id,
        name: p.name,
        mine: Boolean(p.mine),
        answered: Boolean(p.answered),
        online: p.online !== false,
        meters: Number(p.meters) || 0,
        shown,
        index: i,
        hopT: gained ? 1 : (old ? old.hopT : 0),
        hop: 0,
      });
    });
    this.flock = next;
  }

  /** Koyunun sürü merkezinden uzaklığı: kimse sürünün tam üstünde durmasın. */
  flockRadius(shown) {
    return FLOCK_BASE_M + shown;
  }

  flockAngle(i, n) {
    const spread = Math.min(3.0, 0.9 * Math.max(0, n - 1));
    const step = n > 1 ? spread / (n - 1) : 0;
    return DIR + Math.PI + (i - (n - 1) / 2) * step;
  }

  flockHerd() {
    const w = this.wander();
    return { x: w.x * 0.5, y: w.y * 0.4 };
  }

  updateFlock(dt) {
    const herd = this.flockHerd();
    let maxShown = 8;
    let mx = 0, my = 0;
    const n = this.flock.size;

    for (const p of this.flock.values()) {
      p.shown += (p.meters - p.shown) * Math.min(1, dt * 4.5);
      if (Math.abs(p.meters - p.shown) < 0.05) p.shown = p.meters;
      p.hopT = Math.max(0, p.hopT - dt * 2.4);
      p.hop = Math.sin((1 - p.hopT) * Math.PI) * 0.24 * p.hopT;
      const a = this.flockAngle(p.index, n);
      const r = this.flockRadius(p.shown);
      mx += Math.cos(a) * r / n;
      my += Math.sin(a) * r / n;
      maxShown = Math.max(maxShown, r);
    }

    if (maxShown >= 50 && !this.was50) { this.was50 = true; this.pulse50 = 1; }
    if (maxShown < 49) this.was50 = false;
    if (maxShown >= 80 && !this.was80) { this.was80 = true; this.pulse80 = 1; }
    if (maxShown < 79) this.was80 = false;
    this.pulse50 = Math.max(0, this.pulse50 - dt * 0.7);
    this.pulse80 = Math.max(0, this.pulse80 - dt * 0.7);

    const zoomTarget = clamp((Math.min(this.W, this.H) * 0.72) / (maxShown * 2), 4, 40);
    const k = Math.min(1, dt * 4);
    this.zoom += (zoomTarget - this.zoom) * k;
    this.cam.x += (herd.x + mx * 0.62 - this.cam.x) * k;
    this.cam.y += (herd.y + my * 0.62 - this.cam.y) * k;
  }

  drawFlock() {
    const g = this.g, W = this.W, H = this.H, z = this.zoom;
    const herd = this.flockHerd();
    const n = this.flock.size;

    g.clearRect(0, 0, W, H);
    const viewW = W / z, viewH = H / z;
    this.paintGround(this.cam.x - viewW / 2, this.cam.y - viewH / 2, viewW, viewH);

    this.ring(herd, 50, "50 m · sürü sınırı", "rgba(248,240,214,.5)", this.pulse50);
    this.ring(herd, 80, "80 m · kara koyun", "rgba(255,196,92,.5)", this.pulse80);

    const hc = this.proj(herd.x, herd.y);
    this.drawHerd(herd);

    const list = [...this.flock.values()]
      .map((p) => {
        const a = this.flockAngle(p.index, n);
        const r = this.flockRadius(p.shown);
        return { ...p, wx: herd.x + Math.cos(a) * r, wy: herd.y + Math.sin(a) * r, a };
      })
      .sort((x, y) => x.wy - y.wy);

    // sürüden her koyuna soluk iz
    g.save();
    g.strokeStyle = "rgba(247,242,231,.18)";
    g.lineWidth = Math.max(1, z * 0.045);
    g.setLineDash([z * 0.26, z * 0.34]);
    for (const p of list) {
      if (p.shown < 1) continue;
      const s = this.proj(p.wx, p.wy);
      g.beginPath();
      g.moveTo(hc.x, hc.y);
      g.lineTo(s.x, s.y);
      g.stroke();
    }
    g.restore();

    for (const p of list) {
      const s = this.proj(p.wx, p.wy);
      if (s.x < -120 || s.x > W + 120 || s.y < -120 || s.y > H + 120) continue;
      g.save();
      if (!p.online) g.globalAlpha = 0.45;
      this.sheep(s.x, s.y, clamp(z * (p.mine ? 1.02 : 0.9), 18, 46), p.a + Math.PI, {
        dark: p.mine ? this.dark : 0,
        scarf: p.mine ? "#e9b23c" : null,
        glow: p.mine && this.dark < 0.5,
        bob: -p.hop,
      });
      g.restore();
      const col = (p.index % 3) - 1;
      this.nameTag(s.x + col * 46, s.y - Math.max(24, z * 0.7) - Math.floor(p.index / 3) * 22, p);
    }

    // --- toz, uçuşan yazılar ve kenar karartması
    for (const d of this.dust) {
      const s = this.proj(d.x, d.y);
      const a = 1 - d.t / d.life;
      g.fillStyle = `rgba(233,226,205,${0.35 * a})`;
      g.beginPath();
      g.arc(s.x, s.y, d.r * z * (1 + d.t * 1.6), 0, TAU);
      g.fill();
    }
    for (const p of this.pops) {
      const u = p.t / p.life;
      const s = this.proj(p.x, p.y - u * 1.4);
      const a = u < 0.15 ? u / 0.15 : 1 - Math.max(0, (u - 0.6) / 0.4);
      g.save();
      g.globalAlpha = clamp(a, 0, 1);
      g.font = `800 ${Math.max(13, Math.min(26, z * 0.9))}px ui-sans-serif, system-ui, sans-serif`;
      g.textAlign = "center";
      g.lineWidth = 4;
      g.strokeStyle = "rgba(20,28,22,.45)";
      g.strokeText(p.text, s.x, s.y);
      g.fillStyle = p.color;
      g.fillText(p.text, s.x, s.y);
      g.restore();
    }

    const vig = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.34, W / 2, H / 2, Math.max(W, H) * 0.78);
    vig.addColorStop(0, "rgba(12,20,15,0)");
    vig.addColorStop(1, "rgba(12,20,15,.55)");
    g.fillStyle = vig;
    g.fillRect(0, 0, W, H);
  }

  /** Koyunun üstündeki isim etiketi: isim, metre ve cevap verdiyse tik. */
  nameTag(x, y, p) {
    const g = this.g;
    const label = `${p.answered ? "✓ " : ""}${p.name}${p.mine ? " (sen)" : ""} · ${Math.round(p.shown)} m`;
    g.save();
    g.font = "700 13px ui-sans-serif, system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const w = g.measureText(label).width + 18;
    g.globalAlpha = p.online ? 1 : 0.6;
    g.fillStyle = p.mine ? "rgba(233,178,60,.92)" : "rgba(20,28,22,.68)";
    this.roundRect(x - w / 2, y - 12, w, 23, 11);
    g.fill();
    if (p.mine) {
      g.strokeStyle = "rgba(20,28,22,.35)";
      g.lineWidth = 1;
      g.stroke();
    }
    g.fillStyle = p.mine ? "#20261f" : "#f7f2e7";
    g.fillText(label, x, y - 0.5);
    g.restore();
  }

  pop(text, color) {
    const p = this.playerPos();
    this.pops.push({ text, color, x: p.x, y: p.y - 0.9, t: 0, life: 1.5 });
  }

  hop() {
    this.player.hopT = 1;
  }

  wander() {
    const t = this.time;
    return {
      x: Math.sin(t * 0.33) * 1.15 + Math.sin(t * 0.81) * 0.35,
      y: Math.cos(t * 0.26) * 0.85 + Math.sin(t * 0.55) * 0.25,
    };
  }

  herdCenter(dist = Math.max(this.shown, 5.5)) {
    const w = this.wander();
    return { x: Math.cos(DIR) * dist + w.x, y: Math.sin(DIR) * dist + w.y };
  }

  playerPos() {
    if (!this.escape) return { x: 0, y: 0 };
    const u = Math.min(1, this.escape.t / 2.1);
    const d = 5 + u * u * 46;
    const ang = DIR + Math.PI + Math.sin(u * 2.2) * 0.4;
    return { x: Math.cos(ang) * d, y: Math.sin(ang) * d };
  }

  tick(now) {
    const dt = clamp((now - (this.last || now)) / 1000, 0, 0.05);
    this.last = now;
    this.time += dt;

    if (this.flock) {
      this.updateFlock(dt);
      this.drawFlock();
      requestAnimationFrame(this.tick);
      return;
    }

    this.shown += (this.dist - this.shown) * Math.min(1, dt * 5);
    if (Math.abs(this.dist - this.shown) < 0.02) this.shown = this.dist;
    this.dark += (this.darkT - this.dark) * Math.min(1, dt * 1.8);

    if (this.shown >= 50 && !this.was50) { this.was50 = true; this.pulse50 = 1; }
    if (this.shown < 49) this.was50 = false;
    if (this.shown >= 80 && !this.was80) { this.was80 = true; this.pulse80 = 1; }
    if (this.shown < 79) this.was80 = false;
    this.pulse50 = Math.max(0, this.pulse50 - dt * 0.7);
    this.pulse80 = Math.max(0, this.pulse80 - dt * 0.7);

    this.player.hopT = Math.max(0, this.player.hopT - dt * 2.6);
    this.player.hop = Math.sin((1 - this.player.hopT) * Math.PI) * 0.22 * this.player.hopT;

    if (this.escape) {
      this.escape.t += dt;
      this.escape.dustAcc += dt;
      if (this.escape.dustAcc > 0.045 && this.escape.t < 1.9) {
        this.escape.dustAcc = 0;
        const p = this.playerPos();
        this.dust.push({ x: p.x, y: p.y, t: 0, life: 0.9, r: 0.14 + Math.random() * 0.12 });
      }
    }

    for (const p of this.pops) p.t += dt;
    this.pops = this.pops.filter((p) => p.t < p.life);
    for (const d of this.dust) d.t += dt;
    this.dust = this.dust.filter((d) => d.t < d.life);

    // kamera: sürü ile oyuncunun ortası, ikisi de kadraja sığsın
    const herd = this.herdCenter();
    const mid = { x: herd.x / 2, y: herd.y / 2 };
    const radius = Math.max(this.shown, 5.5) / 2 + 11.5;
    const zoomTarget = clamp((Math.min(this.W, this.H) * 0.52) / radius, 3.6, 46);
    const k = Math.min(1, dt * 4.5);
    this.zoom += (zoomTarget - this.zoom) * k;
    this.cam.x += (mid.x - this.cam.x) * k;
    this.cam.y += (mid.y - this.cam.y) * k;

    this.draw(herd);
    requestAnimationFrame(this.tick);
  }

  /** Sahnenin dikey odağı (0.5 = tam orta); oda kartı alttayken sürü yukarı alınır. */
  setFocus(y) {
    this.center = { x: 0.5, y };
  }

  proj(wx, wy) {
    return {
      x: this.W * this.center.x + (wx - this.cam.x) * this.zoom,
      y: this.H * this.center.y + (wy - this.cam.y) * this.zoom,
    };
  }

  paintGround(x0, y0, viewW, viewH) {
    const g = this.g, W = this.W, H = this.H, z = this.zoom;

    // --- zemin
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#3f6a4c");
    sky.addColorStop(0.55, "#4c7b55");
    sky.addColorStop(1, "#355c43");
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);

    
    // --- çimen öbekleri (dünya koordinatında sabit)
    const step = Math.max(1.3, Math.sqrt((viewW * viewH) / 1100));
    g.lineWidth = Math.max(1, z * 0.035);
    g.lineCap = "round";
    for (let gx = Math.floor(x0 / step) * step; gx < x0 + viewW + step; gx += step) {
      for (let gy = Math.floor(y0 / step) * step; gy < y0 + viewH + step; gy += step) {
        const r = hash2(gx / step, gy / step);
        if (r > 0.62) continue;
        const px = gx + r * step, py = gy + hash2(gy / step, gx / step) * step;
        const s = this.proj(px, py);
        const dark = r < 0.3;
        g.strokeStyle = dark ? "rgba(28,54,38,.30)" : "rgba(168,196,128,.30)";
        const len = z * 0.16;
        g.beginPath();
        g.moveTo(s.x - len * 0.4, s.y);
        g.quadraticCurveTo(s.x - len * 0.2, s.y - len, s.x - len * 0.9, s.y - len * 0.8);
        g.moveTo(s.x + len * 0.4, s.y);
        g.quadraticCurveTo(s.x + len * 0.3, s.y - len * 0.9, s.x + len, s.y - len * 0.7);
        g.stroke();
      }
    }

    // --- çiçekler
    for (let gx = Math.floor(x0 / 6) * 6; gx < x0 + viewW + 6; gx += 6) {
      for (let gy = Math.floor(y0 / 6) * 6; gy < y0 + viewH + 6; gy += 6) {
        const r = hash2(gx * 3 + 11, gy * 5 + 7);
        if (r > 0.32) continue;
        const px = gx + hash2(gx, gy) * 6, py = gy + hash2(gy, gx) * 6;
        const s = this.proj(px, py);
        g.fillStyle = r < 0.1 ? "rgba(246,232,168,.75)" : r < 0.2 ? "rgba(240,180,120,.65)" : "rgba(226,236,210,.55)";
        g.beginPath();
        g.arc(s.x, s.y, Math.max(1, z * 0.05), 0, TAU);
        g.fill();
      }
    }

  }

  draw(herd) {
    const g = this.g, W = this.W, H = this.H, z = this.zoom;
    g.clearRect(0, 0, W, H);

    const viewW = W / z, viewH = H / z;
    const x0 = this.cam.x - viewW / 2, y0 = this.cam.y - viewH / 2;
    this.paintGround(x0, y0, viewW, viewH);

    // --- mesafe halkaları
    this.ring(herd, 50, "50 m · sürü sınırı", "rgba(248,240,214,.55)", this.pulse50);
    this.ring(herd, 80, "80 m · kara koyun", "rgba(255,196,92,.55)", this.pulse80);

    // --- sürü ile oyuncu arasındaki mesafe şeridi
    const pp = this.playerPos();
    const dx = pp.x - herd.x, dy = pp.y - herd.y;
    const len = Math.hypot(dx, dy) || 1;

    if (!this.escape && this.shown > 0.5) {
      g.save();
      g.strokeStyle = "rgba(247,242,231,.35)";
      g.lineWidth = Math.max(1, z * 0.05);
      g.setLineDash([z * 0.28, z * 0.3]);
      g.beginPath();
      g.moveTo(this.proj(herd.x, herd.y).x, this.proj(herd.x, herd.y).y);
      g.lineTo(this.proj(pp.x, pp.y).x, this.proj(pp.x, pp.y).y);
      g.stroke();
      g.restore();
    }

    // --- 10'ar metrelik çentikler
    g.save();
    for (let m = 10; m <= 100; m += 10) {
      const px = herd.x + (dx / len) * m, py = herd.y + (dy / len) * m;
      const s = this.proj(px, py);
      if (s.x < -60 || s.x > W + 60 || s.y < -60 || s.y > H + 60) continue;
      const nx = -dy / len, ny = dx / len;
      g.strokeStyle = "rgba(247,242,231,.45)";
      g.lineWidth = Math.max(1, z * 0.05);
      g.beginPath();
      g.moveTo(s.x - nx * z * 0.3, s.y - ny * z * 0.3);
      g.lineTo(s.x + nx * z * 0.3, s.y + ny * z * 0.3);
      g.stroke();
    }
    g.restore();

    // --- koyunlar (arkadakiler önce)
    this.drawHerd(herd);

    const ps = this.proj(pp.x, pp.y);
    const facing = this.escape ? DIR + Math.PI + 0.3 : DIR + Math.PI;
    this.sheep(ps.x, ps.y, z, facing, {
      dark: this.dark,
      scarf: "#e9b23c",
      glow: this.dark < 0.5,
      bob: -this.player.hop,
      label: true,
    });

    // --- toz
    for (const d of this.dust) {
      const s = this.proj(d.x, d.y);
      const a = 1 - d.t / d.life;
      g.fillStyle = `rgba(233,226,205,${0.35 * a})`;
      g.beginPath();
      g.arc(s.x, s.y, d.r * z * (1 + d.t * 1.6), 0, TAU);
      g.fill();
    }

    // --- mesafe rozeti
    if (!this.escape && this.shown >= 0.5) {
      const mid = this.proj((pp.x + herd.x) / 2, (pp.y + herd.y) / 2);
      this.badge(mid.x, mid.y, `${Math.round(this.shown)} m`);
    }

    // --- uçuşan yazılar
    for (const p of this.pops) {
      const u = p.t / p.life;
      const s = this.proj(p.x, p.y - u * 1.4);
      const a = u < 0.15 ? u / 0.15 : 1 - Math.max(0, (u - 0.6) / 0.4);
      g.save();
      g.globalAlpha = clamp(a, 0, 1);
      g.font = `800 ${Math.max(13, Math.min(26, z * 0.9))}px ui-sans-serif, system-ui, sans-serif`;
      g.textAlign = "center";
      g.lineWidth = 4;
      g.strokeStyle = "rgba(20,28,22,.45)";
      g.strokeText(p.text, s.x, s.y);
      g.fillStyle = p.color;
      g.fillText(p.text, s.x, s.y);
      g.restore();
    }

    // --- kenar karartması (HUD okunurluğu)
    const vig = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.34, W / 2, H / 2, Math.max(W, H) * 0.78);
    vig.addColorStop(0, "rgba(12,20,15,0)");
    vig.addColorStop(1, "rgba(12,20,15,.55)");
    g.fillStyle = vig;
    g.fillRect(0, 0, W, H);
  }

  /** Sürünün kendisi: merkezin etrafında uyuklayan 16 koyun. */
  drawHerd(herd) {
    const g = this.g, W = this.W, H = this.H, z = this.zoom;
    const list = this.herd
      .map((h) => ({ ...h, wx: herd.x + h.x, wy: herd.y + h.y }))
      .sort((a, b) => a.wy - b.wy);
    for (const h of list) {
      const s = this.proj(h.wx, h.wy);
      if (s.x < -80 || s.x > W + 80 || s.y < -80 || s.y > H + 80) continue;
      const bob = Math.sin(this.time * 1.5 + h.ph) * 0.03;
      this.sheep(s.x, s.y, clamp(z * h.scale, 7, 40), DIR + Math.PI + 0.25 + h.tw, { bob, sleepy: true });
    }
  }

  ring(herd, r, label, color, pulse) {
    const g = this.g, z = this.zoom;
    const c = this.proj(herd.x, herd.y);
    const R = r * z;
    if (c.x + R < -200 || c.x - R > this.W + 200 || c.y + R < -200 || c.y - R > this.H + 200) return;

    g.save();
    g.strokeStyle = color;
    g.lineWidth = Math.max(1, z * 0.055) * (1 + pulse * 1.5);
    g.setLineDash([z * 0.5, z * 0.42]);
    g.beginPath();
    g.arc(c.x, c.y, R, 0, TAU);
    g.stroke();
    g.restore();

    // etiket: oyuncuya bakan tarafta
    const ang = DIR + Math.PI;
    const lx = c.x + Math.cos(ang) * R, ly = c.y + Math.sin(ang) * R;
    if (lx < -120 || lx > this.W + 120 || ly < -40 || ly > this.H + 40) return;
    g.save();
    g.font = `700 ${Math.max(10, Math.min(14, z * 0.5))}px ui-sans-serif, system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const w = g.measureText(label).width + 16;
    g.fillStyle = "rgba(20,28,22,.55)";
    this.roundRect(lx - w / 2, ly - 11, w, 22, 11);
    g.fill();
    g.fillStyle = color;
    g.fillText(label, lx, ly + 0.5);
    g.restore();
  }

  badge(x, y, text) {
    const g = this.g;
    g.save();
    g.font = "800 15px ui-sans-serif, system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const w = g.measureText(text).width + 24;
    g.fillStyle = "rgba(20,28,22,.72)";
    this.roundRect(x - w / 2, y - 14, w, 28, 14);
    g.fill();
    g.strokeStyle = "rgba(247,242,231,.35)";
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = "#f7f2e7";
    g.fillText(text, x, y + 0.5);
    g.restore();
  }

  roundRect(x, y, w, h, r) {
    const g = this.g;
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  sheep(sx, sy, scale, ang, opt = {}) {
    const g = this.g;
    const dark = opt.dark || 0;
    const wool = dark > 0.5 ? "#34322d" : "#f9f6ee";
    const woolShade = dark > 0.5 ? "#2a2825" : "#e6dfcd";
    const head = dark > 0.5 ? "#26251f" : "#e6dcc4";
    const leg = dark > 0.5 ? "#1e1d1a" : "#4a463c";
    const bob = opt.bob || 0;

    g.save();
    g.translate(sx, sy);
    g.fillStyle = "rgba(12,22,16,.24)";
    g.beginPath();
    g.ellipse(scale * 0.1, scale * 0.2, scale * 0.62, scale * 0.34, 0, 0, TAU);
    g.fill();

    if (opt.glow) {
      const gl = g.createRadialGradient(0, 0, scale * 0.2, 0, 0, scale * 1.3);
      gl.addColorStop(0, "rgba(233,178,60,.3)");
      gl.addColorStop(1, "rgba(233,178,60,0)");
      g.fillStyle = gl;
      g.beginPath();
      g.arc(0, 0, scale * 1.3, 0, TAU);
      g.fill();
    }

    g.rotate(ang);
    g.translate(0, bob * scale);
    g.scale(scale, scale);

    // bacaklar
    g.fillStyle = leg;
    for (const lx of [0.26, -0.24]) {
      for (const ly of [0.2, -0.2]) {
        g.beginPath();
        g.ellipse(lx, ly, 0.09, 0.055, 0, 0, TAU);
        g.fill();
      }
    }

    // gövde + yün
    g.fillStyle = wool;
    g.strokeStyle = "rgba(24,30,24,.42)";
    g.lineWidth = 0.03;
    g.beginPath();
    g.ellipse(-0.02, 0, 0.5, 0.35, 0, 0, TAU);
    g.fill();
    g.stroke();
    g.fillStyle = woolShade;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      g.beginPath();
      g.arc(Math.cos(a) * 0.41, Math.sin(a) * 0.27, 0.14, 0, TAU);
      g.fill();
    }
    g.fillStyle = wool;
    g.beginPath();
    g.arc(-0.02, 0, 0.36, 0, TAU);
    g.fill();

    // kuyruk
    g.fillStyle = woolShade;
    g.beginPath();
    g.arc(-0.55, 0, 0.1, 0, TAU);
    g.fill();

    // boyun fuları (oyuncu)
    if (opt.scarf) {
      g.fillStyle = opt.scarf;
      g.beginPath();
      g.ellipse(0.36, 0, 0.12, 0.19, 0, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(0.3, 0.12);
      g.quadraticCurveTo(0.02, 0.44, 0.26, 0.28);
      g.quadraticCurveTo(0.17, 0.19, 0.3, 0.12);
      g.fill();
    }

    // kafa
    g.fillStyle = head;
    g.strokeStyle = "rgba(24,30,24,.42)";
    g.lineWidth = 0.028;
    g.beginPath();
    g.ellipse(0.6, 0, 0.2, 0.155, 0, 0, TAU);
    g.fill();
    g.stroke();

    // kulaklar
    g.fillStyle = woolShade;
    for (const s of [1, -1]) {
      g.save();
      g.translate(0.53, s * 0.18);
      g.rotate(s * 0.55);
      g.beginPath();
      g.ellipse(0, 0, 0.1, 0.042, 0, 0, TAU);
      g.fill();
      g.restore();
    }

    // burun
    g.fillStyle = dark > 0.5 ? "#4a4842" : "#b9ad95";
    g.beginPath();
    g.ellipse(0.76, 0, 0.07, 0.05, 0, 0, TAU);
    g.fill();

    // gözler: sürü uykulu, oyuncu açık
    if (opt.sleepy) {
      g.strokeStyle = "rgba(40,44,38,.6)";
      g.lineWidth = 0.032;
      for (const s of [1, -1]) {
        g.beginPath();
        g.moveTo(0.58, s * 0.095 - 0.03);
        g.lineTo(0.64, s * 0.095 + 0.02);
        g.stroke();
      }
    } else {
      g.fillStyle = dark > 0.5 ? "#f6f1e2" : "#22261f";
      for (const s of [1, -1]) {
        g.beginPath();
        g.arc(0.63, s * 0.09, 0.038, 0, TAU);
        g.fill();
      }
    }
    g.restore();
  }
}
