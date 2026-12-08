/* BPC preview: A matchday journey, C pick your player, D stadium fly-through.
   Everything is drawn in code (canvas + DOM): no images, videos or 3D libraries are downloaded. */
(() => {
  const D = window.BPC_PREVIEW;
  const $ = id => document.getElementById(id);
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (RM) document.body.classList.add("rm");
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const first = n => String(n).trim().split(/\s+/)[0];
  const initials = n => String(n).trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();
  const small = () => innerWidth < 700;

  /* ---------------- tiny 3D engine ---------------- */
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const NEAR = 0.15;
  function camera(pos, target, fov, W, H) {
    const f = norm(sub(target, pos));
    const up = Math.abs(f[1]) > 0.995 ? [0, 0, 1] : [0, 1, 0];
    const r = norm(cross(up, f)), u = cross(f, r);
    return { pos, f, r, u, W, H, focal: (H / 2) / Math.tan(fov * Math.PI / 360) };
  }
  const toCam = (c, p) => { const d = sub(p, c.pos); return [dot(d, c.r), dot(d, c.u), dot(d, c.f)]; };
  const proj = (c, q) => [c.W / 2 + q[0] * c.focal / q[2], c.H / 2 - q[1] * c.focal / q[2]];
  function clipNear(pts) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], ai = a[2] >= NEAR, bi = b[2] >= NEAR;
      if (ai) out.push(a);
      if (ai !== bi) { const t = (NEAR - a[2]) / (b[2] - a[2]); out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t), NEAR]); }
    }
    return out;
  }
  function hexMix(a, b, t) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const r = Math.round(lerp(pa >> 16, pb >> 16, t)), g = Math.round(lerp((pa >> 8) & 255, (pb >> 8) & 255, t)), bl = Math.round(lerp(pa & 255, pb & 255, t));
    return "rgb(" + r + "," + g + "," + bl + ")";
  }
  // draw world polygons with painter's sort; poly = {p:[[x,y,z]...], c:"#hex", s?:stroke, a?:alpha}
  function drawPolys(ctx, cam, polys, fog) {
    const list = [];
    for (const P of polys) {
      const cp = clipNear(P.p.map(v => toCam(cam, v)));
      if (cp.length < 3) continue;
      let z = 0; for (const q of cp) z += q[2]; z /= cp.length;
      list.push({ s: cp.map(q => proj(cam, q)), z, P });
    }
    list.sort((a, b) => b.z - a.z);
    for (const it of list) {
      const P = it.P;
      ctx.beginPath(); ctx.moveTo(it.s[0][0], it.s[0][1]);
      for (let i = 1; i < it.s.length; i++) ctx.lineTo(it.s[i][0], it.s[i][1]);
      ctx.closePath();
      ctx.globalAlpha = P.a == null ? 1 : P.a;
      ctx.fillStyle = fog ? hexMix(P.c, fog.c, clamp((it.z - fog.near) / (fog.far - fog.near)) * fog.max) : P.c;
      ctx.fill();
      if (P.s) { ctx.strokeStyle = P.s; ctx.lineWidth = P.lw || 1; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
  }
  function drawLine(ctx, cam, a, b) {
    let qa = toCam(cam, a), qb = toCam(cam, b);
    if (qa[2] < NEAR && qb[2] < NEAR) return;
    if (qa[2] < NEAR) { const t = (NEAR - qa[2]) / (qb[2] - qa[2]); qa = [lerp(qa[0], qb[0], t), lerp(qa[1], qb[1], t), NEAR]; }
    if (qb[2] < NEAR) { const t = (NEAR - qb[2]) / (qa[2] - qb[2]); qb = [lerp(qb[0], qa[0], t), lerp(qb[1], qa[1], t), NEAR]; }
    const sa = proj(cam, qa), sb = proj(cam, qb);
    ctx.moveTo(sa[0], sa[1]); ctx.lineTo(sb[0], sb[1]);
  }
  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return p1.map((_, i) => 0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3));
  }
  function camAt(keys, p) {
    let i = 0; while (i < keys.length - 2 && p > keys[i + 1].t) i++;
    const k0 = keys[Math.max(0, i - 1)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(keys.length - 1, i + 2)];
    const t = clamp((p - k1.t) / (k2.t - k1.t)), e = t * t * (3 - 2 * t);
    return { pos: catmull(k0.pos, k1.pos, k2.pos, k3.pos, e), tgt: catmull(k0.tgt, k1.tgt, k2.tgt, k3.tgt, e) };
  }
  function fitCanvas(cv) {
    const dpr = Math.min(window.devicePixelRatio || 1, small() ? 1.5 : 1.75);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, W: w, H: h };
  }
  // scroll progress of a sticky section, eased for a weighted feel
  function scene(section, render) {
    let shown = 0, target = 0, raf = 0, visible = false;
    const read = () => { const r = section.getBoundingClientRect(), span = section.offsetHeight - innerHeight; target = span > 0 ? clamp(-r.top / span) : 0; };
    const tick = () => {
      raf = 0;
      shown += (target - shown) * (RM ? 1 : 0.14);
      if (Math.abs(target - shown) < 0.0005) shown = target;
      render(shown);
      if (shown !== target && visible) raf = requestAnimationFrame(tick);
    };
    const kick = () => { read(); if (!raf) raf = requestAnimationFrame(tick); };
    new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); if (visible) kick(); }, { rootMargin: "100px" }).observe(section);
    addEventListener("scroll", () => { if (visible) kick(); }, { passive: true });
    addEventListener("resize", () => { shown = -1; kick(); });
    return { set(p) { target = shown = p; render(p); } };
  }

  /* ---------------- pitch geometry (shared by A and D) ---------------- */
  const PL = 52.5, PW = 34;
  function pitchPolys(colA, colB, rows) {
    const polys = [], n = 14, m = rows || 6;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const z0 = -PL + i * (2 * PL / n), z1 = z0 + 2 * PL / n, x0 = -PW - 3 + j * ((2 * PW + 6) / m), x1 = x0 + (2 * PW + 6) / m;
      polys.push({ p: [[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]], c: i % 2 ? colA : colB });
    }
    return polys;
  }
  function pitchLines(ctx, cam, color, width) {
    ctx.beginPath();
    const L = (a, b) => drawLine(ctx, cam, a, b);
    const rect = (x0, z0, x1, z1) => { L([x0, 0, z0], [x1, 0, z0]); L([x1, 0, z0], [x1, 0, z1]); L([x1, 0, z1], [x0, 0, z1]); L([x0, 0, z1], [x0, 0, z0]); };
    rect(-PW, -PL, PW, PL); L([-PW, 0, 0], [PW, 0, 0]);
    for (const s of [1, -1]) { rect(-20.16, s * PL, 20.16, s * (PL - 16.5)); rect(-9.16, s * PL, 9.16, s * (PL - 5.5)); }
    const circ = (cx, cz, r, a0, a1) => { let prev = null; for (let a = a0; a <= a1 + 1e-6; a += (a1 - a0) / 36) { const p = [cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r]; if (prev) L(prev, p); prev = p; } };
    circ(0, 0, 9.15, 0, Math.PI * 2);
    circ(0, PL - 11, 9.15, Math.PI + 0.93, Math.PI * 2 - 0.93);
    circ(0, -PL + 11, 9.15, 0.93, Math.PI - 0.93);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    for (const z of [PL - 11, -PL + 11, 0]) { const q = toCam(cam, [0, 0, z]); if (q[2] > NEAR) { const s = proj(cam, q); ctx.beginPath(); ctx.arc(s[0], s[1], clamp(0.18 * cam.focal / q[2], 1.2, 5), 0, 7); ctx.fillStyle = color; ctx.fill(); } }
  }
  function goal(ctx, cam, zLine, dir, bulge, hit) {
    const depth = 2.2, w = 3.66, h = 2.44, zb = zLine + dir * depth;
    const back = (x, y) => { let dz = 0; if (bulge > 0) { const d = Math.hypot(x - hit[0], y - hit[1]); dz = bulge * Math.exp(-d * d / 2.2); } return [x, y * (1 - 0.15 * (y / h)), zb + dir * dz]; };
    ctx.beginPath();
    for (let x = -w; x <= w + 1e-6; x += w / 8) { let prev = null; for (let y = 0; y <= h + 1e-6; y += h / 6) { const p = back(x, y); if (prev) drawLine(ctx, cam, prev, p); prev = p; } drawLine(ctx, cam, [x, h, zLine], back(x, h)); }
    for (let y = 0; y <= h + 1e-6; y += h / 6) { let prev = null; for (let x = -w; x <= w + 1e-6; x += w / 8) { const p = back(x, y); if (prev) drawLine(ctx, cam, prev, p); prev = p; } for (const sx of [-w, w]) drawLine(ctx, cam, [sx, y, zLine], back(sx, y)); }
    ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); drawLine(ctx, cam, [-w, 0, zLine], [-w, h, zLine]); drawLine(ctx, cam, [-w, h, zLine], [w, h, zLine]); drawLine(ctx, cam, [w, h, zLine], [w, 0, zLine]);
    const q = toCam(cam, [0, h, zLine]); ctx.lineWidth = q[2] > NEAR ? clamp(0.12 * cam.focal / q[2], 1.5, 14) : 2;
    ctx.strokeStyle = "#ffffff"; ctx.lineCap = "round"; ctx.stroke(); ctx.lineCap = "butt";
  }
  function glow(ctx, cam, p, rWorld, color, alpha) {
    const q = toCam(cam, p); if (q[2] < NEAR) return;
    const s = proj(cam, q), r = clamp(rWorld * cam.focal / q[2], 6, 900);
    const g = ctx.createRadialGradient(s[0], s[1], 0, s[0], s[1], r);
    g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = alpha; ctx.fillStyle = g;
    ctx.fillRect(s[0] - r, s[1] - r, r * 2, r * 2);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  }

  /* ================= A. Matchday journey ================= */
  (function journey() {
    const sec = $("journey"), cv = $("cvA"), L = D.latest;
    $("ajA").textContent = L.a; $("ajB").textContent = L.b; $("ajDate").textContent = L.date; $("ajMonth").textContent = D.month;
    const top5 = D.players.slice(0, 5);
    $("ajRows").innerHTML = top5.map((p, i) => '<li style="--i:' + i + '"><span>' + p.rank + '</span><b>' + esc(p.name) + '</b><em>' + p.pts + '</em></li>').join("");
    const KEYS = [
      { t: 0, pos: [0, 1.6, 33.5], tgt: [0, 1.0, 52.5] },
      { t: 0.18, pos: [0, 1.7, 34.6], tgt: [0, 1.1, 52.5] },
      { t: 0.42, pos: [-0.6, 2.1, 38.5], tgt: [1, 1.3, 53] },
      { t: 0.56, pos: [0, 4.5, 29], tgt: [0, 1, 48] },
      { t: 0.74, pos: [0, 34, 8], tgt: [0, 0, 26] },
      { t: 1, pos: [0, 96, -16], tgt: [0, 0, 1] }
    ];
    const SPOT = [0, 0.11, PL - 11], CTRL = [-3.6, 4.2, PL - 5], NET = [1.7, 1.45, PL + 1.9];
    const SLOTS = [[0, 30], [-15, 21], [15, 21], [-8, 7], [8, 7]];
    let goalShown = false, boardOn = false;
    const intro = $("ajIntro"), hint = $("ajHint"), gEl = $("ajGoal"), board = $("ajBoard"), table = $("ajTable");
    const ballAt = p => {
      const s = smooth(0.18, 0.42, p);
      if (s <= 0) return SPOT.slice();
      if (s < 1) { const u = 1 - s; return [u * u * SPOT[0] + 2 * u * s * CTRL[0] + s * s * NET[0], u * u * SPOT[1] + 2 * u * s * CTRL[1] + s * s * NET[1], u * u * SPOT[2] + 2 * u * s * CTRL[2] + s * s * NET[2]]; }
      const d = smooth(0.42, 0.5, p); return [NET[0], lerp(NET[1], 0.11, d), lerp(NET[2], PL + 1.6, d)];
    };
    function render(p) {
      const { ctx, W, H } = fitCanvas(cv);
      const k = smooth(0.62, 0.86, p);
      // sky
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, hexMix("#050b1c", "#07120f", k)); g.addColorStop(1, hexMix("#0f2147", "#0a1a15", k));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const C = camAt(KEYS, p), cam = camera(C.pos, C.tgt, small() ? 62 : 52, W, H);
      // ground + pitch
      drawPolys(ctx, cam, [{ p: [[-90, -0.01, -120], [90, -0.01, -120], [90, -0.01, 120], [-90, -0.01, 120]], c: hexMix("#0c3a25", "#0a2019", k) }]);
      drawPolys(ctx, cam, pitchPolys(hexMix("#1c9157", "#143d31", k), hexMix("#18804c", "#11362b", k), 4));
      pitchLines(ctx, cam, k > 0.5 ? "rgba(235,245,240,.85)" : "rgba(255,255,255,.8)", small() ? 1.4 : 2);
      // floodlight glows far end
      for (const x of [-48, 48]) glow(ctx, cam, [x, 40, PL + 20], 14, "rgba(255,246,214,.9)", 1 - k);
      // ball + shadow
      const b = ballAt(p), behind = b[2] > PL;
      const drawBall = () => {
        const sq = toCam(cam, [b[0], 0.01, b[2]]); if (sq[2] > NEAR) { const s = proj(cam, sq), r = 0.28 * cam.focal / sq[2]; ctx.beginPath(); ctx.ellipse(s[0], s[1], r, r * 0.35, 0, 0, 7); ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fill(); }
        const q = toCam(cam, b); if (q[2] < NEAR) return;
        const s = proj(cam, q), r = Math.max(2.5, 0.11 * cam.focal / q[2]);
        const rg = ctx.createRadialGradient(s[0] - r * .35, s[1] - r * .35, r * .1, s[0], s[1], r);
        rg.addColorStop(0, "#ffffff"); rg.addColorStop(1, "#c9d2e3");
        ctx.beginPath(); ctx.arc(s[0], s[1], r, 0, 7); ctx.fillStyle = rg; ctx.fill();
        ctx.fillStyle = "#16213a"; const rot = p * 30;
        for (let i = 0; i < 3; i++) { const a = rot + i * 2.1; ctx.beginPath(); ctx.arc(s[0] + Math.cos(a) * r * .45, s[1] + Math.sin(a) * r * .45, r * .22, 0, 7); ctx.fill(); }
      };
      const bulge = p > 0.42 ? Math.max(0, 1 - (p - 0.42) / 0.12) * 1.1 : 0;
      if (behind) drawBall();
      goal(ctx, cam, PL, 1, bulge, [NET[0], NET[1]]);
      if (!behind) drawBall();
      // tactics tokens: top five
      if (k > 0.35) {
        const a = smooth(0.35, 0.8, k);
        top5.forEach((pl, i) => {
          const q = toCam(cam, [SLOTS[i][0], 0, SLOTS[i][1]]); if (q[2] < NEAR) return;
          const s = proj(cam, q), r = 2.8 * cam.focal / q[2] * (0.6 + 0.4 * a);
          ctx.globalAlpha = a;
          ctx.beginPath(); ctx.arc(s[0], s[1], r, 0, 7); ctx.fillStyle = i === 0 ? "#f6b73c" : "#e9eefb"; ctx.fill();
          ctx.lineWidth = Math.max(2, r * .12); ctx.strokeStyle = "#050b1c"; ctx.stroke();
          ctx.fillStyle = "#0a1530"; ctx.font = "800 " + Math.round(r * .8) + "px 'Bricolage Grotesque',sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(initials(pl.name), s[0], s[1] + 1);
          ctx.fillStyle = "#fff"; ctx.font = "700 " + Math.round(clamp(r * .55, 11, 18)) + "px Inter,sans-serif";
          ctx.fillText(first(pl.name), s[0], s[1] + r + clamp(r * .55, 11, 18));
          ctx.globalAlpha = 1;
        });
      }
      // DOM overlays
      intro.style.setProperty("--k", clamp(p / 0.15).toFixed(3));
      hint.style.opacity = p > 0.02 ? 0 : 1;
      if (p > 0.42 && p < 0.55 && !goalShown && !RM) { goalShown = true; gEl.classList.remove("on"); void gEl.offsetWidth; gEl.classList.add("on"); }
      if (p < 0.38) goalShown = false;
      const bOn = p > 0.5 && p < 0.74;
      if (bOn && !boardOn) { $("ajGa").textContent = L.ga; $("ajGb").textContent = L.gb; for (const id of ["ajGa", "ajGb"]) { const e = $(id); e.classList.remove("flip"); void e.offsetWidth; e.classList.add("flip"); } }
      boardOn = bOn; board.classList.toggle("on", bOn || (RM && p > 0.9));
      table.classList.toggle("on", p > 0.8);
    }
    const s = scene(sec, render);
    if (RM) s.set(1);
  })();

  /* ================= C. Pick your player ================= */
  (function pick() {
    const byName = Object.fromEntries(D.players.map(p => [p.name, p]));
    const PAL = [["#2f6fd6", "#163b86"], ["#f6b73c", "#b9791a"], ["#21a36a", "#0f6a42"], ["#c2405a", "#7a1d33"], ["#7b5cd6", "#3f2a8f"], ["#2bb3c7", "#136f80"], ["#e0773a", "#9b4318"]];
    const pal = n => { let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PAL[h % PAL.length]; };
    const stage = $("pkStage"), panel = $("pkPanel"), teamsBox = $("pkTeams");
    let mode = "totm", team = 0, sel = -1, list = [];
    function figure(name, i, label, extra) {
      const [c1, c2] = pal(name);
      return '<button class="pk-p" type="button" data-i="' + i + '" aria-pressed="false" style="--i:' + i + ';--c1:' + c1 + ';--c2:' + c2 + '" aria-label="' + esc(name) + (extra ? ", " + extra : "") + '">'
        + '<span class="pk-fig" data-in="' + esc(initials(name)) + '"><i></i><em>' + esc(label) + '</em></span>'
        + (extra ? '<span class="pk-rk">' + esc(extra.replace(/^rank /, "#").replace(/ pick$/, "")) + '</span>' : '')
        + '<span class="pk-nm">' + esc(first(name)) + '</span></button>';
    }
    function playerPanel(name, ctx) {
      const p = byName[name];
      const head = '<button class="pk-close" type="button" aria-label="Back to the lineup">×</button><h3>' + esc(name) + (p && p.elig ? '<span class="el">Award eligible</span>' : '') + '</h3>';
      if (!p) return head + '<p class="sub">' + esc(ctx || "") + '</p><p>No November matches on record.</p>';
      const form = (p.form || "").split("").map(r => '<b class="' + r + '">' + r + '</b>').join("");
      return head + '<p class="sub">#' + p.rank + ' in ' + esc(D.month) + ' · ' + p.mp + ' matches' + (ctx ? ' · ' + esc(ctx) : '') + '</p>'
        + '<dl class="pk-stats"><div><dt>Points</dt><dd>' + p.pts + '</dd></div><div><dt>Record</dt><dd>' + p.w + '-' + p.d + '-' + p.l + '</dd></div><div><dt>Goal diff</dt><dd>' + (p.gd > 0 ? "+" : "") + p.gd + '</dd></div>'
        + '<div><dt>Scored</dt><dd>' + p.gf + '</dd></div><div><dt>Conceded</dt><dd>' + p.ga + '</dd></div><div><dt>vs COBEG XI</dt><dd>' + p.cobeg + '</dd></div></dl>'
        + (form ? '<div class="pk-form"><span>Last 5</span>' + form + '<span>latest first</span></div>' : '')
        + '<p>Win rate ' + Math.round(p.w / Math.max(1, p.mp) * 100) + '% · ' + (p.gf / Math.max(1, p.mp)).toFixed(1) + ' goals a match</p>';
    }
    function teamPanel(t) {
      return '<h3>' + esc(t.name) + '</h3><p class="sub">BPC Trio · #' + t.pos + ' in the table after ' + t.p + ' rounds</p>'
        + '<dl class="pk-stats"><div><dt>Points</dt><dd>' + t.pts + '</dd></div><div><dt>Record</dt><dd>' + t.w + '-' + t.d + '-' + t.l + '</dd></div><div><dt>Position</dt><dd>#' + t.pos + '</dd></div></dl>'
        + '<p>Tap a player to see their November numbers.</p>';
    }
    function draw() {
      sel = -1; stage.classList.remove("focus");
      if (mode === "totm") {
        list = D.players.slice(0, 11).map(p => ({ name: p.name, ctx: "Team of the Month" }));
        stage.style.setProperty("--w", small() ? "74px" : "92px");
        stage.innerHTML = list.map((x, i) => { const p = byName[x.name]; return figure(x.name, i, p.pts, "rank " + p.rank); }).join("");
        panel.classList.remove("on"); panel.innerHTML = "";
        teamsBox.hidden = true;
      } else {
        const t = D.teams[team];
        list = t.members.map((n, i) => ({ name: n, ctx: t.name + " · " + ["1st", "2nd", "3rd"][i] + " pick" }));
        stage.style.setProperty("--w", small() ? "96px" : "130px");
        stage.innerHTML = list.map((x, i) => figure(x.name, i, ["1st", "2nd", "3rd"][i], ["1st", "2nd", "3rd"][i] + " pick")).join("");
        panel.innerHTML = teamPanel(t); panel.classList.add("on");
        teamsBox.hidden = false;
        teamsBox.innerHTML = D.teams.map((x, i) => '<button class="pk-team" type="button" data-t="' + i + '" aria-pressed="' + (i === team) + '"><b>' + x.pos + '</b>' + esc(x.name) + '</button>').join("");
        teamsBox.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { team = +b.dataset.t; draw(); });
      }
      stage.querySelectorAll(".pk-p").forEach(b => b.style.setProperty("--w", stage.style.getPropertyValue("--w")));
    }
    function focus(i) {
      const cards = [...stage.querySelectorAll(".pk-p")];
      if (i === sel || i < 0) { // back to lineup
        sel = -1; stage.classList.remove("focus");
        cards.forEach(c => { c.classList.remove("sel"); c.style.transform = ""; c.setAttribute("aria-pressed", "false"); });
        if (mode === "trio") panel.innerHTML = teamPanel(D.teams[team]); else { panel.classList.remove("on"); }
        return;
      }
      sel = i; stage.classList.add("focus");
      const c = cards[i], wide = !small();
      const targetX = stage.scrollLeft + stage.clientWidth * (wide ? 0.32 : 0.5);
      const dx = targetX - (c.offsetLeft + c.offsetWidth / 2);
      cards.forEach((x, j) => { x.classList.toggle("sel", j === i); x.setAttribute("aria-pressed", j === i ? "true" : "false"); x.style.transform = j === i ? "translateX(" + dx + "px) scale(" + (wide ? 1.7 : 1.45) + ")" : ""; });
      panel.innerHTML = playerPanel(list[i].name, list[i].ctx); panel.classList.add("on");
      const cl = panel.querySelector(".pk-close"); if (cl) cl.onclick = () => focus(sel);
      if (!wide) panel.scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "nearest" });
    }
    stage.addEventListener("click", e => { const b = e.target.closest(".pk-p"); if (b) focus(+b.dataset.i); });
    addEventListener("keydown", e => { if (e.key === "Escape" && sel >= 0) focus(sel); });
    const tabs = { totm: $("tabTotm"), trio: $("tabTrio") };
    for (const k in tabs) tabs[k].onclick = () => { mode = k; for (const j in tabs) tabs[j].setAttribute("aria-selected", j === k); draw(); };
    draw();
    addEventListener("resize", () => { if (sel >= 0) { const s = sel; sel = -1; focus(s); } });
  })();

  /* ================= D. Stadium fly-through ================= */
  (function stadium() {
    const sec = $("stadium"), cv = $("cvD");
    const P = D.players, mostGoals = P.slice().sort((a, b) => b.gf - a.gf)[0], mostMp = P.slice().sort((a, b) => b.mp - a.mp)[0], bestGd = P.slice().sort((a, b) => b.gd - a.gd)[0];
    $("fd1").innerHTML = '<small>01 · THE CLUB</small><h3>' + esc(D.month) + ' in numbers</h3><p>' + P.length + ' players took the pitch this month.</p><ol>'
      + '<li>Most goals<b>' + esc(mostGoals.name) + ' · ' + mostGoals.gf + '</b></li><li>Most matches<b>' + esc(mostMp.name) + ' · ' + mostMp.mp + '</b></li><li>Best goal difference<b>' + esc(bestGd.name) + ' · +' + bestGd.gd + '</b></li></ol>';
    $("fd2").innerHTML = '<small>02 · THE RACE</small><h3>' + esc(P[0].name) + ' takes the month</h3><p>' + P[0].pts + ' points from ' + P[0].mp + ' matches, ' + (P[0].pts - P[1].pts) + ' clear at the top.</p><ol>'
      + P.slice(0, 3).map(p => '<li>' + p.rank + '. ' + esc(p.name) + '<b>' + p.pts + ' pts</b></li>').join("") + '</ol>';
    const T = D.teams;
    $("fd3").innerHTML = '<small>03 · BPC TRIO</small><h3>' + esc(T[0].name) + ' lead the way</h3><p>After ' + T[0].p + ' rounds of the round robin.</p><ol>'
      + T.slice(0, 3).map(t => '<li>' + t.pos + '. ' + esc(t.name) + '<b>' + t.pts + ' pts</b></li>').join("") + '</ol>';
    const chapters = [...sec.querySelectorAll(".fd-ch")], num = $("fdNum");

    // ---- build the stadium once ----
    const ground = [], turf = [], world = [];
    let into = world;
    const quad = (a, b, c, d, col, extra) => into.push(Object.assign({ p: [a, b, c, d], c: col }, extra || {}));
    // ground around the stadium (drawn first, always underneath)
    into = ground;
    for (let i = -4; i < 4; i++) for (let j = -4; j < 4; j++) quad([i * 70, -0.05, j * 70], [(i + 1) * 70, -0.05, j * 70], [(i + 1) * 70, -0.05, (j + 1) * 70], [i * 70, -0.05, (j + 1) * 70], (i + j) % 2 ? "#0a1624" : "#0b1828");
    // concourse apron around the pitch
    quad([-46, -0.02, -66], [46, -0.02, -66], [46, -0.02, 66], [-46, -0.02, 66], "#14324a");
    pitchPolys("#22a362", "#1d9257", 6).forEach(x => turf.push(x));
    into = world;
    const crowd = [];
    const tiers = ["#1e3160", "#182850", "#22386c"];
    // long sides (x = ±), segments along z
    for (const s of [-1, 1]) {
      const nz = 10;
      for (let i = 0; i < nz; i++) {
        const z0 = -60 + i * 12, z1 = z0 + 12;
        if (s === -1 && z1 > -6 && z0 < 6) { // players' tunnel gap: upper tier only
          for (let t = 1; t < 3; t++) { const x0 = s * (40 + t * 9), x1 = s * (40 + (t + 1) * 9), y0 = 2 + t * 7.5, y1 = 2 + (t + 1) * 7.5; quad([x0, y0, z0], [x1, y1, z0], [x1, y1, z1], [x0, y0, z1], tiers[t]); }
          continue;
        }
        for (let t = 0; t < 3; t++) {
          const x0 = s * (40 + t * 9), x1 = s * (40 + (t + 1) * 9), y0 = 2 + t * 7.5, y1 = 2 + (t + 1) * 7.5;
          quad([x0, y0, z0], [x1, y1, z0], [x1, y1, z1], [x0, y0, z1], tiers[t]);
          for (let k = 0; k < (small() ? 7 : 14); k++) { const u = Math.random(), v = Math.random(); crowd.push([lerp(x0, x1, v), lerp(y0, y1, v) + 0.6, lerp(z0, z1, u)]); }
        }
        quad([s * 40, 0, z0], [s * 40, 2, z0], [s * 40, 2, z1], [s * 40, 0, z1], "#0f1c36"); // front wall
        quad([s * 67, 24.5, z0], [s * 67, 0, z0], [s * 67, 0, z1], [s * 67, 24.5, z1], "#0c1630"); // back wall
        quad([s * 67, 31, z0], [s * 46, 31, z0], [s * 46, 31, z1], [s * 67, 31, z1], "#0a1226", { s: "rgba(150,190,255,.25)" }); // roof
      }
    }
    // ends (z = ±), segments along x
    for (const s of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        const x0 = -40 + i * 10, x1 = x0 + 10;
        for (let t = 0; t < 3; t++) {
          const z0 = s * (58 + t * 9), z1 = s * (58 + (t + 1) * 9), y0 = 2 + t * 7.5, y1 = 2 + (t + 1) * 7.5;
          quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z1], [x0, y1, z1], tiers[(t + 1) % 3]);
          for (let k = 0; k < (small() ? 6 : 12); k++) { const u = Math.random(), v = Math.random(); crowd.push([lerp(x0, x1, u), lerp(y0, y1, v) + 0.6, lerp(z0, z1, v)]); }
        }
        quad([x0, 0, s * 58], [x1, 0, s * 58], [x1, 2, s * 58], [x0, 2, s * 58], "#0f1c36");
        quad([x0, 24.5, s * 85], [x1, 24.5, s * 85], [x1, 0, s * 85], [x0, 0, s * 85], "#0c1630");
      }
    }
    // players' tunnel: from outside (x=-95) to the touchline (x=-38)
    const TW = 2.6, TH = 3.2;
    for (let x = -95; x < -38; x += 6) {
      const x1 = Math.min(x + 6, -38);
      quad([x, 0, -TW], [x1, 0, -TW], [x1, TH, -TW], [x, TH, -TW], "#111c33");
      quad([x, 0, TW], [x1, 0, TW], [x1, TH, TW], [x, TH, TW], "#111c33");
      quad([x, TH, -TW], [x1, TH, -TW], [x1, TH, TW], [x, TH, TW], "#0b1426");
      quad([x, 0.01, -TW], [x1, 0.01, -TW], [x1, 0.01, TW], [x, 0.01, TW], "#1a2440");
      quad([x + 2, TH - 0.02, -0.6], [x + 3.2, TH - 0.02, -0.6], [x + 3.2, TH - 0.02, 0.6], [x + 2, TH - 0.02, 0.6], "#dbe8ff");
    }
    // tunnel entrance building outside
    quad([-95, 0, -6], [-95, 6, -6], [-95, 6, -TW], [-95, 0, -TW], "#16264a"); quad([-95, 0, TW], [-95, 6, TW], [-95, 6, 6], [-95, 0, 6], "#16264a"); quad([-95, TH, -TW], [-95, 6, -TW], [-95, 6, TW], [-95, TH, TW], "#16264a");
    // floodlight towers
    const LIGHTS = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * 58, z = sz * 76;
      quad([x - 0.8, 0, z], [x + 0.8, 0, z], [x + 0.8, 52, z], [x - 0.8, 52, z], "#22304d");
      quad([x, 0, z - 0.8], [x, 0, z + 0.8], [x, 52, z + 0.8], [x, 52, z - 0.8], "#1b2640");
      quad([x - 5, 50, z], [x + 5, 50, z], [x + 5, 56, z], [x - 5, 56, z], "#fff3c6");
      LIGHTS.push([x, 53, z]);
    }
    const stars = Array.from({ length: 140 }, () => [Math.random(), Math.random() * 0.6, Math.random() * 1.4 + 0.3]);

    const KEYS = [
      { t: 0, pos: [0, 200, -310], tgt: [0, 0, 0] },
      { t: 0.18, pos: [-150, 95, -170], tgt: [0, 5, 0] },
      { t: 0.36, pos: [-140, 9, -2], tgt: [-70, 3, 0] },
      { t: 0.5, pos: [-82, 1.8, 0], tgt: [-30, 1.8, 0] },
      { t: 0.62, pos: [-40, 1.8, 0], tgt: [0, 2.2, 0] },
      { t: 0.76, pos: [-22, 7, -30], tgt: [0, 0, 8] },
      { t: 0.9, pos: [12, 30, -74], tgt: [0, 0, 0] },
      { t: 1, pos: [66, 48, -86], tgt: [0, 0, 0] }
    ];
    function render(p) {
      const { ctx, W, H } = fitCanvas(cv);
      const C = camAt(KEYS, p), cam = camera(C.pos, C.tgt, small() ? 66 : 56, W, H);
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#02050f"); g.addColorStop(0.65, "#0a1838"); g.addColorStop(1, "#142a5a");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#fff";
      for (const s of stars) { ctx.globalAlpha = 0.35 + 0.4 * Math.sin(s[2] * 40 + p * 20); ctx.fillRect(s[0] * W, s[1] * H, s[2], s[2]); }
      ctx.globalAlpha = 1;
      glow(ctx, cam, [0, 10, 0], 120, "rgba(120,170,255,.55)", 0.6);
      const fog = { c: "#0a1838", near: 120, far: 520, max: 0.75 };
      drawPolys(ctx, cam, ground, fog);
      drawPolys(ctx, cam, turf, fog);
      pitchLines(ctx, cam, "rgba(255,255,255,.75)", small() ? 1.2 : 1.6);
      drawPolys(ctx, cam, world, fog);
      // crowd
      const flash = Math.floor(p * 400);
      crowd.forEach((c, i) => {
        const q = toCam(cam, c); if (q[2] < NEAR) return;
        const s = proj(cam, q), r = clamp(0.45 * cam.focal / q[2], 0.6, 5);
        ctx.fillStyle = (i * 7 + flash) % 97 === 0 ? "#ffffff" : ["#f6b73c", "#e9eefb", "#5b8cff", "#c2405a"][i % 4];
        ctx.fillRect(s[0] - r / 2, s[1] - r / 2, r, r);
      });
      // floodlights: beams + glow
      LIGHTS.forEach(L => {
        const a = toCam(cam, L), b1 = toCam(cam, [L[0] * 0.1, 0, L[2] * 0.25]);
        if (a[2] > NEAR && b1[2] > NEAR) {
          const sa = proj(cam, a), sb = proj(cam, b1), wdt = 30 * cam.focal / b1[2];
          const gr = ctx.createLinearGradient(sa[0], sa[1], sb[0], sb[1]); gr.addColorStop(0, "rgba(255,246,214,.22)"); gr.addColorStop(1, "rgba(255,246,214,0)");
          ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = gr;
          ctx.beginPath(); ctx.moveTo(sa[0], sa[1]); ctx.lineTo(sb[0] - wdt, sb[1]); ctx.lineTo(sb[0] + wdt, sb[1]); ctx.closePath(); ctx.fill();
          ctx.globalCompositeOperation = "source-over";
        }
        glow(ctx, cam, L, 16, "rgba(255,248,220,1)", 0.95);
      });
      // light at the end of the tunnel
      if (p > 0.38 && p < 0.66) glow(ctx, cam, [-38, 1.8, 0], 5, "rgba(230,245,255,.9)", smooth(0.38, 0.5, p) * (1 - smooth(0.6, 0.66, p)));
      // chapters
      let n = 1;
      chapters.forEach((ch, i) => { const on = RM ? true : p >= +ch.dataset.from && p < +ch.dataset.to; ch.classList.toggle("on", on); if (p >= +ch.dataset.from) n = i + 1; });
      num.textContent = "0" + n;
    }
    const s = scene(sec, render);
    if (RM) s.set(0.86);
  })();
})();
