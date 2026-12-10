/* BPC preview: A matchday journey, C pick your player, D stadium fly-through.
   Everything is drawn in code (canvas + DOM): no images, videos or 3D libraries are downloaded. */
(() => {
  const D = window.BPC_PREVIEW;
  // icons live in /icons next to the site root, wherever this script is loaded from
  const ICON_BASE = new URL("../icons/", (document.currentScript && document.currentScript.src) || location.href).href;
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
  let NOW = 0; // seconds, for live animation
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
    return "#" + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
  }
  // draw world polygons with painter's sort; poly = {p:[[x,y,z]...], c:"#hex", s?:stroke, a?:alpha}
  // Painter's-sorted polygons. P.tex paints a texture over the quad (affine triangles);
  // `cull` (a screen box) skips outdoor polygons that can't be seen, e.g. from inside the tunnel.
  function drawPolys(ctx, cam, polys, fog, cull) {
    const list = [];
    for (const P of polys) {
      const pts = P.dynP ? P.dynP(NOW) : P.p;
      const cp = clipNear(pts.map(v => toCam(cam, v)));
      if (cp.length < 3) continue;
      const s = cp.map(q => proj(cam, q));
      if (cull && !P.indoor) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of s) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; } if (x1 < cull[0] || x0 > cull[2] || y1 < cull[1] || y0 > cull[3]) continue; }
      let z = 0; for (const q of cp) z += q[2]; z /= cp.length;
      list.push({ s, z, P, pts });
    }
    list.sort((a, b) => b.z - a.z);
    for (const it of list) {
      const P = it.P;
      ctx.beginPath(); ctx.moveTo(it.s[0][0], it.s[0][1]);
      for (let i = 1; i < it.s.length; i++) ctx.lineTo(it.s[i][0], it.s[i][1]);
      ctx.closePath();
      ctx.globalAlpha = P.a == null ? 1 : P.a;
      const col = P.dyn ? P.dyn(NOW) : P.c;
      const fa = fog && !P.glow ? clamp((it.z - fog.near) / (fog.far - fog.near)) * fog.max : 0;
      ctx.fillStyle = fa ? hexMix(col, fog.c, fa) : col;
      ctx.fill();
      if (P.s) { ctx.strokeStyle = P.s; ctx.lineWidth = P.lw || 1; ctx.stroke(); }
      if (P.tex && P.tex.ready !== false) {
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const q of it.s) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
        if ((x1 - x0) * (y1 - y0) > 50 && x1 > 0 && y1 > 0 && x0 < cam.W && y0 < cam.H) {
          texQuad(ctx, cam, it.pts, P.dynUV ? P.dynUV(NOW) : P.uv, P.tex, P.sub || [1, 1]);
          if (fa > 0.04) { ctx.beginPath(); ctx.moveTo(it.s[0][0], it.s[0][1]); for (let i = 1; i < it.s.length; i++) ctx.lineTo(it.s[i][0], it.s[i][1]); ctx.closePath(); ctx.globalAlpha = fa; ctx.fillStyle = fog.c; ctx.fill(); ctx.globalAlpha = 1; }
        }
      }
    }
    ctx.globalAlpha = 1;
  }
  // affine-mapped textured triangle, slightly enlarged to hide seams
  function texTri(ctx, img, s0, s1, s2, t0, t1, t2) {
    const cx = (s0[0] + s1[0] + s2[0]) / 3, cy = (s0[1] + s1[1] + s2[1]) / 3, g = p => { const dx = p[0] - cx, dy = p[1] - cy, l = Math.hypot(dx, dy) || 1; return [p[0] + dx / l * 0.7, p[1] + dy / l * 0.7]; };
    const a = g(s0), b = g(s1), c = g(s2);
    const den = t0[0] * (t1[1] - t2[1]) + t1[0] * (t2[1] - t0[1]) + t2[0] * (t0[1] - t1[1]);
    if (Math.abs(den) < 1e-6) return;
    const m11 = (s0[0] * (t1[1] - t2[1]) + s1[0] * (t2[1] - t0[1]) + s2[0] * (t0[1] - t1[1])) / den;
    const m12 = (s0[1] * (t1[1] - t2[1]) + s1[1] * (t2[1] - t0[1]) + s2[1] * (t0[1] - t1[1])) / den;
    const m21 = (s0[0] * (t2[0] - t1[0]) + s1[0] * (t0[0] - t2[0]) + s2[0] * (t1[0] - t0[0])) / den;
    const m22 = (s0[1] * (t2[0] - t1[0]) + s1[1] * (t0[0] - t2[0]) + s2[1] * (t1[0] - t0[0])) / den;
    const dx = (s0[0] * (t1[0] * t2[1] - t2[0] * t1[1]) + s1[0] * (t2[0] * t0[1] - t0[0] * t2[1]) + s2[0] * (t0[0] * t1[1] - t1[0] * t0[1])) / den;
    const dy = (s0[1] * (t1[0] * t2[1] - t2[0] * t1[1]) + s1[1] * (t2[0] * t0[1] - t0[0] * t2[1]) + s2[1] * (t0[0] * t1[1] - t1[0] * t0[1])) / den;
    ctx.save(); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.closePath(); ctx.clip();
    ctx.transform(m11, m12, m21, m22, dx, dy); ctx.drawImage(img, 0, 0); ctx.restore();
  }
  // world quad a,b,c,d with texture coords (in texture pixels), subdivided to limit perspective warping
  function texQuad(ctx, cam, P4, uv, img, sub) {
    const [nx, ny] = sub, bil = (A, u, v) => { const top = A[0].map((_, k) => lerp(A[0][k], A[1][k], u)), bot = A[0].map((_, k) => lerp(A[3][k], A[2][k], u)); return top.map((_, k) => lerp(top[k], bot[k], v)); };
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const u0 = i / nx, u1 = (i + 1) / nx, v0 = j / ny, v1 = (j + 1) / ny;
      const W4 = [bil(P4, u0, v0), bil(P4, u1, v0), bil(P4, u1, v1), bil(P4, u0, v1)], T4 = [bil(uv, u0, v0), bil(uv, u1, v0), bil(uv, u1, v1), bil(uv, u0, v1)];
      const C4 = W4.map(p => toCam(cam, p));
      if (C4.some(q => q[2] < NEAR)) continue;
      const S4 = C4.map(q => proj(cam, q));
      texTri(ctx, img, S4[0], S4[1], S4[2], T4[0], T4[1], T4[2]);
      texTri(ctx, img, S4[0], S4[2], S4[3], T4[0], T4[2], T4[3]);
    }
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
  // Sticky scroll scene. While on screen it keeps animating (crowd, lights, grain) even when
  // the visitor isn't scrolling; scroll position drives the story. Phones render at ~30 fps.
  function scene(section, render, ease) {
    let shown = 0, target = 0, visible = false, raf = 0, last = 0;
    const read = () => { const r = section.getBoundingClientRect(), span = section.offsetHeight - innerHeight; target = span > 0 ? clamp(-r.top / span) : 0; };
    const loop = now => {
      raf = 0; if (!visible) return;
      if (!(small() && now - last < 30)) {
        last = now; NOW = now / 1000;
        shown += (target - shown) * (ease || 0.12); if (Math.abs(target - shown) < 0.0004) shown = target;
        render(shown, NOW);
      }
      if (!RM && !document.hidden) raf = requestAnimationFrame(loop);
    };
    const start = () => { read(); if (!raf) raf = requestAnimationFrame(loop); };
    new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); if (visible) start(); }, { rootMargin: "60px" }).observe(section);
    addEventListener("scroll", () => { if (visible) { read(); if (RM) { shown = target; render(shown, 0); } } }, { passive: true });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && visible) start(); });
    return { set(p) { target = shown = p; render(p, 0); } };
  }
  /* ---------------- pitch + stadium (shared by A and D) ---------------- */
  const PL = 52.5, PW = 34;
  function pitchPolys(colA, colB, rows) {
    const polys = [], n = 18, m = rows || 6;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const z0 = -PL - 3 + i * ((2 * PL + 6) / n), z1 = z0 + (2 * PL + 6) / n, x0 = -PW - 4 + j * ((2 * PW + 8) / m), x1 = x0 + (2 * PW + 8) / m;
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
    const circ = (cx, cz, r, a0, a1) => { let prev = null; for (let a = a0; a <= a1 + 1e-6; a += (a1 - a0) / 40) { const p = [cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r]; if (prev) L(prev, p); prev = p; } };
    circ(0, 0, 9.15, 0, Math.PI * 2);
    circ(0, PL - 11, 9.15, Math.PI + 0.93, Math.PI * 2 - 0.93);
    circ(0, -PL + 11, 9.15, 0.93, Math.PI - 0.93);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) circ(sx * PW, sz * PL, 1, sz > 0 ? (sx > 0 ? Math.PI : -Math.PI / 2) : (sx > 0 ? Math.PI / 2 : 0), sz > 0 ? (sx > 0 ? 1.5 * Math.PI : 0) : (sx > 0 ? Math.PI : Math.PI / 2));
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    for (const z of [PL - 11, -PL + 11, 0]) { const q = toCam(cam, [0, 0, z]); if (q[2] > NEAR) { const s = proj(cam, q); ctx.beginPath(); ctx.arc(s[0], s[1], clamp(0.18 * cam.focal / q[2], 1.2, 5), 0, 7); ctx.fillStyle = color; ctx.fill(); } }
  }
  function glow(ctx, cam, p, rWorld, color, alpha, squash) {
    const q = toCam(cam, p); if (q[2] < NEAR) return;
    const s = proj(cam, q), r = clamp(rWorld * cam.focal / q[2], 4, 1400);
    const g = ctx.createRadialGradient(s[0], s[1], 0, s[0], s[1], r);
    g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = alpha; ctx.fillStyle = g;
    if (squash) { ctx.translate(s[0], s[1]); ctx.scale(1, squash); ctx.translate(-s[0], -s[1]); }
    ctx.fillRect(s[0] - r, s[1] - r, r * 2, r * 2); ctx.restore();
  }

  /* ---------------- BPC branding textures (drawn once, by code) ---------------- */
  const NAVY = "#14306f", NAVY2 = "#0b1b45", GOLD = "#f6b73c", CREAM = "#f3ead6";
  const SHIRT_PATH = new Path2D("M30 10 L49 3 Q60 11 71 3 L90 10 L117 33 L102 56 L91 47 L91 138 Q60 143 29 138 L29 47 L18 56 L3 33 Z");
  const crestImg = new Image(); let crestOk = false;
  const DISP = "'Bricolage Grotesque','Arial Black',Arial,sans-serif";
  function mk(w, h, draw) { const c = document.createElement("canvas"); c.width = w; c.height = h; c.draw = draw; draw(c.getContext("2d"), w, h); return c; }
  function crest(x, cx, cy, r) {
    x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fillStyle = "#050b1c"; x.fill(); x.lineWidth = r * 0.1; x.strokeStyle = GOLD; x.stroke(); x.clip();
    if (crestOk) x.drawImage(crestImg, cx - r * 0.92, cy - r * 0.92, r * 1.84, r * 1.84);
    else { x.fillStyle = GOLD; x.font = "800 " + Math.round(r * 0.7) + "px " + DISP; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("BPC", cx, cy); }
    x.restore();
  }
  function fitText(x, txt, maxW, size, weight) { let s = size; x.font = (weight || 800) + " " + s + "px " + DISP; while (x.measureText(txt).width > maxW && s > 8) { s -= 2; x.font = (weight || 800) + " " + s + "px " + DISP; } return s; }
  // stadium seats with lettering picked out in gold seats
  const seats = (w, h, word) => mk(w, h, (x, W, H) => {
    x.fillStyle = "#1d3a80"; x.fillRect(0, 0, W, H);
    x.fillStyle = GOLD; x.textAlign = "center"; x.textBaseline = "middle"; fitText(x, word, W * 0.94, H * 0.78); x.fillText(word, W / 2, H * 0.52);
    for (let y = 0; y < H; y += 8) { x.fillStyle = "rgba(0,0,0,.35)"; x.fillRect(0, y, W, 2); }
    for (let c = 0; c < W; c += 7) { x.fillStyle = "rgba(0,0,0,.18)"; x.fillRect(c, 0, 1, H); }
    x.fillStyle = "rgba(0,0,0,.45)"; x.fillRect(0, H / 3 - 3, W, 6); x.fillRect(0, 2 * H / 3 - 3, W, 6);
  });
  const TEX = {};
  function buildTextures() {
    const old = Object.assign({}, TEX);
    buildInto();
    // polygons hold the first canvases, so later rebuilds (crest/fonts loaded) paint into them
    for (const k in old) { const o = old[k], n = TEX[k], x = o.getContext("2d"); x.clearRect(0, 0, o.width, o.height); x.drawImage(n, 0, 0); TEX[k] = o; }
    window.dispatchEvent(new Event("bpc-tex"));
  }
  function buildInto() {
    TEX.seatE = seats(2048, 360, "BRAHMANBARIA PES CLUB");
    TEX.seatW = seats(2048, 360, "B  P  C");
    TEX.seatN = seats(1024, 360, "BPC");
    TEX.seatS = seats(1024, 360, "BPC");
    // LED boards: two copies of a 1024 px loop so the text can scroll
    TEX.led = mk(2048, 48, (x, W, H) => {
      for (let k = 0; k < 2; k++) {
        const o = k * 1024;
        x.fillStyle = "#050b1c"; x.fillRect(o, 0, 1024, H);
        x.fillStyle = NAVY; x.fillRect(o, 0, 512, H); x.fillStyle = GOLD; x.fillRect(o + 512, 0, 512, H);
        x.textBaseline = "middle"; x.textAlign = "center";
        x.fillStyle = GOLD; x.font = "800 30px " + DISP; x.fillText("BRAHMANBARIA PES CLUB", o + 256, H / 2 + 1);
        x.fillStyle = "#0b1b45"; x.font = "800 34px " + DISP; x.fillText("BPC  ·  MATCHDAY", o + 768, H / 2 + 1);
      }
      for (let c = 0; c < W; c += 3) { x.fillStyle = "rgba(0,0,0,.25)"; x.fillRect(c, 0, 1, H); }
    });
    TEX.screen = mk(512, 192, (x, W, H) => {
      const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#0b1b45"); g.addColorStop(1, "#1d3a80"); x.fillStyle = g; x.fillRect(0, 0, W, H);
      crest(x, 96, H / 2, 70);
      x.fillStyle = "#fff"; x.textAlign = "left"; x.textBaseline = "middle"; x.font = "800 64px " + DISP; x.fillText("BPC", 190, H / 2 - 24);
      x.fillStyle = GOLD; x.font = "700 26px " + DISP; x.fillText("BRAHMANBARIA PES CLUB", 190, H / 2 + 30);
      for (let y = 0; y < H; y += 3) { x.fillStyle = "rgba(0,0,0,.12)"; x.fillRect(0, y, W, 1); }
    });
    TEX.facade = mk(2048, 160, (x, W, H) => {
      x.fillStyle = "#0a1430"; x.fillRect(0, 0, W, H);
      x.shadowColor = GOLD; x.shadowBlur = 18; x.fillStyle = "#ffd77a"; x.textAlign = "center"; x.textBaseline = "middle"; fitText(x, "BRAHMANBARIA PES CLUB", W * 0.78, 108); x.fillText("BRAHMANBARIA PES CLUB", W * 0.55, H / 2 + 4); x.shadowBlur = 0;
      crest(x, 150, H / 2, 62);
    });
    // tunnel walls (left/right as you walk out towards the pitch)
    const tunnel = flip => mk(2048, 116, (x, W, H) => {
      const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#0e2356"); g.addColorStop(1, "#081638"); x.fillStyle = g; x.fillRect(0, 0, W, H);
      x.fillStyle = GOLD; x.fillRect(0, H * 0.62, W, 4); x.fillStyle = "#ffffff22"; x.fillRect(0, H * 0.66, W, 1);
      for (let px = 0; px < W; px += 144) { const gl = x.createLinearGradient(px, 0, px + 10, 0); gl.addColorStop(0, "#dbe8ff"); gl.addColorStop(1, "#9fb8ff"); x.fillStyle = gl; x.fillRect(px + 2, 6, 5, H - 12); }
      x.textBaseline = "middle"; x.textAlign = "center";
      const items = flip ? ["BRAHMANBARIA PES CLUB", "★", "BPC", "★", "BRAHMANBARIA PES CLUB", "★", "BPC"] : ["BPC", "★", "BRAHMANBARIA PES CLUB", "★", "BPC", "★", "BRAHMANBARIA PES CLUB"];
      const step = W / items.length;
      items.forEach((t, i) => { const cx = step * i + step / 2; if (t === "★") crest(x, cx, H * 0.35, 26); else { x.fillStyle = "#ffffff"; fitText(x, t, step * 1.6, t === "BPC" ? 46 : 26); x.fillText(t, cx, H * 0.35); } });
    });
    TEX.tunL = tunnel(false); TEX.tunR = tunnel(true);
    TEX.exit = mk(512, 96, (x, W, H) => { x.fillStyle = "#081638"; x.fillRect(0, 0, W, H); x.strokeStyle = GOLD; x.lineWidth = 4; x.strokeRect(4, 4, W - 8, H - 8); x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle"; x.font = "800 50px " + DISP; x.fillText("THIS IS BPC", W / 2 + 30, H / 2 + 2); crest(x, 58, H / 2, 32); });
    // dressing room: lockers with nameplates and hanging shirts
    const tm = D.players.slice(0, 14);
    const lockers = (names, start) => mk(2048, 272, (x, W, H) => {
      x.fillStyle = "#2b1d12"; x.fillRect(0, 0, W, H);
      const n = names.length, cw = W / n;
      names.forEach((p, i) => {
        const x0 = i * cw + 6, w = cw - 12;
        const g = x.createLinearGradient(x0, 0, x0 + w, 0); g.addColorStop(0, "#6b4426"); g.addColorStop(0.5, "#8a5a33"); g.addColorStop(1, "#5a381f"); x.fillStyle = g; x.fillRect(x0, 14, w, H - 28);
        x.fillStyle = "#1a120b"; x.fillRect(x0 + 10, 56, w - 20, H - 100);
        x.fillStyle = GOLD; x.fillRect(x0 + 18, 22, w - 36, 24); x.fillStyle = "#1a1200"; x.textAlign = "center"; x.textBaseline = "middle"; fitText(x, first(p.name).toUpperCase(), w - 46, 16); x.fillText(first(p.name).toUpperCase(), x0 + w / 2, 35);
        // hanging shirt
        x.save(); const sc = (w - 40) / 120; x.translate(x0 + 20, 72); x.scale(sc, sc);
        x.fillStyle = NAVY; x.fill(SHIRT_PATH); x.strokeStyle = GOLD; x.lineWidth = 3; x.stroke(SHIRT_PATH);
        x.fillStyle = GOLD; x.textAlign = "center"; x.font = "800 50px " + DISP; x.fillText(String(start + i), 60, 98);
        x.font = "800 11px " + DISP; x.fillText(first(p.name).toUpperCase().slice(0, 10), 60, 44);
        x.restore();
        x.fillStyle = "#3b2a1c"; x.fillRect(x0, H - 30, w, 16);
      });
    });
    TEX.lockN = lockers(tm.slice(0, 7), 1); TEX.lockS = lockers(tm.slice(7, 14), 8);
    TEX.back = mk(1024, 228, (x, W, H) => {
      x.fillStyle = "#e9e3d6"; x.fillRect(0, 0, W, H);
      x.fillStyle = "#14306f"; x.fillRect(0, 0, W, 30); x.fillStyle = GOLD; x.textAlign = "center"; x.textBaseline = "middle"; x.font = "800 20px " + DISP; x.fillText("BRAHMANBARIA PES CLUB · DRESSING ROOM", W / 2, 16);
      crest(x, 150, 128, 78);
      // tactics board
      x.fillStyle = "#fdfdfb"; x.fillRect(300, 46, 640, 168); x.strokeStyle = "#9aa3b5"; x.lineWidth = 4; x.strokeRect(300, 46, 640, 168);
      x.strokeStyle = "#1f7a49"; x.lineWidth = 2; x.strokeRect(330, 60, 580, 140); x.beginPath(); x.moveTo(620, 60); x.lineTo(620, 200); x.stroke(); x.beginPath(); x.arc(620, 130, 26, 0, 7); x.stroke();
      const F = [[880, 130], [820, 76], [820, 184], [760, 104], [760, 156], [700, 130], [660, 80], [660, 180], [560, 110], [560, 150], [460, 130]];
      F.forEach((f, i) => { x.beginPath(); x.arc(f[0], f[1], 12, 0, 7); x.fillStyle = i === 0 ? "#c0353f" : "#14306f"; x.fill(); x.fillStyle = "#fff"; x.font = "800 11px " + DISP; x.fillText(String(i + 1), f[0], f[1] + 1); });
      x.strokeStyle = "#c0353f"; x.lineWidth = 2.5; x.beginPath(); x.moveTo(700, 130); x.quadraticCurveTo(760, 60, 870, 118); x.stroke();
      x.fillStyle = "#14306f"; x.font = "800 18px " + DISP; x.textAlign = "left"; x.fillText("4-3-3 · PRESS HIGH", 340, 214 - 6 - 160 + 160);
    });
    TEX.door = mk(1024, 228, (x, W, H) => {
      x.fillStyle = "#14306f"; x.fillRect(0, 0, W, H); x.fillStyle = GOLD; x.fillRect(0, H - 40, W, 6);
      x.fillStyle = "#081638"; x.fillRect(W / 2 - 150, 40, 300, H - 40);
      x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle"; x.font = "800 30px " + DISP; x.fillText("TO THE PITCH", W / 2, 22);
      crest(x, 210, 110, 60); crest(x, W - 210, 110, 60);
    });
    TEX.floor = mk(1024, 614, (x, W, H) => {
      x.fillStyle = "#0e2356"; x.fillRect(0, 0, W, H);
      for (let i = 0; i < 40; i++) { x.fillStyle = "rgba(255,255,255,0.015)"; x.fillRect(0, i * 16, W, 8); }
      x.strokeStyle = GOLD; x.lineWidth = 6; x.beginPath(); x.arc(W / 2, H / 2, 210, 0, 7); x.stroke(); x.lineWidth = 2; x.beginPath(); x.arc(W / 2, H / 2, 228, 0, 7); x.stroke();
      crest(x, W / 2, H / 2, 170);
    });
    Object.values(TEX).forEach(t => t.ready = true);
  }
  buildTextures();
  window.BPC_TEX = TEX;
  crestImg.onload = () => { crestOk = true; buildTextures(); };
  crestImg.src = ICON_BASE + "icon-192.png";
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => buildTextures());

  /* ---------------- stadium, tunnel and dressing room ---------------- */
  const STAD = (() => {
    const ground = [], turf = [], world = [], crowd = [], LIGHTS = [];
    let into = world;
    const quad = (a, b, c, d, col, extra) => into.push(Object.assign({ p: [a, b, c, d], c: col }, extra || {}));
    const tquad = (a, b, c, d, col, tex, uv, extra) => quad(a, b, c, d, col, Object.assign({ tex, uv }, extra || {}));
    into = ground;
    for (let i = -4; i < 4; i++) for (let j = -4; j < 4; j++) quad([i * 70, -0.05, j * 70], [(i + 1) * 70, -0.05, j * 70], [(i + 1) * 70, -0.05, (j + 1) * 70], [i * 70, -0.05, (j + 1) * 70], (i + j) % 2 ? "#0a1624" : "#0b1828");
    quad([-46, -0.02, -66], [46, -0.02, -66], [46, -0.02, 66], [-46, -0.02, 66], "#123a2c");
    pitchPolys("#2bb06a", "#25a161", 6).forEach(x => turf.push(x));
    into = world;
    const dense = small() ? 0.5 : 0.9;
    const addCrowd = (a, b, c, d, n) => { for (let k = 0; k < n * dense; k++) { const u = Math.random(), v = 0.25 + Math.random() * 0.75; const top = [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)], bot = [lerp(d[0], c[0], u), lerp(d[1], c[1], u), lerp(d[2], c[2], u)]; crowd.push({ p: [lerp(top[0], bot[0], v), lerp(top[1], bot[1], v) + 0.5, lerp(top[2], bot[2], v)], c: ["#f6b73c", "#e9eefb", "#5b8cff", "#c2405a", "#e9eefb", "#14306f"][k % 6], ph: Math.random() * 6.28 }); } };
    const SW = 2048, SH = 360, EW = 1024;
    // long sides: east spells BRAHMANBARIA PES CLUB, west spells B P C (the tunnel opens under it)
    for (const s of [-1, 1]) {
      for (let i = 0; i < 10; i++) {
        const z0 = -60 + i * 12, z1 = z0 + 12, gap = s === -1 && z1 > -6 && z0 < 6;
        const U = z => (s > 0 ? (60 - z) / 120 : (z + 60) / 120) * SW;
        for (let t = gap ? 1 : 0; t < 3; t++) {
          const x0 = s * (40 + t * 9), x1 = s * (40 + (t + 1) * 9), y0 = 2 + t * 7.5, y1 = 2 + (t + 1) * 7.5, vt = (2 - t) / 3 * SH, vb = (3 - t) / 3 * SH;
          tquad([x1, y1, z0], [x1, y1, z1], [x0, y0, z1], [x0, y0, z0], "#1d3a80", s > 0 ? TEX.seatE : TEX.seatW, [[U(z0), vt], [U(z1), vt], [U(z1), vb], [U(z0), vb]]);
          addCrowd([x1, y1, z0], [x1, y1, z1], [x0, y0, z1], [x0, y0, z0], 9);
        }
        if (!gap) quad([s * 40, 0, z0], [s * 40, 2, z0], [s * 40, 2, z1], [s * 40, 0, z1], "#13223f");
        quad([s * 67, 24.5, z0], [s * 67, 0, z0], [s * 67, 0, z1], [s * 67, 24.5, z1], "#0c1630");
        quad([s * 67, 31, z0], [s * 44, 31, z0], [s * 44, 31, z1], [s * 67, 31, z1], "#0a1226");
        quad([s * 44.2, 30.6, z0], [s * 44.2, 31, z0], [s * 44.2, 31, z1], [s * 44.2, 30.6, z1], "#cfe0ff", { glow: 1 });
        quad([s * 46, 24.5, z0], [s * 46, 31, z0], [s * 46, 31, z0 + 0.4], [s * 46, 24.5, z0 + 0.4], "#24304e"); // roof columns
      }
    }
    // ends: BPC in the seats
    for (const s of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        const x0 = -40 + i * 10, x1 = x0 + 10, U = x => (s < 0 ? (40 - x) / 80 : (x + 40) / 80) * EW;
        for (let t = 0; t < 3; t++) {
          const z0 = s * (58 + t * 9), z1 = s * (58 + (t + 1) * 9), y0 = 2 + t * 7.5, y1 = 2 + (t + 1) * 7.5, vt = (2 - t) / 3 * SH, vb = (3 - t) / 3 * SH;
          tquad([x0, y1, z1], [x1, y1, z1], [x1, y0, z0], [x0, y0, z0], "#1d3a80", s < 0 ? TEX.seatN : TEX.seatS, [[U(x0), vt], [U(x1), vt], [U(x1), vb], [U(x0), vb]]);
          addCrowd([x0, y1, z1], [x1, y1, z1], [x1, y0, z0], [x0, y0, z0], 8);
        }
        quad([x0, 0, s * 58], [x1, 0, s * 58], [x1, 2, s * 58], [x0, 2, s * 58], "#13223f");
        quad([x0, 24.5, s * 85], [x1, 24.5, s * 85], [x1, 0, s * 85], [x0, 0, s * 85], "#0c1630");
      }
    }
    // outside of the south stand: the club name in lights (seen in the aerial shot)
    tquad([-40, 22, -85.3], [40, 22, -85.3], [40, 15, -85.3], [-40, 15, -85.3], "#0a1430", TEX.facade, [[0, 0], [2048, 0], [2048, 160], [0, 160]], { glow: 1, sub: [6, 1] });
    // big screen at the north end
    tquad([14, 36, -84.8], [-14, 36, -84.8], [-14, 26, -84.8], [14, 26, -84.8], "#0b1b45", TEX.screen, [[0, 0], [512, 0], [512, 192], [0, 192]], { glow: 1, sub: [3, 1] });
    // LED boards: the club name scrolls round the pitch
    const PXM = 1024 / 36;
    const led = (a, b, s0) => quad([a[0], 0.95, a[1]], [b[0], 0.95, b[1]], [b[0], 0, b[1]], [a[0], 0, a[1]], "#14306f", { glow: 1, tex: TEX.led, dynUV: t => { const st = (s0 * PXM + t * 45) % 1024, en = st + 9 * PXM; return [[st, 0], [en, 0], [en, 48], [st, 48]]; } });
    for (let i = 0; i < 12; i++) { const z0 = -54 + i * 9, z1 = z0 + 9; led([38, z1], [38, z0], i * 9); if (!(z1 > -6 && z0 < 6)) led([-38, z0], [-38, z1], i * 9 + 4); }
    for (let i = 0; i < 8; i++) { const x0 = -36 + i * 9, x1 = x0 + 9; led([x0, 56], [x1, 56], i * 9 + 2); led([x1, -56], [x0, -56], i * 9 + 6); }
    // dugouts either side of the tunnel
    for (const sz of [-1, 1]) {
      const z0 = sz * 7, z1 = sz * 15;
      quad([-39.5, 0, z0], [-39.5, 0, z1], [-39.5, 2.4, z1], [-39.5, 2.4, z0], "#0f1c36");
      quad([-39.5, 2.4, z0], [-39.5, 2.4, z1], [-36.5, 2.1, z1], [-36.5, 2.1, z0], "#9fc3ff", { a: 0.35, glow: 1 });
      quad([-39.4, 0.45, z0], [-39.4, 0.45, z1], [-38.4, 0.45, z1], [-38.4, 0.45, z0], "#c0353f");
      quad([-38.4, 0, z0], [-38.4, 0.45, z0], [-38.4, 0.45, z1], [-38.4, 0, z1], "#7a1d2a");
    }
    // corner flags (waving)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * PW, z = sz * PL;
      quad([x - 0.05, 0, z], [x + 0.05, 0, z], [x + 0.05, 1.6, z], [x - 0.05, 1.6, z], "#ffffff");
      quad([x, 1.6, z], [x, 1.6, z], [x, 1.2, z], [x, 1.2, z], GOLD, { dynP: t => { const w = Math.sin(t * 6 + x) * 0.15; return [[x, 1.6, z], [x + 0.55, 1.5 + w * 0.3, z + w], [x + 0.55, 1.15 + w * 0.3, z + w], [x, 1.2, z]]; } });
    }
    // players' tunnel under the west stand: branded walls, light strips, THIS IS BPC over the exit
    const TW = 2.6, TH = 3.2, TX0 = -95, TX1 = -38, TL = TX1 - TX0;
    for (let x = TX0; x < TX1; x += 6) {
      const x1 = Math.min(x + 6, TX1), uL = v => (TX1 - v) / TL * 2048, uR = v => (v - TX0) / TL * 2048;
      tquad([x1, TH, -TW], [x, TH, -TW], [x, 0, -TW], [x1, 0, -TW], "#0e2356", TEX.tunL, [[uL(x1), 0], [uL(x), 0], [uL(x), 116], [uL(x1), 116]], { indoor: 1, sub: [4, 1] });
      tquad([x, TH, TW], [x1, TH, TW], [x1, 0, TW], [x, 0, TW], "#0e2356", TEX.tunR, [[uR(x), 0], [uR(x1), 0], [uR(x1), 116], [uR(x), 116]], { indoor: 1, sub: [4, 1] });
      quad([x, TH, -TW], [x1, TH, -TW], [x1, TH, TW], [x, TH, TW], "#0a1530", { indoor: 1 });
      quad([x, 0.01, -TW], [x1, 0.01, -TW], [x1, 0.01, TW], [x, 0.01, TW], "#1b2445", { indoor: 1 });
      quad([x, 0.02, -0.08], [x1, 0.02, -0.08], [x1, 0.02, 0.08], [x, 0.02, 0.08], GOLD, { indoor: 1 });
      quad([x + 2, TH - 0.02, -0.7], [x + 3.4, TH - 0.02, -0.7], [x + 3.4, TH - 0.02, 0.7], [x + 2, TH - 0.02, 0.7], "#eef4ff", { glow: 1, indoor: 1 });
    }
    tquad([-41, 3.15, 2.2], [-41, 3.15, -2.2], [-41, 2.45, -2.2], [-41, 2.45, 2.2], "#081638", TEX.exit, [[0, 0], [512, 0], [512, 96], [0, 96]], { indoor: 1, glow: 1, sub: [3, 1] });
    // dressing room: x -125..-95, z -9..9, 4 m high, door to the tunnel at x = -95
    const RX0 = -125, RX1 = -95, RZ = 9, RH = 4;
    const LW = RX1 - RX0;
    tquad([RX1, RH, -RZ], [RX0, RH, -RZ], [RX0, 0, -RZ], [RX1, 0, -RZ], "#2b1d12", TEX.lockN, [[0, 0], [2048, 0], [2048, 272], [0, 272]], { indoor: 1, sub: [8, 2] });
    tquad([RX0, RH, RZ], [RX1, RH, RZ], [RX1, 0, RZ], [RX0, 0, RZ], "#2b1d12", TEX.lockS, [[0, 0], [2048, 0], [2048, 272], [0, 272]], { indoor: 1, sub: [8, 2] });
    tquad([RX0, RH, -RZ], [RX0, RH, RZ], [RX0, 0, RZ], [RX0, 0, -RZ], "#e9e3d6", TEX.back, [[0, 0], [1024, 0], [1024, 228], [0, 228]], { indoor: 1, sub: [6, 2] });
    // door wall (two panels and a lintel around the tunnel doorway)
    const du = z => (RZ - z) / (2 * RZ) * 1024;
    tquad([RX1, RH, RZ], [RX1, RH, TW], [RX1, 0, TW], [RX1, 0, RZ], "#14306f", TEX.door, [[du(RZ), 0], [du(TW), 0], [du(TW), 228], [du(RZ), 228]], { indoor: 1, sub: [3, 2] });
    tquad([RX1, RH, -TW], [RX1, RH, -RZ], [RX1, 0, -RZ], [RX1, 0, -TW], "#14306f", TEX.door, [[du(-TW), 0], [du(-RZ), 0], [du(-RZ), 228], [du(-TW), 228]], { indoor: 1, sub: [3, 2] });
    tquad([RX1, RH, TW], [RX1, RH, -TW], [RX1, TH, -TW], [RX1, TH, TW], "#14306f", TEX.door, [[du(TW), 0], [du(-TW), 0], [du(-TW), 228 * (RH - TH) / RH], [du(TW), 228 * (RH - TH) / RH]], { indoor: 1 });
    tquad([RX0, 0.01, -RZ], [RX1, 0.01, -RZ], [RX1, 0.01, RZ], [RX0, 0.01, RZ], "#0e2356", TEX.floor, [[0, 0], [1024, 0], [1024, 614], [0, 614]], { indoor: 1, sub: [6, 4] });
    quad([RX0, RH, -RZ], [RX1, RH, -RZ], [RX1, RH, RZ], [RX0, RH, RZ], "#d9d4c8", { indoor: 1 });
    for (let x = RX0 + 3; x < RX1 - 2; x += 6) for (const z of [-4.5, 4.5]) quad([x, RH - 0.02, z - 1.2], [x + 3, RH - 0.02, z - 1.2], [x + 3, RH - 0.02, z + 1.2], [x, RH - 0.02, z + 1.2], "#fffaf0", { glow: 1, indoor: 1 });
    for (const s of [-1, 1]) { // benches
      const zf = s * (RZ - 0.7);
      quad([RX0 + 1, 0.46, s * RZ], [RX1 - 1, 0.46, s * RZ], [RX1 - 1, 0.46, zf], [RX0 + 1, 0.46, zf], "#a8763f", { indoor: 1 });
      quad([RX0 + 1, 0.46, zf], [RX1 - 1, 0.46, zf], [RX1 - 1, 0, zf], [RX0 + 1, 0, zf], "#6b4426", { indoor: 1 });
    }
    // floodlight towers
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * 58, z = sz * 76;
      quad([x - 0.8, 0, z], [x + 0.8, 0, z], [x + 0.8, 52, z], [x - 0.8, 52, z], "#2a3858");
      quad([x, 0, z - 0.8], [x, 0, z + 0.8], [x, 52, z + 0.8], [x, 52, z - 0.8], "#1f2b47");
      quad([x - 5, 50, z], [x + 5, 50, z], [x + 5, 56, z], [x - 5, 56, z], "#fff6d6", { glow: 1 });
      LIGHTS.push([x, 53, z]);
    }
    return { ground, turf, world, crowd, LIGHTS, TW, TH, RX0, RX1 };
  })();

  // grain, haze and lens vignette: the "live TV" finish
  const GRAIN = (() => { const out = []; for (let k = 0; k < 4; k++) { const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"), im = x.createImageData(160, 160); for (let i = 0; i < im.data.length; i += 4) { const v = Math.random() * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 22; } x.putImageData(im, 0, 0); out.push(c); } return out; })();
  function finish(ctx, W, H, t, strength, warm) {
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 3; i++) {
      const cx = W * (0.5 + 0.35 * Math.sin(t * 0.07 + i * 2.1)), cy = H * (0.45 + 0.2 * Math.cos(t * 0.05 + i)), r = Math.max(W, H) * 0.55;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, warm ? "rgba(255,220,170,0.05)" : "rgba(140,170,230,0.05)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
    if (!RM) { const pat = ctx.createPattern(GRAIN[Math.floor(t * 24) % 4], "repeat"); ctx.save(); ctx.globalAlpha = strength; ctx.globalCompositeOperation = "overlay"; ctx.translate((t * 977) % 160, (t * 613) % 160); ctx.fillStyle = pat; ctx.fillRect(-160, -160, W + 320, H + 320); ctx.restore(); }
    const v = ctx.createRadialGradient(W / 2, H * 0.5, Math.max(W, H) * 0.32, W / 2, H * 0.5, Math.max(W, H) * 0.85);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(2,5,15,0.5)"); ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }
  // Is the camera inside the dressing room or tunnel? Then everything outdoors is only drawn
  // through the tunnel mouth (a screen rectangle), which keeps phones fast.
  function indoorView(cam) {
    const p = cam.pos; if (!(p[0] < -38.5 && p[1] < 3.6 && Math.abs(p[2]) < 9.5 && p[0] > -126)) return null;
    const pts = [[-38, 0, -STAD.TW], [-38, 0, STAD.TW], [-38, STAD.TH, STAD.TW], [-38, STAD.TH, -STAD.TW]].map(v => toCam(cam, v));
    if (pts.some(q => q[2] < NEAR)) return { box: [0, 0, 0, 0], poly: null };
    const s = pts.map(q => proj(cam, q));
    return { box: [Math.min(...s.map(q => q[0])), Math.min(...s.map(q => q[1])), Math.max(...s.map(q => q[0])), Math.max(...s.map(q => q[1]))], poly: s };
  }
  // draws the whole stadium; the crowd does a Mexican wave and flashes cameras
  function drawStadium(ctx, cam, W, H, t, opt) {
    opt = opt || {};
    const fog = opt.fog || { c: "#0a1838", near: 120, far: 520, max: 0.75 };
    const inside = indoorView(cam), cull = inside ? inside.box : null;
    const outdoor = fn => { if (!inside) return fn(); if (!inside.poly) return; ctx.save(); ctx.beginPath(); inside.poly.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); ctx.clip(); fn(); ctx.restore(); };
    outdoor(() => {
      drawPolys(ctx, cam, STAD.ground, fog);
      drawPolys(ctx, cam, STAD.turf, fog);
      STAD.LIGHTS.forEach(L => glow(ctx, cam, [L[0] * 0.45, 0, L[2] * 0.45], 24, "rgba(255,250,225,.9)", 0.04, 0.5));
      if (opt.tint) { const pts = [[-PW - 4, 0, -PL - 3], [PW + 4, 0, -PL - 3], [PW + 4, 0, PL + 3], [-PW - 4, 0, PL + 3]]; drawPolys(ctx, cam, [{ p: pts, c: "#0b2a22", a: opt.tint }]); }
      pitchLines(ctx, cam, opt.lineColor || "rgba(255,255,255,.82)", small() ? 1.3 : 1.8);
    });
    drawPolys(ctx, cam, STAD.world, fog, cull);
    outdoor(() => {
      const flashRate = opt.flash || 0.004;
      for (let i = 0; i < STAD.crowd.length; i++) {
        const c = STAD.crowd[i], ang = Math.atan2(c.p[2], c.p[0]);
        const wave = Math.max(0, Math.sin(ang - t * 1.6)) ** 6 * 1.6 + Math.sin(t * 4 + c.ph) * 0.12;
        const q = toCam(cam, [c.p[0], c.p[1] + wave, c.p[2]]); if (q[2] < NEAR) continue;
        const s = proj(cam, q), r = clamp(0.5 * cam.focal / q[2], 0.7, 6);
        const fl = Math.random() < flashRate;
        ctx.fillStyle = fl ? "#ffffff" : c.c;
        ctx.fillRect(s[0] - r / 2, s[1] - r / 2, r, r * 1.4);
        if (fl && i % 3 === 0) glow(ctx, cam, c.p, 1.2, "rgba(255,255,255,1)", 0.55);
      }
      if (opt.afterCrowd) opt.afterCrowd();
      STAD.LIGHTS.forEach((L, i) => {
        const a = toCam(cam, L), b1 = toCam(cam, [L[0] * 0.15, 0, L[2] * 0.3]);
        if (a[2] > NEAR && b1[2] > NEAR) {
          const sa = proj(cam, a), sb = proj(cam, b1), wdt = 34 * cam.focal / b1[2];
          const gr = ctx.createLinearGradient(sa[0], sa[1], sb[0], sb[1]); gr.addColorStop(0, "rgba(255,246,214,.26)"); gr.addColorStop(1, "rgba(255,246,214,0)");
          ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = gr;
          ctx.beginPath(); ctx.moveTo(sa[0], sa[1]); ctx.lineTo(sb[0] - wdt, sb[1]); ctx.lineTo(sb[0] + wdt, sb[1]); ctx.closePath(); ctx.fill(); ctx.restore();
        }
        glow(ctx, cam, L, 18, "rgba(255,248,220,1)", 0.85 + 0.12 * Math.sin(t * 9 + i * 1.7));
        glow(ctx, cam, L, 60, "rgba(160,190,255,.6)", 0.25);
      });
      if (!RM) for (let i = 0; i < 40; i++) { const x = Math.sin(i * 12.9 + t * 0.2) * 40, z = Math.cos(i * 7.3 + t * 0.15) * 55, y = 4 + ((i * 3.7 + t * 0.6) % 22); const q = toCam(cam, [x, y, z]); if (q[2] < NEAR) continue; const s = proj(cam, q); ctx.fillStyle = "rgba(255,250,230,.35)"; ctx.fillRect(s[0], s[1], 1.5, 1.5); }
    });
    if (inside && inside.poly) { // daylight pouring in through the tunnel mouth
      const c = inside.poly.reduce((a, q) => [a[0] + q[0] / 4, a[1] + q[1] / 4], [0, 0]), r = Math.max(30, Math.abs(inside.box[2] - inside.box[0]) * 1.4);
      const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r); g.addColorStop(0, "rgba(235,248,255,.55)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = g; ctx.fillRect(c[0] - r, c[1] - r, r * 2, r * 2); ctx.restore();
    }
    return !!inside;
  }
  function goal(ctx, cam, zLine, dir, bulge, hit) {
    const depth = 2.2, w = 3.66, h = 2.44, zb = zLine + dir * depth;
    const back = (x, y) => { let dz = 0; if (bulge) { const d = Math.hypot(x - hit[0], y - hit[1]); dz = bulge * Math.exp(-d * d / 2.4); } return [x, y * (1 - 0.15 * (y / h)), zb + dir * dz]; };
    ctx.beginPath();
    for (let x = -w; x <= w + 1e-6; x += w / 10) { let prev = null; for (let y = 0; y <= h + 1e-6; y += h / 8) { const p = back(x, y); if (prev) drawLine(ctx, cam, prev, p); prev = p; } drawLine(ctx, cam, [x, h, zLine], back(x, h)); }
    for (let y = 0; y <= h + 1e-6; y += h / 8) { let prev = null; for (let x = -w; x <= w + 1e-6; x += w / 10) { const p = back(x, y); if (prev) drawLine(ctx, cam, prev, p); prev = p; } for (const sx of [-w, w]) drawLine(ctx, cam, [sx, y, zLine], back(sx, y)); }
    ctx.strokeStyle = "rgba(255,255,255,.42)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); drawLine(ctx, cam, [-w, 0, zLine], [-w, h, zLine]); drawLine(ctx, cam, [-w, h, zLine], [w, h, zLine]); drawLine(ctx, cam, [w, h, zLine], [w, 0, zLine]);
    const q = toCam(cam, [0, h, zLine]); ctx.lineWidth = q[2] > NEAR ? clamp(0.12 * cam.focal / q[2], 1.5, 16) : 2;
    ctx.strokeStyle = "#ffffff"; ctx.lineCap = "round"; ctx.shadowColor = "rgba(255,255,255,.6)"; ctx.shadowBlur = 8; ctx.stroke(); ctx.shadowBlur = 0; ctx.lineCap = "butt";
  }

  /* ================= C. Pick your player ================= */
  (function pick() {
    const byName = Object.fromEntries(D.players.map(p => [p.name, p]));
    const PAL = [["#2f6fd6", "#163b86"], ["#f6b73c", "#b9791a"], ["#21a36a", "#0f6a42"], ["#c2405a", "#7a1d33"], ["#7b5cd6", "#3f2a8f"], ["#2bb3c7", "#136f80"], ["#e0773a", "#9b4318"]];
    const pal = n => { let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PAL[h % PAL.length]; };
    const stage = $("pkStage"), panel = $("pkPanel"), teamsBox = $("pkTeams");
    if (!D.teams.length) $("tabTrio").hidden = true;
    let mode = "totm", team = 0, sel = -1, list = [];
    // kits: club kit for Team of the Month, a kit per Trio team
    const KITS = [["#1b3a8a", "#0d1d4a", "#f6b73c", 0], ["#b8202e", "#6d0f18", "#ffffff", 1], ["#f0f2f7", "#b9c1d3", "#0b1a3a", 2], ["#0f7a4a", "#064027", "#ffd23f", 1], ["#f6b73c", "#b97814", "#0b1a3a", 3], ["#5a2bd0", "#2c1170", "#ffffff", 2], ["#0f9fb8", "#06566a", "#ffffff", 0], ["#e0612b", "#8f3010", "#ffffff", 3], ["#1d1f26", "#08090c", "#f6b73c", 2], ["#c22f7a", "#6b0e3e", "#ffffff", 0]];
    const CLUB = ["#14306f", "#081536", "#f6b73c", 1];
    function shirt(id, name, num, kit, captain) {
      const [c1, c2, ink, pat] = kit;
      const body = "M30 10 L49 3 Q60 11 71 3 L90 10 L117 33 L102 56 L91 47 L91 138 Q60 143 29 138 L29 47 L18 56 L3 33 Z";
      const patt = pat === 1 ? '<g clip-path="url(#c' + id + ')" fill="' + ink + '" opacity=".16"><rect x="40" y="0" width="10" height="150"/><rect x="70" y="0" width="10" height="150"/></g>'
        : pat === 2 ? '<g clip-path="url(#c' + id + ')" fill="' + ink + '" opacity=".14"><path d="M0 40 L120 120 L120 140 L0 60Z"/></g>'
        : pat === 3 ? '<g clip-path="url(#c' + id + ')" fill="' + ink + '" opacity=".12"><rect x="0" y="60" width="120" height="10"/><rect x="0" y="90" width="120" height="10"/></g>' : "";
      const nm = first(name).toUpperCase().slice(0, 10);
      return '<svg class="pk-shirt" viewBox="0 -14 120 160" aria-hidden="true"><defs>'
        + '<linearGradient id="g' + id + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + c1 + '"/><stop offset="1" stop-color="' + c2 + '"/></linearGradient>'
        + '<linearGradient id="s' + id + '" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></linearGradient>'
        + '<clipPath id="c' + id + '"><path d="' + body + '"/></clipPath></defs>'
        + '<path class="pk-hook" d="M60 3 L60 -6 Q60 -12 66 -12 Q72 -12 72 -6" fill="none" stroke="#c9d2e3" stroke-width="2.2" stroke-linecap="round"/>'
        + '<path d="M34 9 L60 4 L86 9" fill="none" stroke="#8b95ad" stroke-width="2.5"/>'
        + '<path d="' + body + '" fill="url(#g' + id + ')"/>' + patt
        + '<path d="M49 3 Q60 13 71 3" fill="none" stroke="' + ink + '" stroke-width="3"/>'
        + '<path d="M3 33 L18 56 M117 33 L102 56" stroke="' + ink + '" stroke-width="3"/>'
        + '<path d="M40 60 Q44 100 38 134 M82 58 Q78 98 84 134" stroke="#000" stroke-opacity=".12" stroke-width="2" fill="none"/>'
        + '<text x="60" y="44" text-anchor="middle" font-family="Bricolage Grotesque,Arial Black,sans-serif" font-weight="800" font-size="' + (nm.length > 7 ? 10 : 12) + '" letter-spacing="1.5" fill="' + ink + '">' + esc(nm) + '</text>'
        + '<text x="60" y="108" text-anchor="middle" font-family="Bricolage Grotesque,Arial Black,sans-serif" font-weight="800" font-size="52" fill="' + ink + '" stroke="#000" stroke-opacity=".18" stroke-width="1">' + esc(num) + '</text>'
        + (captain ? '<rect x="92" y="62" width="14" height="10" rx="2" fill="#f6b73c" transform="rotate(-20 99 67)"/><text x="99" y="70" text-anchor="middle" font-size="8" font-weight="800" fill="#1a1200" transform="rotate(-20 99 67)">C</text>' : '')
        + '<path d="' + body + '" fill="url(#s' + id + ')"/></svg>';
    }
    function figure(name, i, num, extra, kit, captain) {
      return '<button class="pk-p" type="button" data-i="' + i + '" aria-pressed="false" style="--i:' + i + '" aria-label="' + esc(name) + (extra ? ", " + extra : "") + '">'
        + '<span class="pk-hang" style="--d:' + (i * 0.37 % 2).toFixed(2) + 's">' + shirt(mode + i, name, num, kit, captain) + '</span>'
        + '<span class="pk-nm">' + esc(name) + '</span>' + (extra ? '<span class="pk-meta">' + esc(extra) + '</span>' : '') + '</button>';
    }
    function playerPanel(name, ctx) {
      const p = byName[name];
      const head = '<button class="pk-close" type="button" aria-label="Back to the lineup">×</button><h3>' + esc(name) + (p && p.elig ? '<span class="el">Award eligible</span>' : '') + '</h3>';
      if (!p) return head + '<p class="sub">' + esc(ctx || "") + '</p><p>No ' + esc(D.month.split(' ')[0]) + ' matches on record.</p>';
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
        + '<p>Tap a player to see their ' + esc(D.month.split(' ')[0]) + ' numbers.</p>';
    }
    function draw() {
      sel = -1; stage.classList.remove("focus");
      if (mode === "totm") {
        list = D.players.slice(0, 11).map(p => ({ name: p.name, ctx: "Team of the Month" }));
        stage.style.setProperty("--w", small() ? "96px" : "104px");
        stage.innerHTML = list.map((x, i) => { const p = byName[x.name]; return figure(x.name, i, p.rank, p.pts + " pts", CLUB, i === 0); }).join("");
        panel.classList.remove("on"); panel.innerHTML = "";
        teamsBox.hidden = true;
      } else {
        const t = D.teams[team];
        list = t.members.map((n, i) => ({ name: n, ctx: t.name + " · " + ["1st", "2nd", "3rd"][i] + " pick" }));
        stage.style.setProperty("--w", small() ? "110px" : "150px");
        const tk = KITS[D.teams.indexOf(t) % KITS.length];
        stage.innerHTML = list.map((x, i) => figure(x.name, i, i + 1, ["1st", "2nd", "3rd"][i] + " pick", tk, false)).join("");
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
      cards.forEach((x, j) => { x.classList.toggle("sel", j === i); x.setAttribute("aria-pressed", j === i ? "true" : "false"); x.style.transform = j === i ? "translateX(" + dx + "px) scale(" + (wide ? 1.6 : 1.45) + ")" : ""; });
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

  /* ================= A. Matchday journey ================= */
  (function journey() {
    const sec = $("journey"), cv = $("cvA"), L = D.latest;
    $("ajA").textContent = L.a; $("ajB").textContent = L.b; $("ajDate").textContent = L.date; $("ajMonth").textContent = D.month;
    const top5 = D.players.slice(0, 5);
    $("ajRows").innerHTML = top5.map((p, i) => '<li style="--i:' + i + '"><span>' + p.rank + '</span><b>' + esc(p.name) + '</b><em>' + p.pts + '</em></li>').join("");
    const KEYS = [
      { t: 0, pos: [0, 1.5, 33.6], tgt: [0, 1.15, 52.5] },
      { t: 0.18, pos: [0, 1.65, 34.8], tgt: [0, 1.2, 52.5] },
      { t: 0.42, pos: [-0.7, 2.1, 38.8], tgt: [1, 1.3, 53] },
      { t: 0.56, pos: [-2, 5, 28], tgt: [0, 2, 52] },
      { t: 0.74, pos: [0, 36, 6], tgt: [0, 0, 26] },
      { t: 1, pos: [0, 98, -16], tgt: [0, 0, 1] }
    ];
    const SPOT = [0, 0.11, PL - 11], CTRL = [-3.8, 4.4, PL - 5], NET = [1.7, 1.45, PL + 1.9];
    const SLOTS = [[0, 30], [-15, 21], [15, 21], [-8, 7], [8, 7]];
    const ballPath = s => { const u = 1 - s; return [u * u * SPOT[0] + 2 * u * s * CTRL[0] + s * s * NET[0], u * u * SPOT[1] + 2 * u * s * CTRL[1] + s * s * NET[1], u * u * SPOT[2] + 2 * u * s * CTRL[2] + s * s * NET[2]]; };
    const ballAt = p => {
      const s = smooth(0.18, 0.42, p);
      if (s <= 0) return SPOT.slice();
      if (s < 1) return ballPath(s);
      const d = smooth(0.42, 0.5, p); return [NET[0], lerp(NET[1], 0.11, d), lerp(NET[2], PL + 1.6, d)];
    };
    let hitAt = -1, boardOn = false, sparks = [];
    const intro = $("ajIntro"), hint = $("ajHint"), gEl = $("ajGoal"), board = $("ajBoard"), table = $("ajTable");
    function render(p, t) {
      const { ctx, W, H } = fitCanvas(cv);
      const k = smooth(0.62, 0.86, p);
      // goal moment (time based, so the net keeps swinging after you stop scrolling)
      if (p > 0.42 && hitAt < 0) {
        hitAt = t;
        if (!RM) { gEl.classList.remove("on"); void gEl.offsetWidth; gEl.classList.add("on"); }
        sparks = Array.from({ length: small() ? 50 : 90 }, () => ({ p: NET.slice(), v: [(Math.random() - 0.5) * 9, Math.random() * 9 + 3, -Math.random() * 7 - 1], c: Math.random() < 0.6 ? "#f6b73c" : "#ffffff" }));
      }
      if (p < 0.38) { hitAt = -1; sparks = []; }
      const since = hitAt < 0 ? 99 : t - hitAt;
      // sky
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#03060f"); g.addColorStop(1, "#13285a");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const C = camAt(KEYS, p);
      // handheld drift + goal shake
      const shake = since < 0.6 ? (0.6 - since) * 0.35 : 0, breathe = RM ? 0 : 0.05;
      const pos = [C.pos[0] + Math.sin(t * 0.9) * breathe + (Math.random() - 0.5) * shake, C.pos[1] + Math.sin(t * 1.3) * breathe * 0.6 + (Math.random() - 0.5) * shake, C.pos[2]];
      const cam = camera(pos, C.tgt, small() ? 60 : 50, W, H);
      const b = ballAt(p), behind = b[2] > PL;
      const bulge = since < 3 ? 1.3 * Math.exp(-since * 2.2) * Math.cos(since * 11) : 0;
      const drawBall = () => {
        const s0 = smooth(0.18, 0.42, p);
        // motion trail while in flight
        if (s0 > 0 && s0 < 1) for (let i = 1; i <= 8; i++) { const tp = ballPath(Math.max(0, s0 - i * 0.02)), q = toCam(cam, tp); if (q[2] < NEAR) continue; const s = proj(cam, q), r = Math.max(2, 0.11 * cam.focal / q[2]) * (1 - i / 10); ctx.beginPath(); ctx.arc(s[0], s[1], r, 0, 7); ctx.fillStyle = "rgba(255,255,255," + (0.22 * (1 - i / 9)) + ")"; ctx.fill(); }
        const sq = toCam(cam, [b[0], 0.01, b[2]]); if (sq[2] > NEAR) { const s = proj(cam, sq), r = 0.3 * cam.focal / sq[2] * (1 + b[1] * 0.3); ctx.beginPath(); ctx.ellipse(s[0], s[1], r, r * 0.32, 0, 0, 7); ctx.fillStyle = "rgba(0,0,0," + clamp(0.45 - b[1] * 0.08, 0.08, 0.45) + ")"; ctx.fill(); }
        const q = toCam(cam, b); if (q[2] < NEAR) return;
        const s = proj(cam, q), r = Math.max(2.5, 0.11 * cam.focal / q[2]);
        const idle = s0 <= 0 ? Math.sin(t * 2) * 0.03 : 0;
        const rg = ctx.createRadialGradient(s[0] - r * .4, s[1] - r * .45, r * .05, s[0], s[1], r);
        rg.addColorStop(0, "#ffffff"); rg.addColorStop(0.6, "#e7ecf5"); rg.addColorStop(1, "#8f9ab3");
        ctx.beginPath(); ctx.arc(s[0], s[1] + idle * r, r, 0, 7); ctx.fillStyle = rg; ctx.fill();
        ctx.save(); ctx.beginPath(); ctx.arc(s[0], s[1], r, 0, 7); ctx.clip();
        ctx.fillStyle = "#1a2440"; const rot = p * 40 + t * (s0 > 0 && s0 < 1 ? 6 : 0);
        for (let i = 0; i < 5; i++) { const a = rot + i * 1.256; const cx = s[0] + Math.cos(a) * r * .62, cy = s[1] + Math.sin(a) * r * .62; ctx.beginPath(); for (let k2 = 0; k2 < 5; k2++) { const aa = a + k2 * 1.256; ctx.lineTo(cx + Math.cos(aa) * r * .22, cy + Math.sin(aa) * r * .22); } ctx.fill(); }
        ctx.beginPath(); for (let k2 = 0; k2 < 5; k2++) { const aa = rot + k2 * 1.256; ctx.lineTo(s[0] + Math.cos(aa) * r * .26, s[1] + Math.sin(aa) * r * .26); } ctx.fill();
        ctx.restore();
      };
      drawStadium(ctx, cam, W, H, t, {
        fog: { c: "#0a1838", near: 70, far: 300, max: 0.6 }, tint: k * 0.78, lineColor: k > 0.5 ? "rgba(230,245,238,.9)" : null, flash: since < 4 ? 0.014 : 0.003,
        afterCrowd: () => {
          if (behind) drawBall();
          goal(ctx, cam, PL, 1, bulge, [NET[0], NET[1]]);
          goal(ctx, cam, -PL, -1, 0, [0, 0]);
          if (!behind) drawBall();
        }
      });
      // sparks from the net
      if (sparks.length && since < 2.5) {
        ctx.save(); ctx.globalCompositeOperation = "lighter";
        for (const s of sparks) {
          const tt = since, P = [s.p[0] + s.v[0] * tt, s.p[1] + s.v[1] * tt - 4.9 * tt * tt, s.p[2] + s.v[2] * tt];
          if (P[1] < 0) continue; const q = toCam(cam, P); if (q[2] < NEAR) continue; const sp = proj(cam, q), r = clamp(0.08 * cam.focal / q[2], 1, 4);
          ctx.globalAlpha = clamp(1 - tt / 2.5); ctx.fillStyle = s.c; ctx.fillRect(sp[0], sp[1], r, r * 2.2);
        }
        ctx.restore();
      }
      // tactics tokens: top five
      if (k > 0.35) {
        const a = smooth(0.35, 0.8, k);
        top5.forEach((pl, i) => {
          const q = toCam(cam, [SLOTS[i][0], 0, SLOTS[i][1]]); if (q[2] < NEAR) return;
          const s = proj(cam, q), r = 2.8 * cam.focal / q[2] * (0.6 + 0.4 * a) * (1 + 0.04 * Math.sin(t * 3 + i));
          ctx.globalAlpha = a;
          const gl = ctx.createRadialGradient(s[0], s[1], r, s[0], s[1], r * 2.2); gl.addColorStop(0, i === 0 ? "rgba(246,183,60,.45)" : "rgba(200,220,255,.25)"); gl.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = gl; ctx.fillRect(s[0] - r * 2.2, s[1] - r * 2.2, r * 4.4, r * 4.4);
          ctx.beginPath(); ctx.arc(s[0], s[1], r, 0, 7); ctx.fillStyle = i === 0 ? "#f6b73c" : "#e9eefb"; ctx.fill();
          ctx.lineWidth = Math.max(2, r * .12); ctx.strokeStyle = "#050b1c"; ctx.stroke();
          ctx.fillStyle = "#0a1530"; ctx.font = "800 " + Math.round(r * .8) + "px 'Bricolage Grotesque',sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(initials(pl.name), s[0], s[1] + 1);
          ctx.fillStyle = "#fff"; ctx.font = "700 " + Math.round(clamp(r * .55, 11, 18)) + "px Inter,sans-serif";
          ctx.fillText(first(pl.name), s[0], s[1] + r + clamp(r * .55, 11, 18));
          ctx.globalAlpha = 1;
        });
      }
      finish(ctx, W, H, t, 0.5);
      // DOM overlays
      intro.style.setProperty("--k", clamp(p / 0.15).toFixed(3));
      hint.style.opacity = p > 0.02 ? 0 : 1;
      const bOn = p > 0.5 && p < 0.74;
      if (bOn && !boardOn) { $("ajGa").textContent = L.ga; $("ajGb").textContent = L.gb; for (const id of ["ajGa", "ajGb"]) { const e = $(id); e.classList.remove("flip"); void e.offsetWidth; e.classList.add("flip"); } }
      boardOn = bOn; board.classList.toggle("on", bOn || (RM && p > 0.9));
      table.classList.toggle("on", p > 0.8);
    }
    const s = scene(sec, render);
    if (RM) s.set(1);
  })();

  /* ================= D. Matchday walkout: dressing room → tunnel → arena ================= */
  (function stadium() {
    const sec = $("stadium"), cv = $("cvD");
    const P = D.players, T = D.teams, mostGoals = P.slice().sort((a, b) => b.gf - a.gf)[0];
    $("fd1").innerHTML = '<small>01 · DRESSING ROOM</small><h3>' + esc(D.month) + ': the shirts on the pegs</h3><p>The top 14 of the month have their names over a locker. ' + esc(first(P[0].name)) + ' gets the number 1 peg.</p><ol>'
      + P.slice(0, 3).map(p => '<li>' + p.rank + '. ' + esc(p.name) + '<b>' + p.pts + ' pts</b></li>').join("") + '</ol>';
    $("fd2").innerHTML = '<small>02 · THE TUNNEL</small><h3>' + P.length + ' players walked out</h3><p>' + esc(P[0].name) + ' led the line, ' + (P[0].pts - P[1].pts) + ' points clear at the top.</p><ol>'
      + '<li>Most goals<b>' + esc(mostGoals.name) + ' · ' + mostGoals.gf + '</b></li><li>Matches played<b>' + P.reduce((a, p) => a + p.mp, 0) / 2 + '</b></li></ol>';
    $("fd3").innerHTML = T.length
      ? '<small>03 · THE ARENA</small><h3>' + esc(T[0].name) + ' top the BPC Trio</h3><p>After ' + T[0].p + ' round' + (T[0].p === 1 ? '' : 's') + ' of the round robin.</p><ol>'
        + T.slice(0, 3).map(t => '<li>' + t.pos + '. ' + esc(t.name) + '<b>' + t.pts + ' pts</b></li>').join("") + '</ol>'
      : '<small>03 · THE ARENA</small><h3>' + esc(P[0].name) + ' leads ' + esc(D.month) + '</h3><p>The top three under the lights.</p><ol>'
        + P.slice(0, 3).map(p => '<li>' + p.rank + '. ' + esc(p.name) + '<b>' + p.pts + ' pts</b></li>').join("") + '</ol>';
    const chapters = [...sec.querySelectorAll(".fd-ch")], num = $("fdNum");
    const stars = Array.from({ length: 160 }, () => [Math.random(), Math.random() * 0.6, Math.random() * 1.4 + 0.3, Math.random() * 6]);
    const KEYS = [
      { t: 0, pos: [-121, 1.65, 0], tgt: [-113, 1.5, -9] },
      { t: 0.1, pos: [-114, 1.65, 1], tgt: [-106, 1.5, -9] },
      { t: 0.2, pos: [-108, 1.65, -1], tgt: [-104, 1.4, 9] },
      { t: 0.29, pos: [-103, 1.7, 0], tgt: [-95, 1.6, 0] },
      { t: 0.38, pos: [-90, 1.75, 0], tgt: [-60, 1.8, 0] },
      { t: 0.48, pos: [-62, 1.75, 0], tgt: [-36, 1.9, 0] },
      { t: 0.55, pos: [-45, 1.75, 0], tgt: [0, 2.5, 0] },
      { t: 0.62, pos: [-29, 2.3, 0], tgt: [0, 4, 6] },
      { t: 0.75, pos: [-12, 12, -30], tgt: [0, 0, 8] },
      { t: 0.88, pos: [40, 50, -125], tgt: [0, 0, 0] },
      { t: 1, pos: [0, 150, -250], tgt: [0, 0, 0] }
    ];
    function chaptersAt(p) {
      let n = 1;
      chapters.forEach((ch, i) => { const on = RM ? true : p >= +ch.dataset.from && p < +ch.dataset.to; ch.classList.toggle("on", on); if (p >= +ch.dataset.from) n = i + 1; });
      num.textContent = "0" + n;
    }
    function render(p, t) {
      // the WebGL walkout (walk3d.js) takes over when the browser supports it
      if (window.BPC3D && window.BPC3D.ok) { window.BPC3D.render(p, t); chaptersAt(p); return; }
      const { ctx, W, H } = fitCanvas(cv);
      const C = camAt(KEYS, p);
      const indoors = p < 0.6;
      // walking: a gentle head bob indoors; outside, a slow drift so the shot is never frozen
      const bob = RM ? 0 : (indoors ? Math.sin(t * 3.2) * 0.025 : Math.sin(t * 0.5) * 0.25);
      let pos = [C.pos[0], C.pos[1] + bob, C.pos[2]];
      if (!indoors && !RM) { const ang = Math.sin(t * 0.12) * 0.03, cs = Math.cos(ang), sn = Math.sin(ang), rel = sub(pos, C.tgt); pos = [C.tgt[0] + rel[0] * cs - rel[2] * sn, pos[1], C.tgt[2] + rel[0] * sn + rel[2] * cs]; }
      const cam = camera(pos, C.tgt, small() ? 70 : 60, W, H);
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#02040c"); g.addColorStop(0.6, "#0a1838"); g.addColorStop(1, "#1a3470");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      if (!indoors) {
        ctx.fillStyle = "#fff";
        for (const s of stars) { ctx.globalAlpha = 0.3 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.5 + s[3])); ctx.fillRect(s[0] * W, s[1] * H, s[2], s[2]); }
        ctx.globalAlpha = 1;
        glow(ctx, cam, [0, 15, 0], 140, "rgba(120,170,255,.6)", 0.55 * clamp(pos[1] / 25, 0.25, 1));
      }
      const inside = drawStadium(ctx, cam, W, H, t, { flash: 0.006 });
      if (inside) { // warm room light falling off towards the edges
        const v = ctx.createRadialGradient(W / 2, H * 0.3, 0, W / 2, H * 0.5, Math.max(W, H) * 0.8);
        v.addColorStop(0, "rgba(255,236,200,0.08)"); v.addColorStop(1, "rgba(0,0,0,0.35)"); ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
      }
      finish(ctx, W, H, t, 0.55, inside);
      chaptersAt(p);
    }
    const s = scene(sec, render, 0.07);
    window.BPC_D = s;
    if (RM) s.set(0.86);
  })();
})();
