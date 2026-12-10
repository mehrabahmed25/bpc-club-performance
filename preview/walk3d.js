// BPC matchday walkout in real 3D (Three.js, vendored, no network at runtime).
// Dressing room → players' tunnel → floodlit stadium, all branded Brahmanbaria Pes Club.
// Everything is generated in code: no images or video beyond the club crest icon.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const sec = document.getElementById("stadium"), cv = document.getElementById("cvD3");
const DATA = window.BPC_PREVIEW, TEX2D = window.BPC_TEX || {};
const SMALL = matchMedia("(max-width: 700px)").matches || (navigator.hardwareConcurrency || 8) <= 4;
const NAVY = "#14306f", GOLD = "#f6b73c", DISP = "'Bricolage Grotesque','Arial Black',Arial,sans-serif";
const first = n => String(n).trim().split(/\s+/)[0];

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: !SMALL, powerPreference: "high-performance" });
} catch (e) { renderer = null; }
if (renderer && renderer.getContext()) build();

function build() {
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, SMALL ? 1.25 : 1.6));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const MAXANI = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0a1636, 0.0026);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;

  const camera = new THREE.PerspectiveCamera(60, 1, 0.08, 2000);

  /* ---------- texture helpers ---------- */
  const texes = [];
  function canvasTex(c, opts) {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = MAXANI;
    Object.assign(t, opts || {}); texes.push(t); return t;
  }
  function mk(w, h, draw) { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); return c; }
  const crest = new Image(); let crestOk = false;
  function drawCrest(x, cx, cy, r) {
    x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fillStyle = "#050b1c"; x.fill(); x.lineWidth = r * 0.1; x.strokeStyle = GOLD; x.stroke(); x.clip();
    if (crestOk) x.drawImage(crest, cx - r * 0.92, cy - r * 0.92, r * 1.84, r * 1.84);
    else { x.fillStyle = GOLD; x.font = "800 " + Math.round(r * 0.7) + "px " + DISP; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("BPC", cx, cy); }
    x.restore();
  }
  function fit(x, txt, maxW, size, weight) { let s = size; do { x.font = (weight || 800) + " " + s + "px " + DISP; s -= 2; } while (x.measureText(txt).width > maxW && s > 8); }
  const live = []; // textures redrawn once the crest/fonts arrive: [canvas, drawFn, texture]
  function liveTex(w, h, draw, opts) { const c = mk(w, h, draw), t = canvasTex(c, opts); live.push([c, draw, t]); return t; }
  function redrawLive() { for (const [c, draw, t] of live) { const x = c.getContext("2d"); x.clearRect(0, 0, c.width, c.height); draw(x, c.width, c.height); t.needsUpdate = true; } for (const t of shared) t.needsUpdate = true; }
  const shared = [];
  function from2D(key, opts) { const c = TEX2D[key]; if (!c) return null; const t = canvasTex(c, opts); shared.push(t); return t; }
  crest.onload = () => { crestOk = true; redrawLive(); };
  crest.src = new URL("../icons/icon-512.png", import.meta.url).href;
  addEventListener("bpc-tex", () => { for (const t of shared) t.needsUpdate = true; });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawLive);

  /* ---------- geometry helpers ---------- */
  // quad from corners as the viewer sees them: top-left, top-right, bottom-right, bottom-left
  function quad(a, b, c, d, uv) {
    uv = uv || [0, 1, 1, 0]; // u0, u1, v0(bottom), v1(top)
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([...a, ...b, ...c, ...d], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([uv[0], uv[3], uv[1], uv[3], uv[1], uv[2], uv[0], uv[2]], 2));
    g.setIndex([0, 3, 1, 1, 3, 2]); g.computeVertexNormals(); return g;
  }
  const add = (geo, mat, opts) => { const m = new THREE.Mesh(geo, mat); Object.assign(m, opts || {}); scene.add(m); return m; };
  const box = (w, h, d, mat, x, y, z, opts) => { const m = add(new THREE.BoxGeometry(w, h, d), mat, opts); m.position.set(x, y, z); return m; };
  const std = (color, rough, metal, extra) => new THREE.MeshStandardMaterial(Object.assign({ color, roughness: rough == null ? 0.8 : rough, metalness: metal || 0 }, extra || {}));
  const glowMat = (color, k) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: k || 2 });

  /* =========================================================
     STADIUM (pitch 105 x 68, long axis along z)
     ========================================================= */
  const PL = 52.5, PW = 34;
  // grass with mowing stripes, wear and markings, drawn once
  const grassTex = canvasTex(mk(1024, 1536, (x, W, H) => {
    const s = W / 80; // px per metre (canvas covers x -40..40, z -60..60)
    for (let i = 0; i < 20; i++) { x.fillStyle = i % 2 ? "#2f8f4e" : "#2a8247"; x.fillRect(0, i * H / 20, W, H / 20 + 1); }
    const im = x.getImageData(0, 0, W, H), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * 18; d[i] += n * 0.5; d[i + 1] += n; d[i + 2] += n * 0.4; }
    x.putImageData(im, 0, 0);
    const wear = (cx, cz, r) => { const g = x.createRadialGradient(cx, cz, 0, cx, cz, r); g.addColorStop(0, "rgba(120,110,60,.28)"); g.addColorStop(1, "rgba(120,110,60,0)"); x.fillStyle = g; x.fillRect(cx - r, cz - r, r * 2, r * 2); };
    const X = m => (m + 40) * s, Z = m => (m + 60) * s;
    wear(X(0), Z(PL - 3), 6 * s); wear(X(0), Z(-PL + 3), 6 * s); wear(X(0), Z(0), 8 * s);
    x.strokeStyle = "rgba(255,255,255,.92)"; x.lineWidth = 0.14 * s * 1.6; x.lineJoin = "round";
    const R = (x0, z0, x1, z1) => x.strokeRect(X(x0), Z(z0), (x1 - x0) * s, (z1 - z0) * s);
    R(-PW, -PL, PW, PL); x.beginPath(); x.moveTo(X(-PW), Z(0)); x.lineTo(X(PW), Z(0)); x.stroke();
    x.beginPath(); x.arc(X(0), Z(0), 9.15 * s, 0, 7); x.stroke();
    for (const k of [1, -1]) {
      R(-20.16, k > 0 ? PL - 16.5 : -PL, 20.16, k > 0 ? PL : -PL + 16.5); R(-9.16, k > 0 ? PL - 5.5 : -PL, 9.16, k > 0 ? PL : -PL + 5.5);
      x.beginPath(); const cz = Z(k * (PL - 11)); x.arc(X(0), cz, 9.15 * s, k > 0 ? Math.PI + 0.93 : 0.93, k > 0 ? 2 * Math.PI - 0.93 : Math.PI - 0.93); x.stroke();
      x.beginPath(); x.arc(X(0), cz, 0.25 * s, 0, 7); x.fillStyle = "#fff"; x.fill();
    }
    x.beginPath(); x.arc(X(0), Z(0), 0.3 * s, 0, 7); x.fill();
    for (const a of [-1, 1]) for (const b of [-1, 1]) { x.beginPath(); x.arc(X(a * PW), Z(b * PL), 1 * s, 0, 7); x.stroke(); }
  }));
  const pitch = add(new THREE.PlaneGeometry(80, 120), std(0xffffff, 0.92, 0, { map: grassTex }), { receiveShadow: true });
  pitch.rotation.x = -Math.PI / 2;
  const surround = add(new THREE.PlaneGeometry(3000, 3000), std(0x070d1a, 1), { receiveShadow: true });
  surround.rotation.x = -Math.PI / 2; surround.position.y = -0.03;
  const apron = add(new THREE.PlaneGeometry(94, 132), std(0x1d5a37, 0.95), { receiveShadow: true });
  apron.rotation.x = -Math.PI / 2; apron.position.y = -0.015;

  // goals: posts, crossbar and a net made of thin lines
  const postMat = std(0xffffff, 0.35, 0.1);
  for (const k of [1, -1]) {
    const z = k * PL, g = new THREE.Group(); scene.add(g);
    for (const x of [-3.66, 3.66]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.44, 12), postMat); p.position.set(x, 1.22, z); p.castShadow = true; g.add(p); }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 7.44, 12), postMat); bar.rotation.z = Math.PI / 2; bar.position.set(0, 2.44, z); bar.castShadow = true; g.add(bar);
    const pts = [], D = 2, zb = z + k * D;
    for (let i = 0; i <= 24; i++) { const x = -3.66 + i * 7.32 / 24; pts.push(x, 2.44, z, x, 2.2, zb, x, 2.2, zb, x, 0, zb); }
    for (let j = 0; j <= 10; j++) { const y = j * 2.2 / 10; pts.push(-3.66, y, zb, 3.66, y, zb); }
    for (let j = 0; j <= 8; j++) { const zz = z + k * j * D / 8, y = 2.44 - j * 0.03; pts.push(-3.66, y, zz, 3.66, y, zz); for (const x of [-3.66, 3.66]) pts.push(x, y, zz, x, 0, zz); }
    const ng = new THREE.BufferGeometry(); ng.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(ng, new THREE.LineBasicMaterial({ color: 0xdfe6f5, transparent: true, opacity: 0.55 })));
  }
  // corner flags
  const flags = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    box(0.04, 1.6, 0.04, std(0xffffff, 0.5), a * PW, 0.8, b * PL);
    const f = add(new THREE.PlaneGeometry(0.5, 0.35, 6, 1), std(GOLD, 0.7, 0, { side: THREE.DoubleSide, emissive: 0x3a2500 }));
    f.geometry.translate(0.25, 0, 0); f.position.set(a * PW, 1.42, b * PL); f.userData.base = f.geometry.attributes.position.array.slice(); f.frustumCulled = false; flags.push(f);
  }

  /* ---------- stands: three tiers, seats spell the club's name ---------- */
  const seatE = from2D("seatE"), seatW = from2D("seatW"), seatN = from2D("seatN"), seatS = from2D("seatS");
  const navySeat = std(0x1d3a80, 0.7);
  const seatMat = t => t ? std(0xffffff, 0.62, 0, { map: t, side: THREE.DoubleSide }) : navySeat;
  const concrete = std(0x1a2440, 0.9), dark = std(0x0c1630, 0.95), roofMat = std(0x8fa3c8, 0.4, 0.1, { side: THREE.DoubleSide, transparent: true, opacity: 0.32, depthWrite: false });
  const fasciaGlow = glowMat(0xf6b73c, 1.4), roofEdge = glowMat(0xdbe8ff, 3);
  const crowdSpots = []; // [x,y,z, nx, nz] sample points on the seating bowl
  const seatCanvasFor = { E: TEX2D.seatE, W: TEX2D.seatW, N: TEX2D.seatN, S: TEX2D.seatS };
  // side: E/W along z (x = ±40..67), N/S along x (z = ∓58..85)
  function stand(side) {
    const long = side === "E" || side === "W", sgn = side === "E" || side === "S" ? 1 : -1, len = long ? 120 : 80, half = len / 2;
    const mat = seatMat({ E: seatE, W: seatW, N: seatN, S: seatS }[side]);
    // world point from along-coordinate a (left→right as seen from the pitch), depth d (metres from front), height y
    const P = (a, d, y) => {
      if (side === "E") return [40 + d, y, a];
      if (side === "W") return [-40 - d, y, -a];
      if (side === "N") return [a, y, -58 - d];
      return [-a, y, 58 + d];
    };
    const U = a => (a + half) / len;
    const cnv = seatCanvasFor[side], cx = cnv && cnv.getContext("2d"), img = cx ? cx.getImageData(0, 0, cnv.width, cnv.height) : null;
    for (let t = 0; t < 3; t++) {
      const d0 = t * 9, d1 = d0 + 9, y0 = 2 + t * 7.5, y1 = y0 + 7.5, v0 = t / 3, v1 = (t + 1) / 3;
      const spans = side === "W" && t === 0 ? [[-half, -6], [6, half]] : [[-half, half]];
      for (const [a0, a1] of spans) {
        add(quad(P(a0, d1, y1), P(a1, d1, y1), P(a1, d0, y0), P(a0, d0, y0), [U(a0), U(a1), v0, v1]), mat, { receiveShadow: true });
        add(quad(P(a0, d0, y0), P(a1, d0, y0), P(a1, d0, y0 - 1.1), P(a0, d0, y0 - 1.1)), t ? dark : concrete);
        add(quad(P(a0, d0, y0 + 0.02), P(a1, d0, y0 + 0.02), P(a1, d0, y0 - 0.12), P(a0, d0, y0 - 0.12)), fasciaGlow);
      }
      // crowd sits on the seats, leaving the lettered (gold) seats empty so the name reads
      const n = Math.round((SMALL ? 1100 : 2400) * (len / 120));
      for (let k = 0; k < n; k++) {
        const a = -half + Math.random() * len, f = Math.random();
        if (side === "W" && t === 0 && Math.abs(a) < 7) continue;
        if (img) { const px = Math.floor(U(a) * (cnv.width - 1)), py = Math.floor((1 - (v0 + f * (v1 - v0))) * (cnv.height - 1)), i = (py * cnv.width + px) * 4; if (img.data[i] > 180 && img.data[i + 1] > 140 && img.data[i + 2] < 120) continue; }
        const p = P(a, d0 + f * 9, y0 + f * 7.5); crowdSpots.push(p);
      }
    }
    // back wall, roof, roof light strip, columns
    add(quad(P(-half, 27, 31), P(half, 27, 31), P(half, 27, 0), P(-half, 27, 0)), dark);
    add(quad(P(-half, 27, 31), P(half, 27, 31), P(half, 3, 31), P(-half, 3, 31)), roofMat);
    add(quad(P(-half, 3, 31.05), P(half, 3, 31.05), P(half, 3, 30.75), P(-half, 3, 30.75)), roofEdge);
    for (let a = -half + 10; a < half; a += 20) { const p = P(a, 5, 0); const c = box(0.5, 31, 0.5, std(0x2a3858, 0.6, 0.4), p[0], 15.5, p[2]); c.castShadow = false; }
    if (!long) add(quad(P(-half, 27, 31), P(-half, 0, 31), P(-half, 0, 0), P(-half, 27, 0)), dark);
  }
  ["E", "W", "N", "S"].forEach(stand);
  // corner infill so the bowl reads closed from the air
  for (const a of [-1, 1]) for (const b of [-1, 1]) box(27, 26, 27, dark, a * 53.5, 13, b * 71.5);

  // outer facade: club name in lights on the north stand's outside wall
  const facade = from2D("facade");
  if (facade) { const f = add(new THREE.PlaneGeometry(80, 8), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: facade, emissiveIntensity: 1.6, map: facade })); f.position.set(0, 18, -85.3); f.lookAt(0, 18, -300); }
  // big screen over the south end, facing the pitch
  const screenT = from2D("screen");
  const scr = add(new THREE.PlaneGeometry(26, 9.75), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: screenT, emissiveIntensity: 1.25 }));
  scr.position.set(0, 36, 84); scr.rotation.y = Math.PI;
  box(27.2, 11, 0.8, std(0x0b1226, 0.6, 0.5), 0, 36, 84.6);

  // LED advertising boards: the club name scrolling round the pitch
  const ledT = from2D("led", { wrapS: THREE.RepeatWrapping });
  const leds = [];
  function ledRun(x0, z0, x1, z1) {
    const L = Math.hypot(x1 - x0, z1 - z0), t = ledT ? ledT.clone() : null;
    if (t) { t.wrapS = THREE.RepeatWrapping; t.repeat.set(L / 72, 1); t.needsUpdate = true; leds.push(t); shared.push(t); }
    const m = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 1.1 });
    const g = new THREE.PlaneGeometry(L, 0.9); const mesh = add(g, m);
    mesh.position.set((x0 + x1) / 2, 0.45, (z0 + z1) / 2); mesh.lookAt(0, 0.45, 0);
    const back = box(L, 0.95, 0.25, std(0x0a1020, 0.6), 0, 0, 0); back.position.copy(mesh.position); back.quaternion.copy(mesh.quaternion); back.translateZ(-0.14);
  }
  ledRun(37, -55, 37, 55); ledRun(-37, 55, -37, 9); ledRun(-37, -9, -37, -55); ledRun(-36, -56, 36, -56); ledRun(36, 56, -36, 56);

  // dugouts beside the tunnel: glass canopy and red seats
  for (const k of [-1, 1]) {
    const z = k * 13;
    box(2.6, 0.12, 8, std(0x0f1c36, 0.5, 0.3), -38.2, 2.3, z);
    const glass = box(0.05, 2.2, 8, new THREE.MeshPhysicalMaterial({ color: 0x9fc3ff, roughness: 0.05, transmission: 0, transparent: true, opacity: 0.25, metalness: 0.1 }), -36.95, 1.2, z);
    for (let i = 0; i < 8; i++) { const s = box(0.5, 0.5, 0.5, std(0xc0353f, 0.5), -38.8, 0.45, z - 3.5 + i); s.castShadow = true; }
    box(0.1, 2.3, 8, std(0x0f1c36, 0.6), -39.5, 1.15, z);
  }

  /* ---------- floodlights: towers, glowing heads, light beams ---------- */
  const LIGHTS = [[58, 76], [-58, 76], [58, -76], [-58, -76]];
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uT: { value: 0 } },
    vertexShader: "varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vec4 w=modelViewMatrix*vec4(position,1.0); vN=normalize(normalMatrix*normal); vV=normalize(-w.xyz); gl_Position=projectionMatrix*w; }",
    fragmentShader: "varying vec2 vUv; varying vec3 vN; varying vec3 vV; uniform float uT; void main(){ float edge=pow(abs(dot(vN,vV)),1.6); float along=pow(vUv.y,1.4); float a=0.035*edge*along*(0.92+0.08*sin(uT*7.0)); gl_FragColor=vec4(1.0,0.97,0.88,a); }"
  });
  const headGlow = glowMat(0xfff4d6, 6);
  LIGHTS.forEach(([x, z], i) => {
    const mast = box(1.2, 54, 1.2, std(0x2a3858, 0.5, 0.6), x, 27, z); mast.castShadow = false;
    const head = new THREE.Group(); head.position.set(x, 55, z); head.lookAt(0, 0, 0); scene.add(head);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(11, 6, 0.6), std(0x1b2440, 0.5, 0.6)); head.add(frame);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.75, 16), headGlow); l.position.set(-4.5 + c * 1.8, -1.8 + r * 1.8, 0.32); head.add(l); }
    // beam: a cone from the head towards the pitch
    const target = new THREE.Vector3(x * 0.12, 0, z * 0.25), from = new THREE.Vector3(x, 55, z), L = from.distanceTo(target);
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 26, L, 32, 1, true), beamMat);
    cone.position.copy(from).lerp(target, 0.5); cone.lookAt(target); cone.rotateX(Math.PI / 2); scene.add(cone);
    const sp = new THREE.SpotLight(0xfff3dc, 2.1, 0, Math.PI / 7, 0.35, 0);
    sp.position.copy(from); sp.target.position.copy(target); scene.add(sp, sp.target);
    if (i === 0 || (!SMALL && i === 3)) { sp.castShadow = true; sp.shadow.mapSize.set(SMALL ? 1024 : 2048, SMALL ? 1024 : 2048); sp.shadow.camera.near = 20; sp.shadow.camera.far = 220; sp.shadow.bias = -0.0004; }
  });
  scene.add(new THREE.HemisphereLight(0x5b7bd6, 0x16301f, 0.55));

  /* ---------- the crowd: instanced fans doing a Mexican wave ---------- */
  const fanGeo = new THREE.BoxGeometry(0.46, 0.8, 0.3); fanGeo.translate(0, 0.4, 0);
  const headGeo = new THREE.SphereGeometry(0.14, 8, 6); headGeo.translate(0, 0.95, 0);
  const fans = new THREE.InstancedMesh(fanGeo, std(0xffffff, 0.8), crowdSpots.length);
  const heads = new THREE.InstancedMesh(headGeo, std(0xffffff, 0.7), crowdSpots.length);
  const kit = [0xf6b73c, 0x14306f, 0xe9eefb, 0x1d4fb0, 0xf6b73c, 0x14306f, 0xc2405a, 0xe9eefb], skin = [0x8d5a3b, 0x6b4229, 0xa8714d, 0x5a3622];
  const col = new THREE.Color(), dummy = new THREE.Object3D(), phase = new Float32Array(crowdSpots.length), angle = new Float32Array(crowdSpots.length);
  crowdSpots.forEach((p, i) => {
    phase[i] = Math.random() * 6.28; angle[i] = Math.atan2(p[2], p[0]);
    fans.setColorAt(i, col.set(kit[(Math.random() * kit.length) | 0])); heads.setColorAt(i, col.set(skin[(Math.random() * skin.length) | 0]));
  });
  scene.add(fans, heads);
  setTimeout(() => crowd(0), 0);
  function crowd(t) {
    for (let i = 0; i < crowdSpots.length; i++) {
      const p = crowdSpots[i], w = Math.max(0, Math.sin(angle[i] - t * 1.3)) ** 8;
      dummy.position.set(p[0], p[1] + w * 0.55 + Math.max(0, Math.sin(t * 5 + phase[i])) * 0.05, p[2]);
      dummy.rotation.set(0, Math.atan2(-p[0], -p[2]), 0); dummy.scale.set(1, 1 + w * 0.25, 1); dummy.updateMatrix();
      fans.setMatrixAt(i, dummy.matrix); heads.setMatrixAt(i, dummy.matrix);
    }
    fans.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
  }
  // camera flashes in the stands
  const NF = 90, flashGeo = new THREE.BufferGeometry(), flashPos = new Float32Array(NF * 3), flashA = new Float32Array(NF);
  flashGeo.setAttribute("position", new THREE.BufferAttribute(flashPos, 3)); flashGeo.setAttribute("a", new THREE.BufferAttribute(flashA, 1));
  const flashMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: "attribute float a; varying float vA; void main(){ vA=a; vec4 m=modelViewMatrix*vec4(position,1.0); gl_PointSize=a*600.0/-m.z; gl_Position=projectionMatrix*m; }",
    fragmentShader: "varying float vA; void main(){ float d=length(gl_PointCoord-0.5); float g=smoothstep(0.5,0.0,d); gl_FragColor=vec4(1.0,1.0,1.0,g*vA); }" });
  scene.add(new THREE.Points(flashGeo, flashMat));
  function flashes() {
    for (let i = 0; i < NF; i++) {
      flashA[i] *= 0.72;
      if (Math.random() < 0.012 && crowdSpots.length) { const p = crowdSpots[(Math.random() * crowdSpots.length) | 0]; flashPos.set([p[0], p[1] + 1, p[2]], i * 3); flashA[i] = 1; }
    }
    flashGeo.attributes.position.needsUpdate = flashGeo.attributes.a.needsUpdate = true;
  }

  // night sky with stars
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: "varying vec3 vP; void main(){ vP=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
    fragmentShader: "varying vec3 vP; void main(){ float h=clamp(vP.y,0.0,1.0); vec3 c=mix(vec3(0.10,0.18,0.40),vec3(0.008,0.016,0.05),pow(h,0.5)); gl_FragColor=vec4(c,1.0); }" }));
  scene.add(sky);
  const starG = new THREE.BufferGeometry(), sp = [];
  for (let i = 0; i < 900; i++) { const th = Math.random() * 6.28, ph = Math.acos(Math.random() * 0.9); sp.push(Math.sin(ph) * Math.cos(th) * 850, Math.cos(ph) * 850, Math.sin(ph) * Math.sin(th) * 850); }
  starG.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
  scene.add(new THREE.Points(starG, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.8, fog: false })));

  /* =========================================================
     PLAYERS' TUNNEL  (x -95 → -38, z ±2.6, 3.2 m high)
     ========================================================= */
  const TX0 = -95, TX1 = -38, TW = 2.6, TH = 3.2, TL = TX1 - TX0;
  const tunL = from2D("tunL"), tunR = from2D("tunR");
  const wallMat = t => t ? std(0xffffff, 0.55, 0, { map: t }) : std(0x0e2356, 0.6);
  // walls seen by someone walking towards the pitch (+x): left wall is z = -TW
  add(quad([TX0, TH, -TW], [TX1, TH, -TW], [TX1, 0, -TW], [TX0, 0, -TW], [0, 1, 0, 1]), wallMat(tunL));
  add(quad([TX1, TH, TW], [TX0, TH, TW], [TX0, 0, TW], [TX1, 0, TW], [0, 1, 0, 1]), wallMat(tunR));
  const tFloor = add(new THREE.PlaneGeometry(TL, TW * 2), std(0x161d38, 0.22, 0.1), { receiveShadow: true });
  tFloor.rotation.x = -Math.PI / 2; tFloor.position.set((TX0 + TX1) / 2, 0.005, 0);
  const tLine = add(new THREE.PlaneGeometry(TL, 0.16), glowMat(0xf6b73c, 0.9)); tLine.rotation.x = -Math.PI / 2; tLine.position.set((TX0 + TX1) / 2, 0.01, 0);
  const tCeil = add(new THREE.PlaneGeometry(TL, TW * 2), std(0x0a1530, 0.7)); tCeil.rotation.x = Math.PI / 2; tCeil.position.set((TX0 + TX1) / 2, TH, 0);
  const panel = glowMat(0xeef4ff, 1.6);
  for (let x = TX0 + 3; x < TX1 - 1; x += 6) { const l = add(new THREE.PlaneGeometry(1.6, 1.1), panel); l.rotation.x = Math.PI / 2; l.position.set(x, TH - 0.01, 0); }
  for (let x = TX0 + 9; x < TX1; x += 18) { const pl = new THREE.PointLight(0xdfe9ff, 2.4, 16, 1.6); pl.position.set(x, TH - 0.3, 0); scene.add(pl); }
  // handrail-height light strips along both walls
  for (const z of [-TW + 0.02, TW - 0.02]) { const s = add(new THREE.PlaneGeometry(TL, 0.05), glowMat(0xf6b73c, 1.6)); s.position.set((TX0 + TX1) / 2, 1.1, z); s.rotation.y = z < 0 ? 0 : Math.PI; }
  // the outside shell of the tunnel under the stand (so it isn't hollow from the pitch)
  box(TL, 0.4, TW * 2 + 0.8, dark, (TX0 + TX1) / 2, TH + 0.2, 0);
  // "THIS IS BPC" over the exit, facing the players
  const exitT = from2D("exit");
  if (exitT) { const e = add(new THREE.PlaneGeometry(4.4, 0.83), new THREE.MeshStandardMaterial({ map: exitT, emissive: 0xffffff, emissiveMap: exitT, emissiveIntensity: 0.55 })); e.position.set(-41, 2.75, 0); e.rotation.y = -Math.PI / 2; }
  // tunnel mouth: telescopic canopy in club colours with BPC on top
  const canopyT = liveTex(512, 128, (x, W, H) => { x.fillStyle = NAVY; x.fillRect(0, 0, W, H); x.fillStyle = GOLD; x.fillRect(0, H - 10, W, 10); drawCrest(x, 70, H / 2 - 4, 46); x.fillStyle = "#fff"; x.textBaseline = "middle"; fit(x, "BRAHMANBARIA PES CLUB", W - 150, 40); x.fillText("BRAHMANBARIA PES CLUB", 130, H / 2 - 4); });
  const can = add(new THREE.PlaneGeometry(6, 1.5), std(0xffffff, 0.5, 0, { map: canopyT })); can.position.set(-37.9, 3.95, 0); can.rotation.y = Math.PI / 2;
  box(0.6, 1.6, 6.2, std(0x0b1b45, 0.5), -38.25, 3.95, 0);

  /* =========================================================
     DRESSING ROOM  (x -113 → -95, z ±7, 3.6 m high)
     ========================================================= */
  const RX0 = -113, RX1 = -95, RZ = 7, RH = 3.6, RL = RX1 - RX0;
  const carpetT = liveTex(1024, 800, (x, W, H) => {
    x.fillStyle = "#0f2459"; x.fillRect(0, 0, W, H);
    for (let i = 0; i < 6000; i++) { x.fillStyle = Math.random() < 0.5 ? "rgba(255,255,255,.025)" : "rgba(0,0,0,.05)"; x.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
    x.strokeStyle = GOLD; x.lineWidth = 8; x.beginPath(); x.arc(W / 2, H / 2, 250, 0, 7); x.stroke(); x.lineWidth = 3; x.beginPath(); x.arc(W / 2, H / 2, 272, 0, 7); x.stroke();
    drawCrest(x, W / 2, H / 2, 210);
  });
  const floor = add(new THREE.PlaneGeometry(RL, RZ * 2), std(0xffffff, 0.95, 0, { map: carpetT }), { receiveShadow: true });
  floor.rotation.x = -Math.PI / 2; floor.position.set((RX0 + RX1) / 2, 0.006, 0);
  const ceil = add(new THREE.PlaneGeometry(RL, RZ * 2), std(0xe8e4da, 0.9)); ceil.rotation.x = Math.PI / 2; ceil.position.set((RX0 + RX1) / 2, RH, 0);
  for (let x = RX0 + 2.5; x < RX1 - 1; x += 4.5) for (const z of [-3.5, 0, 3.5]) { const l = add(new THREE.CircleGeometry(0.32, 20), glowMat(0xfff3e0, 1.8)); l.rotation.x = Math.PI / 2; l.position.set(x, RH - 0.01, z); }
  // a cove of warm light around the ceiling edge
  for (const z of [-RZ + 0.01, RZ - 0.01]) { const c = add(new THREE.PlaneGeometry(RL, 0.08), glowMat(0xffd59a, 2.4)); c.position.set((RX0 + RX1) / 2, RH - 0.25, z); c.rotation.y = z < 0 ? 0 : Math.PI; }
  for (const [x, z] of [[-109, 0], [-103, -3], [-99, 3]]) { const pl = new THREE.PointLight(0xffe7c4, 3.2, 14, 1.6); pl.position.set(x, RH - 0.4, z); scene.add(pl); }
  // back wall: tactics board and crest
  const backT = liveTex(1400, 360, (x, W, H) => {
    x.fillStyle = "#ebe6da"; x.fillRect(0, 0, W, H);
    x.fillStyle = NAVY; x.fillRect(0, 0, W, 46); x.fillStyle = GOLD; x.textAlign = "center"; x.textBaseline = "middle"; x.font = "800 26px " + DISP; x.fillText("BRAHMANBARIA PES CLUB · HOME DRESSING ROOM", W / 2, 24);
    drawCrest(x, 190, 205, 120);
    x.fillStyle = "#fbfbf8"; x.fillRect(380, 80, 880, 250); x.strokeStyle = "#9aa3b5"; x.lineWidth = 6; x.strokeRect(380, 80, 880, 250);
    x.strokeStyle = "#1f7a49"; x.lineWidth = 3; x.strokeRect(420, 100, 800, 210); x.beginPath(); x.moveTo(820, 100); x.lineTo(820, 310); x.stroke(); x.beginPath(); x.arc(820, 205, 36, 0, 7); x.stroke();
    const F = [[1180, 205], [1100, 130], [1100, 280], [1030, 170], [1030, 240], [960, 205], [900, 135], [900, 275], [770, 165], [770, 245], [640, 205]];
    F.forEach((f, i) => { x.beginPath(); x.arc(f[0], f[1], 17, 0, 7); x.fillStyle = i === 0 ? "#c0353f" : NAVY; x.fill(); x.fillStyle = "#fff"; x.font = "800 15px " + DISP; x.fillText(String(i + 1), f[0], f[1] + 1); });
    x.strokeStyle = "#c0353f"; x.lineWidth = 3.5; x.beginPath(); x.moveTo(960, 205); x.quadraticCurveTo(1040, 110, 1160, 192); x.stroke();
    x.fillStyle = NAVY; x.textAlign = "left"; x.font = "800 24px " + DISP; x.fillText("4-3-3 · PRESS HIGH · WIN IT BACK", 440, 300);
  });
  add(quad([RX0, RH, RZ], [RX0, RH, -RZ], [RX0, 0, -RZ], [RX0, 0, RZ]), std(0xffffff, 0.8, 0, { map: backT }));
  // door wall with the doorway into the tunnel
  const doorT = liveTex(1400, 360, (x, W, H) => {
    x.fillStyle = NAVY; x.fillRect(0, 0, W, H); x.fillStyle = GOLD; x.fillRect(0, H - 60, W, 8);
    drawCrest(x, 260, 170, 100); drawCrest(x, W - 260, 170, 100);
    x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle"; x.font = "800 44px " + DISP; x.fillText("TO THE PITCH", W / 2, 42);
  });
  const dz = TW / RZ; // doorway as a fraction of the wall half-width
  add(quad([RX1, RH, -RZ], [RX1, RH, -TW], [RX1, 0, -TW], [RX1, 0, -RZ], [0, (1 - dz) / 2, 0, 1]), std(0xffffff, 0.7, 0, { map: doorT }));
  add(quad([RX1, RH, TW], [RX1, RH, RZ], [RX1, 0, RZ], [RX1, 0, TW], [(1 + dz) / 2, 1, 0, 1]), std(0xffffff, 0.7, 0, { map: doorT }));
  add(quad([RX1, RH, -TW], [RX1, RH, TW], [RX1, TH, TW], [RX1, TH, -TW], [(1 - dz) / 2, (1 + dz) / 2, 1 - (RH - TH) / RH, 1]), std(0xffffff, 0.7, 0, { map: doorT }));
  // lockers: walnut alcoves with nameplates, a lit shirt on a hanger, a padded bench
  const walnut = std(0x5c3a22, 0.38, 0), walnutDark = std(0x2b1a0f, 0.6), cushion = std(0x14306f, 0.85), brass = std(0xd8a748, 0.3, 0.9);
  const shirtPath = new Path2D("M30 10 L49 3 Q60 11 71 3 L90 10 L117 33 L102 56 L91 47 L91 138 Q60 143 29 138 L29 47 L18 56 L3 33 Z");
  const tm = DATA.players.slice(0, 14), shirts = [];
  function shirtTex(p, num) {
    return liveTex(240, 300, (x, W, H) => {
      x.save(); x.scale(W / 120, H / 148); x.fillStyle = NAVY; x.fill(shirtPath);
      x.save(); x.clip(shirtPath); for (let i = -10; i < 140; i += 14) { x.fillStyle = "rgba(255,255,255,.04)"; x.fillRect(i, 0, 6, 148); } x.restore();
      x.strokeStyle = GOLD; x.lineWidth = 2.5; x.stroke(shirtPath);
      x.fillStyle = GOLD; x.textAlign = "center"; x.textBaseline = "middle"; fit(x, first(p.name).toUpperCase(), 54, 12); x.fillText(first(p.name).toUpperCase(), 60, 46);
      x.font = "800 48px " + DISP; x.fillText(String(num), 60, 92); x.restore();
    }, { premultiplyAlpha: false });
  }
  function plateTex(p, num) {
    return liveTex(320, 64, (x, W, H) => { x.fillStyle = "#1a1200"; x.fillRect(0, 0, W, H); x.fillStyle = GOLD; x.textAlign = "center"; x.textBaseline = "middle"; fit(x, num + "  " + first(p.name).toUpperCase(), W - 30, 34); x.fillText(num + "  " + first(p.name).toUpperCase(), W / 2, H / 2 + 2); });
  }
  const per = 7, LW = 2.1, gap = (RL - 1.2 - per * LW) / (per - 1);
  tm.forEach((p, i) => {
    const side = i < per ? -1 : 1, k = i % per, x = RX0 + 0.6 + LW / 2 + k * (LW + gap), z = side * (RZ - 0.35), face = -side; // locker opens towards the room
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = side < 0 ? 0 : Math.PI; scene.add(g);
    const part = (geo, mat, px, py, pz) => { const m = new THREE.Mesh(geo, mat); m.position.set(px, py, pz); g.add(m); return m; };
    part(new THREE.BoxGeometry(LW, 2.7, 0.08), walnutDark, 0, 1.35, -0.3);            // back
    for (const s of [-1, 1]) part(new THREE.BoxGeometry(0.08, 2.7, 0.7), walnut, s * LW / 2, 1.35, 0); // dividers
    part(new THREE.BoxGeometry(LW, 0.08, 0.7), walnut, 0, 2.7, 0);                     // top
    part(new THREE.BoxGeometry(LW, 0.06, 0.6), walnut, 0, 2.25, -0.02);                // shelf
    part(new RoundedBoxGeometry(LW - 0.1, 0.45, 0.62, 2, 0.06), walnut, 0, 0.225, 0.02); // base drawer
    part(new THREE.BoxGeometry(LW - 0.2, 0.012, 0.012), brass, 0, 0.36, 0.34);
    part(new RoundedBoxGeometry(LW - 0.14, 0.14, 0.5, 2, 0.05), cushion, 0, 0.52, 0.05);
    part(new THREE.PlaneGeometry(1.0, 0.2), new THREE.MeshStandardMaterial({ map: plateTex(p, i + 1), emissive: 0xffffff, emissiveMap: plateTex(p, i + 1), emissiveIntensity: 0.35, metalness: 0.4, roughness: 0.4 }), 0, 2.48, 0.36);
    part(new THREE.PlaneGeometry(LW - 0.2, 0.035), glowMat(0xffe3b0, 2.2), 0, 2.2, 0.28);  // under-shelf light strip
    part(new THREE.CylinderGeometry(0.012, 0.012, LW - 0.2, 6), brass, 0, 2.08, -0.05).rotation.z = Math.PI / 2; // rail
    const sh = part(new THREE.PlaneGeometry(0.95, 1.18), new THREE.MeshStandardMaterial({ map: shirtTex(p, i + 1), alphaTest: 0.5, roughness: 0.75, side: THREE.DoubleSide }), 0, 1.45, -0.12);
    sh.userData.sway = Math.random() * 6.28; shirts.push(sh);
    part(new THREE.TorusGeometry(0.08, 0.008, 6, 16, Math.PI), brass, 0, 2.08, -0.12);
  });
  // benches running along the room
  for (const s of [-1, 1]) { const b = box(RL - 1.4, 0.08, 0.5, walnut, (RX0 + RX1) / 2, 0.48, s * (RZ - 1.25)); b.castShadow = true; box(RL - 1.4, 0.44, 0.06, walnutDark, (RX0 + RX1) / 2, 0.22, s * (RZ - 1.45)); }
  // side walls above and around the lockers
  for (const s of [-1, 1]) add(quad(s < 0 ? [RX0, RH, -RZ] : [RX1, RH, RZ], s < 0 ? [RX1, RH, -RZ] : [RX0, RH, RZ], s < 0 ? [RX1, 0, -RZ] : [RX0, 0, RZ], s < 0 ? [RX0, 0, -RZ] : [RX1, 0, RZ]), std(0x1b1410, 0.85));
  // match ball on the tactics table
  const tbl = box(2.4, 0.06, 1.2, std(0xf2f2f2, 0.3, 0.1), -108.5, 0.8, 0); for (const a of [-1, 1]) for (const b of [-1, 1]) box(0.05, 0.8, 0.05, brass, -108.5 + a * 1.1, 0.4, b * 0.5);
  const ballT = liveTex(256, 128, (x, W, H) => { x.fillStyle = "#f4f4f0"; x.fillRect(0, 0, W, H); for (let i = 0; i < 10; i++) { x.fillStyle = i % 2 ? GOLD : NAVY; x.beginPath(); const cx = (i * 53) % W, cy = 30 + (i * 37) % 70; for (let k = 0; k < 5; k++) { const a = k / 5 * 6.28; x.lineTo(cx + Math.cos(a) * 16, cy + Math.sin(a) * 16); } x.fill(); } });
  const ball = add(new THREE.SphereGeometry(0.11, 32, 16), std(0xffffff, 0.35, 0, { map: ballT })); ball.position.set(-108.5, 0.94, 0); ball.castShadow = true;

  /* =========================================================
     CAMERA PATH: room → lockers → door → tunnel → pitch → aerial
     ========================================================= */
  const K = [
    [0, [-111, 1.65, 0.6], [-104, 1.35, -7]],
    [0.1, [-106, 1.65, 0.8], [-100, 1.4, -7]],
    [0.2, [-102.5, 1.65, -0.6], [-106, 1.35, 7]],
    [0.29, [-99, 1.7, 0], [-90, 1.6, 0]],
    [0.38, [-88, 1.72, 0], [-60, 1.8, 0]],
    [0.48, [-62, 1.72, 0.2], [-36, 1.9, 0]],
    [0.55, [-45, 1.75, 0], [0, 2.6, 0]],
    [0.62, [-30, 2.3, 0], [0, 4, 6]],
    [0.75, [-12, 12, -30], [0, 0, 8]],
    [0.88, [40, 50, -125], [0, 0, 0]],
    [1, [0, 88, -150], [0, 2, 6]]
  ].map(([t, p, q]) => ({ t, p: new THREE.Vector3(...p), q: new THREE.Vector3(...q) }));
  const cr = (a, b, c, d, t) => { const t2 = t * t, t3 = t2 * t; return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3); };
  function camAt(p) {
    let i = 0; while (i < K.length - 2 && p > K[i + 1].t) i++;
    const k0 = K[Math.max(0, i - 1)], k1 = K[i], k2 = K[i + 1], k3 = K[Math.min(K.length - 1, i + 2)];
    let t = Math.min(1, Math.max(0, (p - k1.t) / (k2.t - k1.t))); t = t * t * (3 - 2 * t);
    const f = (key, ax) => cr(k0[key][ax], k1[key][ax], k2[key][ax], k3[key][ax], t);
    return [new THREE.Vector3(f("p", "x"), f("p", "y"), f("p", "z")), new THREE.Vector3(f("q", "x"), f("q", "y"), f("q", "z"))];
  }

  /* ---------- post-processing: bloom for lights, filmic output ---------- */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  // guard: one bad pixel (NaN/Inf) would otherwise be smeared over the whole frame by the bloom
  composer.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null } },
    vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
    fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c=texture2D(tDiffuse,vUv); if(!(c.r==c.r&&c.g==c.g&&c.b==c.b&&c.a==c.a)||isinf(c.r)||isinf(c.g)||isinf(c.b)) c=vec4(0.0,0.0,0.0,1.0); gl_FragColor=min(c,vec4(48.0)); }" }));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.4, 0.92);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let W = 0, H = 0;
  function size() {
    const w = cv.clientWidth, h = cv.clientHeight; if (w === W && h === H) return; W = w; H = h;
    renderer.setSize(w, h, false); composer.setSize(w, h);
    bloom.resolution.set(w * (SMALL ? 0.4 : 0.6), h * (SMALL ? 0.4 : 0.6));
    camera.aspect = w / h; camera.fov = w / h < 0.8 ? 72 : 58; camera.updateProjectionMatrix();
  }
  let lastT = 0;
  function render(p, t) {
    t = +t || 0; size();
    const [pos, tgt] = camAt(p), indoors = pos.x < -38;
    if (indoors) pos.y += Math.sin(t * 3.4) * 0.022; else { pos.y += Math.sin(t * 0.5) * 0.2; }
    camera.position.copy(pos); camera.lookAt(tgt);
    // exposure: the eye adjusts stepping out of the tunnel into the floodlights
    const out = Math.min(1, Math.max(0, (pos.x + 44) / 10));
    renderer.toneMappingExposure = 1.0 - 0.05 * out + (pos.x > -42 && pos.x < -30 ? 0.2 * Math.sin(Math.PI * (pos.x + 42) / 12) : 0);
    scene.fog.density = indoors ? 0.0 : 0.0017;
    bloom.strength = indoors ? 0.35 : 0.6;
    beamMat.uniforms.uT.value = t;
    for (const l of leds) l.offset.x = (t * 0.035) % 1;
    for (const f of flags) { const a = f.geometry.attributes.position, b = f.userData.base; for (let i = 0; i < a.count; i++) { const x = b[i * 3]; a.array[i * 3 + 2] = Math.sin(t * 6 + x * 9) * 0.06 * x * 2; } a.needsUpdate = true; f.rotation.y = Math.sin(t * 0.7) * 0.4; }
    for (const s of shirts) s.rotation.y = Math.sin(t * 0.9 + s.userData.sway) * 0.06;
    if (!indoors || pos.x > -60) { if (t - lastT > (SMALL ? 0.06 : 0.033)) { crowd(t); flashes(); lastT = t; } }
    composer.render();
  }
  // compile every shader up front so the first look at the stadium doesn't stall
  camera.position.set(0, 60, -120); camera.lookAt(0, 0, 0); size();
  try { renderer.compile(scene, camera); } catch (e) {}
  cv.hidden = false; sec.classList.add("is-3d");
  window.BPC3D = { ok: true, render };
}
