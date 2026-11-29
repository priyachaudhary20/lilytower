// Lily Tower - construction time-lapse renderer.
// Deterministic: render(t) draws the frame at film time t (seconds, 0-24) into a canvas.
// All drawing is expressed in source-plate pixels (1672 x 941) of the single locked camera.

const A = new URL('../assets/', import.meta.url).href;
const SW = 1672, SH = 941;
const FILM = 24;

// ------------------------------------------------------------------ small maths
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const css = (c, a = 1) => `rgba(${Math.round(clamp(c[0], 0, 1) * 255)},${Math.round(clamp(c[1], 0, 1) * 255)},${Math.round(clamp(c[2], 0, 1) * 255)},${a})`;
const mul3 = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
function keys(x, k) {               // piecewise-linear lookup, k = [[x, v], ...] (v number or array)
  if (x <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) {
    if (x <= k[i][0]) {
      const t = (x - k[i - 1][0]) / (k[i][0] - k[i - 1][0]);
      const a = k[i - 1][1], b = k[i][1];
      return Array.isArray(a) ? a.map((v, j) => lerp(v, b[j], t)) : lerp(a, b, t);
    }
  }
  return k[k.length - 1][1];
}
function rng(seed) {                 // mulberry32
  let a = seed >>> 0;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// ------------------------------------------------------------------ loading
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = A + src; });
function canvas(w = SW, h = SH, read = false) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', read ? { willReadFrequently: true } : undefined);
  return [c, ctx];
}
function alphaFromGray(img) {          // grayscale matte -> white image with that alpha
  const [c, x] = canvas(img.width, img.height, true);
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) { d.data[i + 3] = d.data[i]; d.data[i] = d.data[i + 1] = d.data[i + 2] = 255; }
  x.putImageData(d, 0, 0);
  return c;
}
function masked(img, mask, invert = false) {
  const [c, x] = canvas();
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = invert ? 'destination-out' : 'destination-in';
  x.drawImage(mask, 0, 0);
  return c;
}
function pixels(img) {
  const [c, x] = canvas(img.width, img.height, true);
  x.drawImage(img, 0, 0);
  return x.getImageData(0, 0, c.width, c.height).data;
}

export async function createScene(outCanvas) {
  const G = await (await fetch(A + 'geometry.json')).json();
  const [dayP, nSiteP, nFinalP, plazaDuskP, skyM, waterM, fgM, changedM, orderM,
         glassI, petalI, mapsI, auxI] = await Promise.all([
    'plate_day.png', 'plate_night_site.png', 'plate_night_final.png', 'plate_plaza_dusk.png',
    'mask_sky.png', 'mask_water.png', 'mask_fg.png', 'mask_changed.png', 'map_plaza_order.png',
    'tower_glass_night.png', 'tower_petal_night.png', 'tower_maps.png', 'tower_aux.png'].map(loadImg));

  const YH = G.YH, FOC = G.FOC, CX = SW / 2;
  const skyA = alphaFromGray(skyM), waterA = alphaFromGray(waterM), fgA = alphaFromGray(fgM);
  const [landA, landAx] = canvas(); landAx.fillRect(0, 0, SW, SH); landAx.globalCompositeOperation = 'destination-out'; landAx.drawImage(skyA, 0, 0);
  const landDay = masked(dayP, skyA, true);
  const landNightSite = masked(nSiteP, skyA, true);
  const landNightFinal = masked(nFinalP, skyA, true);
  const plazaDusk = masked(plazaDuskP, skyA, true);

  // plaza reveal order (0..1) restricted to the changed region
  const orderPx = pixels(orderM);
  const [revC, revX] = canvas(SW, SH, true);
  const RB = { x0: 80, y0: 560, x1: 1030, y1: SH };   // bounding box of the plaza / plot

  // tower per-pixel data
  const [TX0, TY0, TX1, TY1] = G.towerBox; const TW = TX1 - TX0, TH = TY1 - TY0;
  const gP = pixels(glassI), pP = pixels(petalI), mP = pixels(mapsI), xP = pixels(auxI);
  const [towC, towX] = canvas(TW, TH, true);
  const towImg = towX.createImageData(TW, TH);
  const NSEC = G.nSectors, NFL = G.floorsCenter.length - 1;
  const instG = new Float32Array(NFL * NSEC), winOn = new Float32Array(NFL * NSEC);
  const secInst = new Float32Array(64), secFlash = new Float32Array(64);

  // ---------------------------------------------------------------- geometry helpers
  const prof = (y) => {
    const i = clamp(y - G.profileY0, 0, G.center.length - 1.001), i0 = Math.floor(i), f = i - i0;
    return { c: lerp(G.center[i0], G.center[i0 + 1], f), a: lerp(G.half[i0], G.half[i0 + 1], f) };
  };
  const yC = G.floorsCenter, yF = G.floorsFront;
  const floorY = (k) => {             // fractional floor -> slab centre row
    const i = clamp(k, 0, NFL - 0.0001), i0 = Math.floor(i);
    return lerp(yC[i0], yC[i0 + 1], i - i0);
  };
  const ell = (y) => { const p = prof(y); return { c: p.c, a: p.a, b: p.a * (y - YH) / FOC }; };
  // world helpers (metres): ground plane is HC below the camera
  const HC = 18.6, BASE = { x: 548, y: 700 };
  const ZB = FOC * HC / (BASE.y - YH), XB = (BASE.x - CX) * ZB / FOC;
  const pxPerM = FOC / ZB;            // ~5.2 px per metre at the tower
  const project = (X, Y, Z) => ({ x: CX + FOC * X / Z, y: YH - FOC * Y / Z });

  // ---------------------------------------------------------------- timeline
  // clock: film seconds -> hour of day (continuous over two days)
  const HOURS = [[0, 8.6], [0.9, 8.9], [5.0, 17.2], [7.4, 21.0], [8.6, 22.6], [10.0, 28.3], [11.0, 29.6],
                 [17.0, 40.3], [19.3, 45.0], [20.6, 46.6], [24, 47.6]];
  function env(t) {
    const h = keys(t, HOURS), hm = ((h % 24) + 24) % 24;
    const p = (hm - 5.0) / 16.0, phi = Math.PI * p;
    let el = 62 * Math.sin(phi);
    if (p < 0 || p > 1) el = Math.max(-20, el);
    el = Math.max(el, -20);
    let hx = 0.3 - 1.3 * Math.sin(clamp(phi, -0.3, Math.PI + 0.3)), hz = -0.85 * Math.cos(clamp(phi, -0.3, Math.PI + 0.3));
    const hl = Math.hypot(hx, hz); hx /= hl; hz /= hl;
    const er = el * Math.PI / 180;
    const sun = [hx * Math.cos(er), Math.sin(er), hz * Math.cos(er)];
    const n = sstep(2.5, -7, el);
    const gold = sstep(22, 5, el) * (1 - sstep(-1, -6, el));
    const sunI = sstep(-1.5, 7, el);
    const sunCol = scl3(mix3([1.0, 0.97, 0.92], [1.0, 0.62, 0.32], sstep(25, 1, el)), sunI * 1.05);
    const amb = keys(el, [[-12, [0.05, 0.06, 0.11]], [-5, [0.14, 0.15, 0.25]], [0, [0.32, 0.30, 0.38]], [8, [0.42, 0.42, 0.48]], [30, [0.48, 0.52, 0.6]]]);
    const landMul = keys(el, [[-8, [0.25, 0.26, 0.38]], [-3, [0.45, 0.42, 0.55]], [1, [0.86, 0.64, 0.52]], [6, [1.0, 0.86, 0.72]], [15, [1.0, 0.97, 0.92]], [30, [1, 1, 1]]]);
    const landBright = keys(el, [[-8, 0.55], [-3, 0.62], [1, 0.84], [6, 0.97], [15, 1.02], [30, 1.03]]);
    const front = sstep(-0.3, 0.5, hz);
    const horWarm = keys(el, [[-10, [0.35, 0.3, 0.45]], [-5, [0.6, 0.42, 0.5]], [-1.5, [1.0, 0.58, 0.45]], [2, [1.0, 0.72, 0.52]], [8, [1.0, 0.9, 0.8]], [20, [1, 1, 1]]]);
    const horPink = keys(el, [[-10, [0.32, 0.32, 0.48]], [-5, [0.55, 0.5, 0.65]], [-1.5, [0.85, 0.72, 0.8]], [2, [0.95, 0.85, 0.88]], [8, [1, 0.97, 0.95]], [20, [1, 1, 1]]]);
    const skyHor = mix3(horPink, horWarm, front);
    const skyTop = keys(el, [[-10, [0.12, 0.14, 0.3]], [-5, [0.3, 0.32, 0.58]], [-1.5, [0.55, 0.55, 0.8]], [3, [0.8, 0.82, 0.95]], [12, [0.95, 0.96, 1]], [25, [1, 1, 1]]]);
    // sun on screen (only meaningful when in front of the camera)
    let sunS = null;
    if (sun[2] > 0.05) sunS = { x: CX + FOC * sun[0] / sun[2], y: YH - FOC * sun[1] / sun[2] };
    // work lamps (first night) - on at dusk, fade with sunrise
    const lamps = sstep(7.3, 8.0, t) * (1 - sstep(10.2, 10.9, t));
    return { t, h, el, sun, n, gold, sunI, sunCol, amb, landMul, landBright, skyHor, skyTop, sunS, lamps, front };
  }

  // build schedule (fractional floor indices)
  const coreTopK = (t) => keys(t, [[3.9, -0.4], [5.0, 5.0], [10.0, 26.0], [12.6, NFL + 0.6]]);
  const slabTopK = (t) => keys(t, [[5.0, -0.2], [10.0, 19.0], [13.6, NFL + 0.0]]);
  const glassStart = (k) => 10.4 + (k / NFL) * 5.6;
  const R = rng(20251129);
  const gJit = Array.from({ length: NFL * NSEC }, () => R());
  const wJit = Array.from({ length: NFL * NSEC }, () => R());
  const panelT = (k, j) => glassStart(k) + ((j + 0.5) / NSEC) * 0.30 + gJit[k * NSEC + j] * 0.12;
  // petal sections
  const SEC = G.sections; const secTime = {};
  const foldWin = { 1: [12.0, 13.5], 2: [13.6, 15.1], 3: [15.2, 16.9], 4: [17.0, 18.6] };
  for (const f of [1, 2, 3, 4]) {
    const list = SEC.filter(s => s.fold === f);
    list.forEach((s, i) => { const [a, b] = foldWin[f]; secTime[s.id] = lerp(a, b, list.length === 1 ? 0 : i / (list.length - 1)); });
  }
  const spineLen = []; { let L = 0; spineLen.push(0); for (let i = 1; i < G.spine.length; i++) { L += Math.hypot(G.spine[i][0] - G.spine[i - 1][0], G.spine[i][1] - G.spine[i - 1][1]); spineLen.push(L); } }
  const SPL = spineLen[spineLen.length - 1];
  // spine arc-length reached by the steel armature at time t (runs ~1 s ahead of the cladding)
  const cladS = (t) => keys(t, [[12.0, 0], [13.5, spineLen[6]], [13.6, spineLen[6]], [15.1, spineLen[14]], [15.2, spineLen[14]], [16.9, SPL]]);
  const armatureS = (t) => Math.max(cladS(t), keys(t, [[11.0, 0], [12.6, spineLen[6]], [14.5, spineLen[14]], [16.0, SPL]]));

  // ---------------------------------------------------------------- cranes and lifts
  const coreTopY = (t) => { const k = coreTopK(t); return k < 0 ? BASE.y + 4 : floorY(k) - 6; };
  const cranes = [
    { id: 'A', bx: 778, by: 752, L: 300, Lc: 86, minTop: 22, lead: 78, arrive: [1.6, 3.0], leave: [18.7, 19.8], yard: { x: 868, y: 806 }, side: -1 },
    { id: 'B', bx: 316, by: 738, L: 232, Lc: 70, minTop: 96, lead: 46, arrive: [10.2, 11.1], leave: [17.3, 18.4], yard: { x: 226, y: 752 }, side: 1 },
  ];
  const craneTop = (cr, t) => clamp(coreTopY(t) - cr.lead, cr.minTop, 470);
  // jobs: {t (placement time), x, y, load, prio}
  const jobs = { A: [], B: [] };
  const fy = (k) => { const y = floorY(k); const e = ell(y); return y + e.b; };   // front edge row
  for (let t = 3.2; t < 5.0; t += 0.62) jobs.A.push({ t, x: 548 + (R() - 0.5) * 30, y: coreTopY(t) - 6, load: 'rebar', prio: 0 });
  for (let t = 5.1; t < 10.0; t += 0.56) { const k = slabTopK(t); const e = ell(floorY(k)); jobs.A.push({ t, x: e.c + (R() - 0.5) * e.a * 1.2, y: fy(k) - 6, load: 'beam', prio: 0 }); }
  for (let t = 10.6; t < 16.2; t += 0.62) {
    const k = clamp(((t - 10.4) / 5.6) * NFL, 0, NFL - 1); const e = ell(floorY(k));
    const right = R() < 0.6;
    (right ? jobs.A : jobs.B).push({ t, x: e.c + (right ? 1 : -1) * e.a * (0.3 + R() * 0.5), y: fy(k) - 4, load: 'glass', prio: 0 });
  }
  for (const s of SEC) {
    const toA = s.fold === 4 || s.cx > 552;
    (toA ? jobs.A : jobs.B).push({ t: secTime[s.id], x: s.cx, y: s.cy, load: s.fold === 4 ? 'crown' : 'petal', prio: 1, sec: s.id });
  }
  const LIFT_UP = 0.62, LIFT_BACK = 0.34;
  for (const cr of cranes) {
    const list = jobs[cr.id].filter(j => j.t - LIFT_UP > cr.arrive[1] && j.t + LIFT_BACK < cr.leave[0]);
    const chosen = [];
    for (const pr of [1, 0]) {
      for (const j of list.filter(j => j.prio === pr)) {
        const s = j.t - LIFT_UP, e = j.t + LIFT_BACK;
        if (chosen.every(c => e < c.t - LIFT_UP - 0.02 || s > c.t + LIFT_BACK + 0.02)) chosen.push(j);
      }
    }
    cr.lifts = chosen.sort((a, b) => a.t - b.t);
  }

  // ---------------------------------------------------------------- people
  const personH = (y) => Math.max(3, 0.1 * (y - YH));
  const QL = [[975, 640], [962, 680], [958, 720], [968, 770], [980, 820], [994, 880], [1010, 941], [1018, 990]];   // plaza/fence side
  const QR = [[1000, 640], [1000, 680], [1012, 726], [1046, 782], [1098, 848], [1168, 920], [1190, 941], [1240, 990]];  // railing side
  const polyAt = (P, u) => {        // u in [0, P.length-1]
    const i = clamp(Math.floor(u), 0, P.length - 2), f = u - i;
    return [lerp(P[i][0], P[i + 1][0], f), lerp(P[i][1], P[i + 1][1], f)];
  };
  // sample the quay in metres
  function buildLane(L, Rr, v) {
    const pts = [];
    for (let i = 0; i <= 280; i++) {
      const u = (i / 280) * (L.length - 1);
      const a = polyAt(L, u), b = polyAt(Rr, u);
      pts.push([lerp(a[0], b[0], v), lerp(a[1], b[1], v)]);
    }
    const m = [0];
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const ppm = personH((pts[i][1] + pts[i - 1][1]) / 2) / 1.72;
      m.push(m[i - 1] + d / ppm);
    }
    return { pts, m, len: m[m.length - 1] };
  }
  function laneAt(lane, s) {
    const m = lane.m; if (s <= 0) return lane.pts[0]; if (s >= lane.len) return lane.pts[lane.pts.length - 1];
    let lo = 0, hi = m.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (m[mid] < s) lo = mid; else hi = mid; }
    const f = (s - m[lo]) / (m[hi] - m[lo]);
    return [lerp(lane.pts[lo][0], lane.pts[hi][0], f), lerp(lane.pts[lo][1], lane.pts[hi][1], f)];
  }
  // time-lapse factor for life on the quay and river: brisk during the build, real time in the final hold
  const effT = (t) => {
    const a = 20.0, b = 21.4, f0 = 2.1, f1 = 1.0;
    if (t <= a) return t * f0;
    if (t <= b) { const u = t - a, d = b - a; return a * f0 + f0 * u + (f1 - f0) * u * u / (2 * d); }
    return a * f0 + (f0 + f1) / 2 * (b - a) + (t - b) * f1;
  };
  const CLOTH = [[0.16, 0.2, 0.3], [0.55, 0.12, 0.12], [0.2, 0.32, 0.22], [0.75, 0.72, 0.66], [0.12, 0.12, 0.13], [0.3, 0.42, 0.62], [0.62, 0.45, 0.25], [0.85, 0.85, 0.82], [0.42, 0.25, 0.4]];
  const walkers = [];
  {
    const r = rng(77);
    for (let i = 0; i < 46; i++) {
      const dir = r() < 0.5 ? 1 : -1, v = 0.18 + r() * 0.6;
      const lane = buildLane(QL, QR, v);
      const speed = 1.15 + r() * 0.45;
      const t0 = -40 + i * 1.95 + r() * 1.5;            // effective-time spawn
      const w = { lane, dir, speed, t0, h: 1.6 + r() * 0.26, col: CLOTH[Math.floor(r() * CLOTH.length)], leg: CLOTH[Math.floor(r() * 3) * 4 % CLOTH.length], phase: r() * 6, bag: r() < 0.3 };
      walkers.push(w);
      if (r() < 0.35) walkers.push({ ...w, lane: buildLane(QL, QR, clamp(v + 0.09, 0.1, 0.85)), col: CLOTH[Math.floor(r() * CLOTH.length)], phase: w.phase + 1.3, h: 1.6 + r() * 0.25 });
    }
  }
  // plaza walkers (after the landscaping is revealed)
  const PLAZA_PATHS = [
    [[585, 778], [640, 790], [700, 801], [760, 816], [830, 840], [905, 862], [960, 872], [1010, 884]],
    [[372, 828], [430, 829], [490, 824], [545, 818]],
    [[640, 772], [700, 770], [760, 781], [830, 787], [905, 791], [955, 786]],
    [[690, 852], [760, 860], [840, 872], [910, 885]],
  ];
  const plazaLanes = PLAZA_PATHS.map(P => {
    const pts = [], m = [0];
    for (let i = 0; i < P.length - 1; i++) for (let s = 0; s < 20; s++) { const f = s / 20; pts.push([lerp(P[i][0], P[i + 1][0], f), lerp(P[i][1], P[i + 1][1], f)]); }
    pts.push(P[P.length - 1]);
    for (let i = 1; i < pts.length; i++) m.push(m[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) / (personH(pts[i][1]) / 1.72));
    return { pts, m, len: m[m.length - 1] };
  });
  const plazaWalkers = [];
  { const r = rng(91); for (let i = 0; i < 16; i++) { const L = plazaLanes[i % plazaLanes.length]; plazaWalkers.push({ lane: L, dir: r() < 0.5 ? 1 : -1, speed: 1.0 + r() * 0.4, t0: 15 + r() * 30 - (i % 3) * 7, h: 1.6 + r() * 0.25, col: CLOTH[Math.floor(r() * CLOTH.length)], phase: r() * 6 }); } }

  // ---------------------------------------------------------------- boats
  // lanes run straight from the arches of Tower Bridge towards the lower right of frame (measured from
  // the boats in the two references); v = 0 hugs the north bank, v = 1 the near quay.
  const laneX = (v, y) => 1186 + 62 * v + lerp(5.2, 2.6, v) * (y - 629);
  // world distance parameter s (0 = under the bridge, 1 = well past the right edge) -> perspective row
  const Z0 = 1500, Z1 = 210;
  const riverPos = (v, s) => {
    const Z = lerp(Z0, Z1, clamp(s, -0.3, 1.3)); const y = YH + 29 * Z0 / Z;
    return [laneX(v, y), y];
  };
  const BOATS = [
    { type: 'clipper', dir: -1, v: 0.40, t0: -5.0, dur: 9 },
    { type: 'tug', dir: 1, v: 0.3, t0: 1.4, dur: 17 },
    { type: 'cruiser', dir: -1, v: 0.66, t0: 5.0, dur: 13 },
    { type: 'clipper', dir: 1, v: 0.55, t0: 11.6, dur: 9 },
    { type: 'rib', dir: 1, v: 0.18, t0: 16.6, dur: 7 },
    { type: 'cruiser', dir: 1, v: 0.45, t0: 21.0, dur: 13 },
    { type: 'clipper', dir: -1, v: 0.62, t0: 25.5, dur: 9 },
    { type: 'tug', dir: -1, v: 0.25, t0: 28.0, dur: 16 },
    { type: 'clipper', dir: 1, v: 0.38, t0: 33.0, dur: 9 },
    { type: 'cruiser', dir: -1, v: 0.62, t0: 35.5, dur: 13 },
    { type: 'clipper', dir: 1, v: 0.5, t0: 38.2, dur: 9 },
    { type: 'cruiser', dir: 1, v: 0.33, t0: 39.0, dur: 12 },
    { type: 'rib', dir: -1, v: 0.56, t0: 43.2, dur: 6.5 },
    { type: 'clipper', dir: 1, v: 0.6, t0: 44.6, dur: 9.5 },
  ];
  const boatS = (b, te) => { const u = (te - b.t0) / b.dur; return b.dir > 0 ? u : 1 - u; };   // world param along river
  const BOATLEN = { clipper: 1.0, cruiser: 1.45, tug: 0.55, rib: 0.32 };

  // ---------------------------------------------------------------- layers
  const [skyC, skyX] = canvas(), [landC, landX] = canvas(), [nlC, nlX] = canvas(), [watC, watX] = canvas(), [tmpC, tmpX] = canvas();
  const out = outCanvas.getContext('2d');

  // ---------------------------------------------------------------- render
  function render(t) {
    const E = env(t);
    const W = outCanvas.width, H = outCanvas.height;
    for (const x of [skyX, landX, nlX, watX, tmpX]) { x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none'; }
    out.setTransform(W / SW, 0, 0, H / SH, 0, 0);
    out.globalAlpha = 1; out.globalCompositeOperation = 'source-over'; out.filter = 'none';

    drawSky(E);
    out.drawImage(skyC, 0, 0);
    drawLand(E);
    out.drawImage(landC, 0, 0);
    drawWater(E);
    out.drawImage(watC, 0, 0);
    drawGroundWorks(E);
    drawTowerShadow(E);
    drawBoats(E);
    drawStructure(E);
    drawTowerSkin(E);
    drawArmature(E);
    drawWorkers(E);
    for (const cr of cranes) drawCrane(cr, E);
    drawWalkers(E);
    // foreground parapet back on top of everything at ground level
    tmpX.clearRect(0, 0, SW, SH); tmpX.globalCompositeOperation = 'source-over'; tmpX.drawImage(landC, 0, 0);
    tmpX.globalCompositeOperation = 'destination-in'; tmpX.drawImage(fgA, 0, 0); tmpX.globalCompositeOperation = 'source-over';
    out.drawImage(tmpC, 0, 0);
    drawLights(E);
    drawGrade(E);
  }

  // ---------------------------------------------------------------- sky
  const CLOUDS = Array.from({ length: 9 }, (_, i) => { const r = rng(300 + i); return { x: r() * 2200 - 300, y: 80 + r() * 380, w: 160 + r() * 260, h: 10 + r() * 16, a: 0.10 + r() * 0.12, sp: 28 + r() * 30 }; });
  function drawSky(E) {
    const x = skyX;
    x.clearRect(0, 0, SW, SH);
    x.drawImage(dayP, 0, 0);
    // multiply by a zenith->horizon tint
    x.globalCompositeOperation = 'multiply';
    const g = x.createLinearGradient(0, 0, 0, 620);
    g.addColorStop(0, css(E.skyTop)); g.addColorStop(0.55, css(mix3(E.skyTop, E.skyHor, 0.45))); g.addColorStop(1, css(E.skyHor));
    x.fillStyle = g; x.fillRect(0, 0, SW, SH);
    x.globalCompositeOperation = 'source-over';
    // sun glow and disc
    if (E.sunS && E.el > -6) {
      const s = E.sunS, glow = E.gold * (0.55 + 0.45 * sstep(-6, 0, E.el));
      const rg = x.createRadialGradient(s.x, s.y, 0, s.x, s.y, 520);
      rg.addColorStop(0, css([1, 0.78, 0.48], 0.75 * glow)); rg.addColorStop(0.25, css([1, 0.6, 0.35], 0.35 * glow)); rg.addColorStop(1, css([1, 0.5, 0.3], 0));
      x.globalCompositeOperation = 'screen'; x.fillStyle = rg; x.fillRect(0, 0, SW, SH);
      if (E.el > -1.2) {
        const d = x.createRadialGradient(s.x, s.y, 0, s.x, s.y, 16);
        d.addColorStop(0, 'rgba(255,250,235,1)'); d.addColorStop(0.55, 'rgba(255,225,170,0.95)'); d.addColorStop(1, 'rgba(255,190,120,0)');
        x.fillStyle = d; x.beginPath(); x.arc(s.x, s.y, 16, 0, 7); x.fill();
      }
      x.globalCompositeOperation = 'source-over';
    }
    // drifting cloud wisps (time-lapse)
    const cc = E.n > 0.9 ? null : mix3(mix3([1, 1, 1], [1, 0.72, 0.6], E.gold), [0.35, 0.35, 0.5], sstep(-1, -6, E.el));
    if (cc) for (const c of CLOUDS) {
      const cx = ((c.x + E.t * c.sp) % 2300) - 300;
      x.save(); x.translate(cx, c.y); x.scale(1, c.h / c.w);
      const rg = x.createRadialGradient(0, 0, 0, 0, 0, c.w);
      rg.addColorStop(0, css(cc, c.a * (1 - E.n))); rg.addColorStop(1, css(cc, 0));
      x.fillStyle = rg; x.beginPath(); x.arc(0, 0, c.w, 0, 7); x.fill(); x.restore();
    }
    // night sky plate
    if (E.n > 0) { x.globalAlpha = E.n; x.drawImage(nFinalP, 0, 0); x.globalAlpha = 1; }
    // aircraft at night crossing high over the city
    if (E.n > 0.5) {
      const px = -60 + ((E.t - 18.5) / 6) * 1900, py = 150 - (E.t - 18.5) * 6;
      if (px > -50 && px < SW + 50) {
        const blink = (Math.floor(E.t * 2.2) % 2) ? 1 : 0.25;
        x.fillStyle = `rgba(255,60,50,${0.9 * blink * E.n})`; x.beginPath(); x.arc(px, py, 1.6, 0, 7); x.fill();
        x.fillStyle = `rgba(255,255,255,${0.7 * E.n})`; x.beginPath(); x.arc(px + 4, py + 0.4, 1.1, 0, 7); x.fill();
      }
    }
  }

  // ---------------------------------------------------------------- land
  let revealCache = { p: -1, d: -1 };
  function plazaReveal(t) { return { p: keys(t, [[18.2, -0.02], [20.6, 1.05]]) }; }
  function updateRevealMask(p) {
    if (Math.abs(p - revealCache.p) < 1e-4) return;
    revealCache.p = p;
    const { x0, y0, x1, y1 } = RB; const w = x1 - x0, h = y1 - y0;
    const img = revX.createImageData(w, h); const d = img.data;
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
      const si = ((y + y0) * SW + xx + x0) * 4, o = orderPx[si] / 255;
      const a = clamp((p - o) / 0.035);
      const di = (y * w + xx) * 4; d[di] = d[di + 1] = d[di + 2] = 255; d[di + 3] = a * 255;
    }
    revX.clearRect(0, 0, SW, SH); revX.putImageData(img, x0, y0);
  }
  function drawLand(E) {
    const { p } = plazaReveal(E.t);
    // day/dusk component
    const x = landX; x.clearRect(0, 0, SW, SH);
    x.filter = `brightness(${E.landBright}) saturate(${lerp(0.85, 1.05, sstep(-2, 10, E.el))})`;
    x.drawImage(landDay, 0, 0);
    x.filter = 'none';
    if (p > 0) {
      updateRevealMask(p);
      tmpX.clearRect(0, 0, SW, SH); tmpX.globalCompositeOperation = 'source-over'; tmpX.drawImage(plazaDusk, 0, 0);
      tmpX.globalCompositeOperation = 'destination-in'; tmpX.drawImage(revC, 0, 0); tmpX.globalCompositeOperation = 'source-over';
      x.drawImage(tmpC, 0, 0);
    }
    x.globalCompositeOperation = 'multiply'; x.fillStyle = css(E.landMul); x.fillRect(0, 0, SW, SH);
    x.globalCompositeOperation = 'destination-in'; x.drawImage(landA, 0, 0);
    x.globalCompositeOperation = 'source-over';
    // night component
    if (E.n > 0) {
      nlX.clearRect(0, 0, SW, SH);
      nlX.drawImage(p >= 1.04 ? landNightFinal : landNightSite, 0, 0);
      if (p > 0 && p < 1.04) {
        tmpX.clearRect(0, 0, SW, SH); tmpX.drawImage(landNightFinal, 0, 0);
        tmpX.globalCompositeOperation = 'destination-in'; tmpX.drawImage(revC, 0, 0); tmpX.globalCompositeOperation = 'source-over';
        nlX.drawImage(tmpC, 0, 0);
      }
      x.globalAlpha = E.n; x.drawImage(nlC, 0, 0); x.globalAlpha = 1;
    }
  }

  // ---------------------------------------------------------------- water
  function rowsDisplaced(x, img, E, alpha) {
    x.globalAlpha = alpha;
    const tt = effT(E.t);
    for (let y = 618; y < SH; y += 2) {
      const amp = 0.5 + ((y - 618) / 323) * 2.6;
      const dx = amp * (Math.sin(y * 0.83 + tt * 2.9) * 0.65 + Math.sin(y * 0.29 - tt * 1.7 + 1.3) * 0.45);
      x.drawImage(img, 900, y, SW - 900, 2, 900 + dx, y, SW - 900, 2);
    }
    x.globalAlpha = 1;
  }
  function drawWater(E) {
    const x = watX; x.clearRect(0, 0, SW, SH);
    if (E.n < 1) {
      x.filter = `brightness(${lerp(0.75, 1.03, sstep(-4, 12, E.el))})`;
      rowsDisplaced(x, dayP, E, 1);
      x.filter = 'none';
      x.globalCompositeOperation = 'multiply'; x.fillStyle = css(mix3(E.landMul, E.skyHor, 0.55)); x.fillRect(900, 600, SW - 900, 341);
      x.globalCompositeOperation = 'source-over';
    }
    if (E.n > 0) rowsDisplaced(x, nFinalP, E, E.n);
    // sun glitter: a column of sparkles under the sun (sun ahead) or scattered (sun behind)
    const sp = E.sunI * (1 - E.n);
    if (sp > 0.02) {
      const sx = E.sunS ? E.sunS.x : 1350, conc = E.sunS ? E.gold : 0;
      x.globalCompositeOperation = 'lighter';
      const r = rng(Math.floor(E.t * 24));
      for (let i = 0; i < 420; i++) {
        const y = 628 + Math.pow(r(), 1.6) * 313;
        const spread = lerp(700, 40 + (y - 620) * 0.7, conc);
        const xx = conc > 0.2 ? sx + (r() - 0.5) * 2 * spread : 1010 + r() * 662;
        const s = 0.6 + (y - 620) / 120;
        const a = (0.25 + 0.55 * r()) * sp * (conc > 0.2 ? 1 : 0.45);
        x.fillStyle = css(mix3([1, 1, 1], [1, 0.75, 0.45], E.gold), a);
        x.fillRect(xx, y, s * 2.4, Math.max(0.6, s * 0.35));
      }
      x.globalCompositeOperation = 'source-over';
    }
    // night shimmer on the reflection streaks
    if (E.n > 0.2) {
      x.globalCompositeOperation = 'lighter';
      const r = rng(Math.floor(E.t * 24) + 999);
      const cols = [1168, 1196, 1240, 1250, 1300, 1330, 1415, 1475, 1500, 1560, 1600, 1640];
      for (let i = 0; i < 260; i++) {
        const cx = cols[Math.floor(r() * cols.length)] + (r() - 0.5) * 30, y = 640 + r() * 300;
        const s = 0.6 + (y - 620) / 140;
        x.fillStyle = `rgba(255,214,150,${(0.12 + 0.3 * r()) * E.n})`;
        x.fillRect(cx, y, s * 3, Math.max(0.6, s * 0.4));
      }
      x.globalCompositeOperation = 'source-over';
    }
    drawWakes(x, E);
    x.globalCompositeOperation = 'destination-in'; x.drawImage(waterA, 0, 0); x.globalCompositeOperation = 'source-over';
  }

  // ---------------------------------------------------------------- boats & wakes
  function boatState(b, te) {
    const s = boatS(b, te); if (s < -0.04 || s > 1.08) return null;
    const p = riverPos(b.v, s), q = riverPos(b.v, s + 0.004 * b.dir);
    const ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const L = 0.95 * (p[1] - YH) * BOATLEN[b.type];
    return { s, p, ang, L };
  }
  function drawWakes(x, E) {
    const te = effT(E.t);
    for (const b of BOATS) {
      const st = boatState(b, te); if (!st) continue;
      const age = 3.2, steps = 44;
      for (const side of [-1, 1]) {
        x.beginPath();
        let first = true;
        for (let i = 0; i <= steps; i++) {
          const a = (i / steps) * age; const s2 = boatS(b, te - a); if (s2 < -0.05 || s2 > 1.1) continue;
          const p = riverPos(b.v, s2), q = riverPos(b.v, s2 + 0.004 * b.dir);
          const ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
          const L = 0.95 * (p[1] - YH) * BOATLEN[b.type];
          const off = (0.12 + a * 0.22) * L;
          const nx = -Math.sin(ang) * side, ny = Math.cos(ang) * side * 0.35;
          const bx = p[0] - Math.cos(ang) * L * 0.5, by = p[1] - Math.sin(ang) * L * 0.5;
          const X = bx + nx * off, Y = by + ny * off;
          if (first) { x.moveTo(X, Y); first = false; } else x.lineTo(X, Y);
        }
        const L0 = st.L;
        const g = x.createLinearGradient(st.p[0], st.p[1], st.p[0] - Math.cos(st.ang) * L0 * 4, st.p[1] - Math.sin(st.ang) * L0 * 4);
        const wc = E.n > 0.5 ? [0.7, 0.75, 0.9] : [1, 1, 1];
        const a0 = lerp(0.75, 0.32, E.n);
        g.addColorStop(0, css(wc, a0)); g.addColorStop(1, css(wc, 0));
        x.strokeStyle = g; x.lineWidth = Math.max(0.8, L0 * 0.035); x.lineCap = 'round'; x.stroke();
      }
      // turbulent centre trail
      x.beginPath(); let first = true;
      for (let i = 0; i <= 30; i++) {
        const a = (i / 30) * 2.2; const s2 = boatS(b, te - a); if (s2 < -0.05 || s2 > 1.1) continue;
        const p = riverPos(b.v, s2), q = riverPos(b.v, s2 + 0.004 * b.dir);
        const ang = Math.atan2(q[1] - p[1], q[0] - p[0]); const L = 0.95 * (p[1] - YH) * BOATLEN[b.type];
        const X = p[0] - Math.cos(ang) * L * 0.5, Y = p[1] - Math.sin(ang) * L * 0.5 + 0.5;
        if (first) { x.moveTo(X, Y); first = false; } else x.lineTo(X, Y);
      }
      const g2 = x.createLinearGradient(st.p[0], st.p[1], st.p[0] - Math.cos(st.ang) * st.L * 3, st.p[1] - Math.sin(st.ang) * st.L * 3);
      g2.addColorStop(0, css([1, 1, 1], lerp(0.55, 0.25, E.n))); g2.addColorStop(1, css([1, 1, 1], 0));
      x.strokeStyle = g2; x.lineWidth = Math.max(1.2, st.L * 0.09); x.stroke();
      // reflection of the boat
      const fl = Math.cos(st.ang) < 0 ? -1 : 1;
      x.save(); x.translate(st.p[0], st.p[1] + st.L * 0.04); x.transform(1, Math.tan(st.ang) * fl * 0.85, 0, 1, 0, 0); x.scale(fl, -0.55);
      x.globalAlpha = lerp(0.22, 0.4, E.n); drawBoatShape(x, b, st.L, E, true); x.restore(); x.globalAlpha = 1;
      if (E.n > 0.3) {     // light streak reflections
        x.globalCompositeOperation = 'lighter';
        for (let k = -2; k <= 2; k++) {
          const lx = st.p[0] + Math.cos(st.ang) * st.L * k * 0.18;
          const gg = x.createLinearGradient(lx, st.p[1], lx, st.p[1] + st.L * 0.9);
          gg.addColorStop(0, `rgba(255,210,140,${0.35 * E.n})`); gg.addColorStop(1, 'rgba(255,210,140,0)');
          x.fillStyle = gg; x.fillRect(lx - st.L * 0.02, st.p[1], st.L * 0.04, st.L * 0.9);
        }
        x.globalCompositeOperation = 'source-over';
      }
    }
  }
  function drawBoatShape(x, b, L, E, refl = false) {
    const lit = mix3(add3(scl3(E.sunCol, 0.6), E.amb), [0.08, 0.09, 0.14], E.n * 0.6);
    const hull = b.type === 'tug' ? [0.55, 0.1, 0.08] : b.type === 'rib' ? [0.12, 0.12, 0.14] : [0.92, 0.92, 0.9];
    const stripe = b.type === 'clipper' ? [0.1, 0.25, 0.6] : b.type === 'cruiser' ? [0.15, 0.15, 0.2] : [0.1, 0.1, 0.1];
    const h = L * (b.type === 'rib' ? 0.13 : 0.11);
    x.fillStyle = css(mul3(hull, lit));
    x.beginPath(); x.moveTo(-L / 2, -h); x.lineTo(L * 0.38, -h); x.lineTo(L / 2, -h * 0.4); x.lineTo(L * 0.42, 0); x.lineTo(-L / 2, 0); x.closePath(); x.fill();
    x.fillStyle = css(mul3(stripe, lit)); x.fillRect(-L / 2, -h * 0.35, L * 0.9, h * 0.25);
    if (b.type === 'rib') { x.fillStyle = css(mul3([0.85, 0.4, 0.1], lit)); x.fillRect(-L * 0.1, -h * 2, L * 0.2, h); return; }
    // superstructure
    const cw = b.type === 'cruiser' ? 0.82 : b.type === 'tug' ? 0.35 : 0.66;
    const ch = L * (b.type === 'cruiser' ? 0.12 : b.type === 'tug' ? 0.14 : 0.1);
    const cx0 = b.type === 'tug' ? -L * 0.1 : -L * 0.42;
    x.fillStyle = css(mul3(b.type === 'tug' ? [0.85, 0.85, 0.8] : [0.95, 0.95, 0.93], lit));
    x.fillRect(cx0, -h - ch, L * cw, ch);
    // windows: dark by day, warm at night
    const winC = mix3(mul3([0.12, 0.16, 0.22], lit), [1.0, 0.78, 0.45], E.n);
    x.fillStyle = css(winC, refl ? 0.7 : 1);
    x.fillRect(cx0 + L * 0.03, -h - ch * 0.75, L * cw - L * 0.06, ch * 0.45);
    if (b.type === 'cruiser') { x.fillStyle = css(mul3([0.5, 0.6, 0.7], lit)); x.fillRect(cx0, -h - ch - L * 0.025, L * cw, L * 0.025); }
    if (b.type === 'tug') { // barge being pushed
      x.fillStyle = css(mul3([0.25, 0.22, 0.2], lit)); x.fillRect(L * 0.5, -h * 0.9, L * 1.1, h * 0.9);
      x.fillStyle = css(mul3([0.45, 0.4, 0.33], lit)); x.fillRect(L * 0.55, -h * 1.5, L * 1.0, h * 0.6);
    }
  }
  function drawBoats(E) {
    const te = effT(E.t), x = out;
    for (const b of BOATS) {
      const st = boatState(b, te); if (!st) continue;
      x.save();
      x.beginPath(); x.rect(980, 600, SW - 980, SH - 600); x.clip();
      const flip = Math.cos(st.ang) < 0 ? -1 : 1;
      x.translate(st.p[0], st.p[1]); x.transform(1, Math.tan(st.ang) * flip * 0.85, 0, 1, 0, 0); x.scale(flip, 1);
      drawBoatShape(x, b, st.L, E);
      if (E.n > 0.25) {        // navigation and deck lights
        x.globalCompositeOperation = 'lighter';
        const lights = [[-0.45, -0.2, [1, 0.85, 0.6]], [0.42, -0.25, [1, 1, 1]], [0, -0.32, [1, 0.8, 0.5]], [-0.2, -0.3, [1, 0.8, 0.5]], [0.2, -0.3, [1, 0.8, 0.5]]];
        for (const [lx, ly, c] of lights) {
          const g = x.createRadialGradient(lx * st.L, ly * st.L, 0, lx * st.L, ly * st.L, st.L * 0.12);
          g.addColorStop(0, css(c, 0.8 * E.n)); g.addColorStop(1, css(c, 0));
          x.fillStyle = g; x.fillRect(lx * st.L - st.L * 0.12, ly * st.L - st.L * 0.12, st.L * 0.24, st.L * 0.24);
        }
        x.fillStyle = `rgba(255,40,40,${E.n})`; x.fillRect(-0.48 * st.L, -0.14 * st.L, 1.4, 1.4);
        x.fillStyle = `rgba(40,255,90,${E.n})`; x.fillRect(0.4 * st.L, -0.14 * st.L, 1.4, 1.4);
      }
      x.restore();
    }
  }

  // ---------------------------------------------------------------- ground works
  const PLOT = G.plotPoly;
  function drawGroundWorks(E) {
    const t = E.t, x = out;
    const fin = sstep(18.2, 20.6, t);      // landscaping takes over
    if (fin >= 1) return;
    const lit = add3(scl3(E.sunCol, 0.75), E.amb);
    const lampG = [0.5, 0.42, 0.3].map(v => v * E.lamps);
    const L = add3(lit, lampG);
    x.save();
    x.globalAlpha = 1 - fin;
    // clip to plot
    x.beginPath(); PLOT.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.closePath(); x.clip();
    // excavation: an elliptical pit around the footprint, then a big basement box
    const ex = sstep(1.0, 3.4, t);
    if (ex > 0) {
      const cx = 548, cy = 724, rx = 90 + 230 * ex, ry = 12 + 30 * ex;
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, rx);
      g.addColorStop(0, css(mul3([0.27, 0.2, 0.15], L))); g.addColorStop(0.75, css(mul3([0.36, 0.28, 0.2], L))); g.addColorStop(0.9, css(mul3([0.6, 0.5, 0.38], L))); g.addColorStop(1, css(mul3([0.5, 0.42, 0.32], L), 0.0));
      x.save(); x.translate(cx, cy); x.scale(1, ry / rx); x.fillStyle = g; x.beginPath(); x.arc(0, 0, rx, 0, 7); x.fill(); x.restore();
      // spoil heaps along the front fence
      x.fillStyle = css(mul3([0.55, 0.45, 0.33], L));
      for (let i = 0; i < 5; i++) { const hx = 180 + i * 150, hy = 800 + i * 14, s = ex * (14 + 6 * hash(i)); x.beginPath(); x.ellipse(hx, hy, s * 2.2, s * 0.7, 0, Math.PI, 0); x.fill(); }
    }
    // foundation raft poured (grey), with piling rig dots
    const raft = sstep(3.2, 4.2, t);
    if (raft > 0) {
      x.fillStyle = css(mul3([0.46, 0.46, 0.45], L), raft);
      x.save(); x.translate(548, 712); x.scale(1, 0.1); x.beginPath(); x.arc(0, 0, 150, 0, 7); x.fill(); x.restore();
      x.strokeStyle = css(mul3([0.3, 0.3, 0.3], L), raft); x.lineWidth = 1;
      for (let i = -4; i <= 4; i++) { x.beginPath(); x.moveTo(548 + i * 32, 700); x.lineTo(548 + i * 34, 724); x.stroke(); }
    }
    // podium decks (day 2): concrete terraces around the tower
    const pod = sstep(12.5, 16.0, t);
    if (pod > 0) {      // podium ring beam and columns around the base
      x.strokeStyle = css(mul3([0.62, 0.61, 0.58], L), 0.9); x.lineWidth = 3;
      x.beginPath(); x.ellipse(548, 708, 175 + 60 * pod, 16 + 5 * pod, 0, 0, Math.PI * (0.2 + 0.8 * pod)); x.stroke();
      x.lineWidth = 1.4;
      for (let i = 0; i < 18 * pod; i++) { const th = (i + 0.5) / 18 * Math.PI, px = 548 + Math.cos(th) * (235), py = 708 + Math.sin(th) * 21; x.beginPath(); x.moveTo(px, py); x.lineTo(px, py - 10); x.stroke(); }
    }
    // excavators working (day 1)
    const exv = sstep(0.8, 1.2, t) * (1 - sstep(3.8, 4.3, t));
    if (exv > 0) for (const [bx, by, ph] of [[420, 742, 0], [690, 736, 2.1]]) drawExcavator(x, bx, by, t * 5 + ph, L, exv);
    // stacked materials / site cabins
    x.globalAlpha = 1 - fin;
    x.fillStyle = css(mul3([0.85, 0.85, 0.8], L)); x.fillRect(840, 752, 46, 14); x.fillStyle = css(mul3([0.25, 0.4, 0.6], L)); x.fillRect(840, 740, 46, 12);
    x.fillStyle = css(mul3([0.7, 0.52, 0.2], L)); x.fillRect(196, 734, 40, 9);
    x.restore();
    // pools of work-lamp light on the site at night
    if (E.lamps > 0) {
      x.save(); x.globalCompositeOperation = 'lighter';
      for (const [lx, ly, r] of [[548, 730, 260], [300, 760, 160], [820, 780, 170]]) {
        const g = x.createRadialGradient(lx, ly, 0, lx, ly, r); g.addColorStop(0, `rgba(255,210,150,${0.28 * E.lamps})`); g.addColorStop(1, 'rgba(255,210,150,0)');
        x.fillStyle = g; x.save(); x.translate(lx, ly); x.scale(1, 0.3); x.translate(-lx, -ly); x.fillRect(lx - r, ly - r, 2 * r, 2 * r); x.restore();
      }
      x.restore();
    }
  }
  function drawExcavator(x, bx, by, ph, L, a) {
    x.save(); x.globalAlpha *= a;
    const y = [0.9, 0.7, 0.12];
    x.fillStyle = css(mul3([0.15, 0.15, 0.15], L)); x.fillRect(bx - 9, by - 2, 18, 4);
    x.fillStyle = css(mul3(y, L)); x.fillRect(bx - 7, by - 9, 14, 7); x.fillRect(bx - 2, by - 13, 6, 5);
    const a1 = -0.9 + Math.sin(ph) * 0.35, a2 = 1.2 + Math.sin(ph + 1) * 0.4;
    const j1 = [bx + 6 + Math.cos(a1) * 14, by - 8 + Math.sin(a1) * 14];
    const j2 = [j1[0] + Math.cos(a1 + a2) * 11, j1[1] + Math.sin(a1 + a2) * 11];
    x.strokeStyle = css(mul3(y, L)); x.lineWidth = 2.2; x.beginPath(); x.moveTo(bx + 6, by - 8); x.lineTo(...j1); x.lineTo(...j2); x.stroke();
    x.fillStyle = css(mul3([0.25, 0.25, 0.25], L)); x.fillRect(j2[0] - 2, j2[1] - 1, 4, 3);
    x.restore();
  }

  // ---------------------------------------------------------------- tower shadow on the ground
  function drawTowerShadow(E) {
    const s = E.sun; if (E.sunI < 0.02 || s[1] <= 0.02) return;
    const topK = Math.max(coreTopK(E.t), slabTopK(E.t));
    if (topK < 0) return;
    let Htop = (BASE.y - floorY(Math.min(topK, NFL))) / pxPerM;
    if (E.t > 16.9) Htop += sstep(16.9, 18.6, E.t) * 22;   // crown adds height
    const hx = -s[0], hz = -s[2], hl = Math.hypot(hx, hz), tl = s[1] / Math.hypot(s[0], s[2]);
    const len = Htop / tl;
    const left = [], right = [];
    const n = 24;
    for (let i = 0; i <= n; i++) {
      const f = i / n, d = len * f;
      const X = XB + hx / hl * d, Z = ZB + hz / hl * d;
      if (Z < 30) break;
      const hgt = Htop * f, yy = BASE.y - hgt * pxPerM;
      const halfM = prof(yy).a / pxPerM * 0.95;
      const px = -hz / hl, pz = hx / hl;
      const a = project(X + px * halfM, -HC, Z + pz * halfM), b = project(X - px * halfM, -HC, Z - pz * halfM);
      left.push(a); right.push(b);
    }
    if (left.length < 2) return;
    const x = out; x.save();
    x.beginPath(); x.rect(0, 655, SW, SH - 655); x.clip();
    x.globalCompositeOperation = 'multiply';
    x.fillStyle = css(mix3([1, 1, 1], [0.45, 0.5, 0.62], 0.85 * E.sunI * (1 - E.n)));
    x.filter = 'blur(2px)';
    x.beginPath(); left.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); for (let i = right.length - 1; i >= 0; i--) x.lineTo(right[i].x, right[i].y); x.closePath(); x.fill();
    x.restore(); x.filter = 'none';
  }

  // ---------------------------------------------------------------- structure: core, slabs, columns
  const lambert = (E, n) => Math.max(0, n[0] * E.sun[0] + n[1] * E.sun[1] + n[2] * E.sun[2]);
  function lightRGB(E, base, n, lampAmt = 0.35) {
    const l = lambert(E, n);
    const c = add3(scl3(E.sunCol, l), E.amb);
    return add3(mul3(base, c), scl3([0.6, 0.45, 0.28], E.lamps * lampAmt * base[0]));
  }
  function drawStructure(E) {
    const t = E.t, x = out;
    const kCore = coreTopK(t), kSlab = slabTopK(t);
    if (kCore < -0.3) return;
    const concrete = [0.72, 0.71, 0.68], steel = [0.32, 0.36, 0.42];
    // core: two faces of a square core turned 45 degrees
    const yTop = kCore >= 0 ? floorY(Math.min(kCore, NFL + 0.6)) : BASE.y;
    const lc = css(lightRGB(E, concrete, [-0.7, 0, -0.7], 1.3)), rc = css(lightRGB(E, concrete, [0.7, 0, -0.7], 1.3));
    const coreHidden = sstep(16.0, 17.5, t);     // fully clad by then
    if (coreHidden < 1) {
      x.save(); x.globalAlpha = 1 - coreHidden;
      for (let y = BASE.y + 4; y > yTop; y -= 3) {
        const p = prof(y), w = Math.max(16, p.a * 0.27);
        x.fillStyle = lc; x.fillRect(p.c - w, y - 3.2, w, 3.4);
        x.fillStyle = rc; x.fillRect(p.c, y - 3.2, w, 3.4);
      }
      // climbing formwork on top of the core
      if (kCore < NFL + 0.5) {
        const p = prof(yTop), w = Math.max(20, p.a * 0.38);
        x.fillStyle = css(lightRGB(E, [0.85, 0.65, 0.12], [0, 0, -1])); x.fillRect(p.c - w, yTop - 16, 2 * w, 16);
        x.fillStyle = css(lightRGB(E, [0.6, 0.15, 0.1], [0, 0, -1])); x.fillRect(p.c - w, yTop - 16, 2 * w, 3);
        x.strokeStyle = 'rgba(30,30,30,0.6)'; x.lineWidth = 0.6;
        for (let i = 1; i < 6; i++) { x.beginPath(); x.moveTo(p.c - w + i * w / 3, yTop - 16); x.lineTo(p.c - w + i * w / 3, yTop); x.stroke(); }
      }
      x.restore();
    }
    if (kSlab < 0) return;
    // slabs and columns, drawn from the floor farthest from the horizon towards it
    const built = [];
    for (let k = 0; k <= Math.min(NFL, Math.floor(kSlab)); k++) built.push(k);
    built.sort((a, b) => Math.abs(yC[b] - YH) - Math.abs(yC[a] - YH));
    const hideSlab = (k) => {      // once glass on a floor is complete the skin hides the frame
      const done = glassStart(Math.min(k + 1, NFL - 1)) + 0.5;
      return sstep(done, done + 0.6, t);
    };
    const NCOL = 16;
    for (const k of built) {
      const hidden = hideSlab(k); if (hidden >= 1) continue;
      const y = yC[k], e = ell(y);
      const grow = clamp((kSlab - k) * 3);
      x.save(); x.globalAlpha = (1 - hidden) * (0.25 + 0.75 * grow);
      // slab surface (top seen from above / soffit seen from below)
      const top = y > YH;
      x.fillStyle = css(top ? lightRGB(E, concrete, [0, 1, 0], 1.2) : add3(lightRGB(E, scl3(concrete, 0.85), [0, 0, -1], 1.4), scl3(E.amb, 0.25)), top ? 1 : 0.8);
      x.beginPath(); x.ellipse(e.c, y, e.a * (0.96 + 0.04 * grow), Math.max(0.8, Math.abs(e.b)), 0, 0, 7); x.fill();
      // columns to the floor above
      if (k < NFL && kSlab > k + 0.15) {
        const k2 = k + 1, e2 = ell(yC[k2]);
        const h = clamp((kSlab - k) / 1.0);
        for (let j = 0; j < NCOL; j++) {
          const th = (j + 0.5) / NCOL * Math.PI * 2, sn = Math.sin(th), cs = Math.cos(th);
          if (cs < -0.1) continue;   // back columns hidden behind the core region
          const x0 = e.c + e.a * sn * 0.97, y0 = y + e.b * cs, x1 = e2.c + e2.a * sn * 0.97, y1 = yC[k2] + e2.b * cs;
          x.strokeStyle = css(lightRGB(E, steel, [sn, 0, -cs], 1.4)); x.lineWidth = 1.5;
          x.beginPath(); x.moveTo(x0, y0); x.lineTo(lerp(x0, x1, h), lerp(y0, y1, h)); x.stroke();
          if (j % 4 === 1 && h >= 1) { x.lineWidth = 0.7; x.beginPath(); x.moveTo(x0, y0); x.lineTo(e2.c + e2.a * Math.sin(th + 0.39) * 0.97, yC[k2] + e2.b * Math.cos(th + 0.39)); x.stroke(); }
        }
      }
      // slab edge (front half), slightly thicker
      x.strokeStyle = css(lightRGB(E, scl3(concrete, 0.9), [0, 0, -1], 1.6)); x.lineWidth = 2.1;
      x.beginPath(); x.ellipse(e.c, y + 0.8, e.a, Math.max(0.6, Math.abs(e.b)), 0, top ? 0 : Math.PI, top ? Math.PI : 2 * Math.PI); x.stroke();
      // temporary lighting strings at night
      if (E.lamps > 0.02 && hidden < 0.5) {
        x.globalCompositeOperation = 'lighter';
        for (let j = 0; j < 12; j++) {
          const th = -Math.PI / 2 + (j + 0.5) / 12 * Math.PI, xx = e.c + e.a * Math.sin(th) * 0.9, yy = y + e.b * Math.cos(th) * 0.9 - 4;
          x.fillStyle = `rgba(255,220,160,${0.85 * E.lamps})`; x.fillRect(xx - 0.8, yy - 0.8, 1.6, 1.6);
        }
        x.globalCompositeOperation = 'source-over';
      }
      x.restore();
    }
    // orange edge-protection screens around the top working floors
    const ks = Math.min(kSlab, NFL);
    if (t < 14.2 && ks > 1) {
      const y0 = floorY(ks + 0.1), y1 = floorY(Math.max(0, ks - 1.1));
      x.save(); x.globalAlpha = 0.62 * (1 - sstep(13.6, 14.2, t));
      for (let y = y1; y > y0; y -= 1.5) {
        const p = prof(y), e = ell(y);
        x.fillStyle = css(lightRGB(E, [0.78, 0.4, 0.14], [-0.4, 0, -0.9]));
        x.fillRect(p.c - p.a * 0.99, y - 1.5 + e.b, p.a * 1.98, 1.6);
      }
      x.restore();
    }
  }

  // ---------------------------------------------------------------- tower skin (glass + petals), per pixel
  function drawTowerSkin(E) {
    const t = E.t;
    if (t < glassStart(0) - 0.05 && t < 11.9) return;
    // panel and window state
    for (let k = 0; k < NFL; k++) for (let j = 0; j < NSEC; j++) {
      const i = k * NSEC + j, ti = panelT(k, j);
      instG[i] = clamp((t - ti) / 0.12);
      const on = 19.0 + wJit[i] * 1.8 + (k / NFL) * 0.25;
      winOn[i] = clamp((t - on) / 0.12) * (wJit[(i * 7) % wJit.length] < 0.93 ? 1 : 0.15);
    }
    for (const s of SEC) { const ts = secTime[s.id]; secInst[s.id] = clamp((t - ts) / 0.18); secFlash[s.id] = clamp(1 - (t - ts) / 0.7) * (t >= ts ? 1 : 0); }
    const n = E.n, s = E.sun;
    const up = sstep(19.6, 20.5, t);                 // petal floodlights
    const skyRefl = mix3(mix3([0.50, 0.63, 0.80], [0.92, 0.66, 0.48], E.gold), [0.20, 0.22, 0.36], sstep(0, -6, E.el));
    const spand = add3(scl3(E.amb, 0.42), scl3(E.sunCol, 0.10));
    const glassDeep = mix3([0.16, 0.22, 0.30], [0.10, 0.11, 0.18], sstep(0, -6, E.el));
    const ivory = [0.94, 0.91, 0.85];
    const d = towImg.data;
    for (let py = 0, i4 = 0; py < TH; py++) {
      for (let px = 0; px < TW; px++, i4 += 4) {
        const alphaT = xP[i4 + 3] / 255;
        if (alphaT <= 0) { d[i4 + 3] = 0; continue; }
        const floor = mP[i4], sector = mP[i4 + 1], sec = mP[i4 + 2];
        let r = 0, g = 0, b = 0, a = 0;
        // glass
        if (floor !== 255 && sector !== 255) {
          const gi = floor * NSEC + sector, ins = instG[gi];
          if (ins > 0) {
            const nx = xP[i4 + 2] / 127.5 - 1, cz = Math.sqrt(Math.max(0, 1 - nx * nx));
            const st = xP[i4 + 1] / 255;
            const fres = 0.25 + 0.75 * Math.pow(1 - cz, 3);
            const vert = clamp((py + TY0 - 120) / 560);            // upper glass reflects brighter sky
            const refl = mix3(glassDeep, skyRefl, clamp(0.35 + 0.45 * fres + 0.25 * (1 - vert)));
            const rv = mix3(refl, spand, 1 - sstep(0.30, 0.60, st));
            const rx = 2 * cz * nx, rz = 1 - 2 * cz * cz;          // reflected view ray
            const spec = Math.pow(Math.max(0, rx * s[0] + rz * s[2] + 0.12 * s[1]), 40) * E.sunI * 2.2;
            let dr = rv[0] + spec * E.sunCol[0], dg = rv[1] + spec * E.sunCol[1], db = rv[2] + spec * E.sunCol[2];
            const gr = gP[i4] / 255, gg = gP[i4 + 1] / 255, gb = gP[i4 + 2] / 255;
            const offR = gr * 0.12 + 0.02, offG = gg * 0.12 + 0.025, offB = gb * 0.14 + 0.05;
            const w = winOn[gi];
            r = lerp(dr, offR, n) + w * (gr - offR) * (0.45 + 0.55 * n);
            g = lerp(dg, offG, n) + w * (gg - offG) * (0.45 + 0.55 * n);
            b = lerp(db, offB, n) + w * (gb - offB) * (0.45 + 0.55 * n);
            if (ins < 1) { r += 0.15 * (1 - ins); g += 0.18 * (1 - ins); b += 0.22 * (1 - ins); }
            a = ins;
          }
        }
        // petals
        if (sec > 0) {
          const ins = secInst[sec];
          if (ins > 0) {
            const nx = xP[i4 + 2] / 127.5 - 1, cz = Math.sqrt(Math.max(0, 1 - nx * nx));
            const nn0 = nx * 0.85, nn1 = 0.38, nn2 = -cz * 0.85, nl = Math.hypot(nn0, nn1, nn2);
            const lam = Math.max(0, (nn0 * s[0] + nn1 * s[1] + nn2 * s[2]) / nl);
            const det = 0.78 + 0.44 * (xP[i4] / 255);
            const dr = ivory[0] * (E.amb[0] * 1.3 + E.sunCol[0] * lam) * det;
            const dg = ivory[1] * (E.amb[1] * 1.3 + E.sunCol[1] * lam) * det;
            const db = ivory[2] * (E.amb[2] * 1.3 + E.sunCol[2] * lam) * det;
            const pr = pP[i4] / 255, pg = pP[i4 + 1] / 255, pb = pP[i4 + 2] / 255;
            const oR = pr * 0.16 + 0.03, oG = pg * 0.16 + 0.035, oB = pb * 0.18 + 0.06;
            let rr = lerp(dr, oR, n) + up * (pr - oR) * (0.4 + 0.6 * n);
            let gg2 = lerp(dg, oG, n) + up * (pg - oG) * (0.4 + 0.6 * n);
            let bb = lerp(db, oB, n) + up * (pb - oB) * (0.4 + 0.6 * n);
            const f = secFlash[sec] * 0.35; rr += f; gg2 += f * 0.95; bb += f * 0.8;
            r = lerp(r, rr, ins); g = lerp(g, gg2, ins); b = lerp(b, bb, ins);
            a = a + (1 - a) * ins;
          }
        }
        d[i4] = clamp(r) * 255; d[i4 + 1] = clamp(g) * 255; d[i4 + 2] = clamp(b) * 255; d[i4 + 3] = a * alphaT * 255;
      }
    }
    towX.putImageData(towImg, 0, 0);
    out.drawImage(towC, TX0, TY0);
  }

  // steel armature of the three folds, erected just ahead of the ivory cladding
  function drawArmature(E) {
    const t = E.t; const sA = armatureS(t), s0 = cladS(t) + 4;
    if (sA <= s0 || t > 17.2) return;
    const x = out; x.save();
    x.strokeStyle = css(lightRGB(E, [0.3, 0.33, 0.38], [0, 0, -1], 0.5)); x.lineWidth = 1.6; x.lineCap = 'round';
    const at = (sp) => { let i = 1; while (i < spineLen.length - 1 && spineLen[i] < sp) i++; const f = clamp((sp - spineLen[i - 1]) / (spineLen[i] - spineLen[i - 1])); return [lerp(G.spine[i - 1][0], G.spine[i][0], f), lerp(G.spine[i - 1][1], G.spine[i][1], f), i]; };
    x.beginPath(); const p0 = at(s0); x.moveTo(p0[0], p0[1]);
    for (let sp = s0 + 3; sp < sA; sp += 3) { const q = at(sp); x.lineTo(q[0], q[1]); }
    const pe = at(sA); x.lineTo(pe[0], pe[1]);
    x.stroke();
    // ribs across the armature every ~14 px
    x.lineWidth = 0.8;
    for (let sPos = s0 + 6; sPos < sA; sPos += 14) {
      let i = 1; while (i < spineLen.length - 1 && spineLen[i] < sPos) i++;
      const f = (sPos - spineLen[i - 1]) / (spineLen[i] - spineLen[i - 1]);
      const px = lerp(G.spine[i - 1][0], G.spine[i][0], f), py = lerp(G.spine[i - 1][1], G.spine[i][1], f);
      const dx = G.spine[i][0] - G.spine[i - 1][0], dy = G.spine[i][1] - G.spine[i - 1][1], l = Math.hypot(dx, dy);
      x.beginPath(); x.moveTo(px - dy / l * 7, py + dx / l * 7); x.lineTo(px + dy / l * 7, py - dx / l * 7); x.stroke();
    }
    x.restore();
  }

  // ---------------------------------------------------------------- workers on the structure
  function drawWorkers(E) {
    const t = E.t, x = out; if (t > 18.5) return;
    const r = rng(5);
    const kS = slabTopK(t);
    for (let i = 0; i < 26; i++) {
      const seed = r(), sp = 0.2 + r() * 0.5, ph = r() * 10, onSlab = i < 14;
      let px, py;
      if (onSlab) {
        if (kS < 0.5) continue;
        const k = Math.max(0, Math.floor(kS) - (i % 3)), e = ell(yC[k]);
        const th = Math.sin(t * sp + ph) * 1.2; px = e.c + e.a * 0.85 * Math.sin(th); py = yC[k] + e.b * Math.cos(th) - 1;
      } else {
        if (t < 0.7 || t > 7.6 || i % 2) continue;
        px = 260 + seed * 560 + Math.sin(t * sp * 2 + ph) * 40; py = 732 + (i % 5) * 9 + Math.cos(t * sp * 1.4 + ph) * 6;
      }
      const hgt = personH(py) * (onSlab ? 0.55 : 0.85);
      const lit = add3(scl3(E.sunCol, 0.7), add3(E.amb, scl3([0.5, 0.4, 0.3], E.lamps)));
      x.fillStyle = css(mul3([1, 0.55, 0.1], lit)); x.fillRect(px - hgt * 0.13, py - hgt * 0.8, hgt * 0.26, hgt * 0.45);
      x.fillStyle = css(mul3([0.15, 0.15, 0.2], lit)); x.fillRect(px - hgt * 0.1, py - hgt * 0.35, hgt * 0.2, hgt * 0.35);
      x.fillStyle = css(mul3([0.95, 0.95, 0.9], lit)); x.fillRect(px - hgt * 0.09, py - hgt, hgt * 0.18, hgt * 0.18);
    }
    // welding sparks on the top floors at night
    if (E.lamps > 0.1 && kS > 1) {
      x.save(); x.globalCompositeOperation = 'lighter';
      const rr = rng(Math.floor(t * 24));
      for (let i = 0; i < 4; i++) {
        if (rr() < 0.4) continue;
        const k = Math.floor(kS), e = ell(yC[k]), th = (rr() - 0.5) * 2.4, sx = e.c + e.a * Math.sin(th), sy = yC[k] + e.b * Math.cos(th) - 2;
        const g = x.createRadialGradient(sx, sy, 0, sx, sy, 7); g.addColorStop(0, 'rgba(200,230,255,0.95)'); g.addColorStop(1, 'rgba(120,170,255,0)');
        x.fillStyle = g; x.fillRect(sx - 7, sy - 7, 14, 14);
      }
      x.restore();
    }
  }

  // ---------------------------------------------------------------- cranes
  function liftState(cr, t) {
    for (const j of cr.lifts) {
      const s = j.t - LIFT_UP, e = j.t + LIFT_BACK;
      if (t < s || t > e) continue;
      const top = craneTop(cr, t) + 18;
      const carryY = Math.max(top + 10, Math.min(j.y - 26, cr.yard.y - 40));
      if (t <= j.t) {
        const u = (t - s) / LIFT_UP;
        let hx, hy;
        if (u < 0.3) { const f = sstep(0, 0.3, u); hx = cr.yard.x; hy = lerp(cr.yard.y, carryY, f); }
        else if (u < 0.72) { const f = sstep(0.3, 0.72, u); hx = lerp(cr.yard.x, j.x, f); hy = carryY; }
        else { const f = sstep(0.72, 1, u); hx = j.x; hy = lerp(carryY, j.y, f); }
        return { hx, hy, load: j.load, job: j };
      } else {
        const f = sstep(0, 1, (t - j.t) / LIFT_BACK);
        return { hx: lerp(j.x, cr.yard.x, f), hy: lerp(j.y, cr.yard.y - 60, Math.sqrt(f)), load: null, job: j };
      }
    }
    return { hx: cr.yard.x, hy: cr.yard.y - 60 + Math.sin(t * 2) * 2, load: null };
  }
  function drawCrane(cr, E) {
    const t = E.t;
    const arr = clamp((t - cr.arrive[0]) / (cr.arrive[1] - cr.arrive[0]));
    if (arr <= 0) return;
    const gone = clamp((t - cr.leave[0]) / (cr.leave[1] - cr.leave[0]));
    if (gone >= 1) return;
    const x = out;
    const top = craneTop(cr, t);
    const H = cr.by - top;
    // mast assembled bottom-up on arrival, dismantled top-down on departure
    const mastFrac = Math.min(sstep(0, 0.75, arr), 1 - sstep(0.3, 1, gone));
    const mastTop = cr.by - H * mastFrac;
    const yel = [0.92, 0.72, 0.1];
    const lit = (n) => lightRGB(E, yel, n, 0.6);
    const mw = 6.5;
    const colL = css(lit([-0.7, 0, -0.7])), colR = css(lit([0.7, 0, -0.7]));
    x.save();
    x.lineWidth = 1.1;
    x.strokeStyle = colL; x.beginPath(); x.moveTo(cr.bx - mw / 2, cr.by); x.lineTo(cr.bx - mw / 2, mastTop); x.stroke();
    x.strokeStyle = colR; x.beginPath(); x.moveTo(cr.bx + mw / 2, cr.by); x.lineTo(cr.bx + mw / 2, mastTop); x.stroke();
    x.lineWidth = 0.6; x.strokeStyle = colL; x.beginPath();
    for (let y = cr.by, i = 0; y > mastTop + 1; y -= mw, i++) { const y2 = Math.max(mastTop, y - mw); x.moveTo(cr.bx + (i % 2 ? mw / 2 : -mw / 2), y); x.lineTo(cr.bx + (i % 2 ? -mw / 2 : mw / 2), y2); x.moveTo(cr.bx - mw / 2, y2); x.lineTo(cr.bx + mw / 2, y2); }
    x.stroke();
    // base
    x.fillStyle = css(lightRGB(E, [0.5, 0.5, 0.5], [0, 1, 0])); x.fillRect(cr.bx - 10, cr.by - 2, 20, 4);
    const headOn = sstep(0.7, 1, arr) * (1 - sstep(0, 0.3, gone));
    if (headOn > 0) {
      const ls = liftState(cr, t);
      // jib direction from the hook position
      const dx = ls.hx - cr.bx, sgn = dx === 0 ? cr.side : Math.sign(dx);
      const cosA = clamp(Math.abs(dx) / (cr.L * 0.92), 0.18, 1);
      const sinA = -Math.sqrt(1 - cosA * cosA);       // jib swings towards the camera
      const swingIn = 1 - sstep(0.7, 1, arr) * 1;      // jib swings into place on arrival
      const Lp = cr.L * headOn;
      const jy = top;
      const tipX = cr.bx + sgn * cosA * Lp * (1 - Lp * sinA / FOC), tipY = jy + (YH - jy) * Lp * sinA / FOC;
      const ctX = cr.bx - sgn * cosA * cr.Lc * headOn, ctY = jy - (YH - jy) * cr.Lc * sinA / FOC * 0.5;
      // apex and pendants
      x.strokeStyle = colR; x.lineWidth = 1;
      x.beginPath(); x.moveTo(cr.bx - 2, jy); x.lineTo(cr.bx, jy - 16); x.lineTo(cr.bx + 2, jy); x.stroke();
      x.lineWidth = 0.6; x.beginPath(); x.moveTo(cr.bx, jy - 16); x.lineTo(lerp(cr.bx, tipX, 0.55), lerp(jy, tipY, 0.55) - 2); x.moveTo(cr.bx, jy - 16); x.lineTo(ctX, ctY - 1); x.stroke();
      // jib lattice (two chords + zigzag)
      x.strokeStyle = colL; x.lineWidth = 1.1;
      x.beginPath(); x.moveTo(cr.bx, jy); x.lineTo(tipX, tipY); x.moveTo(cr.bx, jy - 4); x.lineTo(tipX, tipY - 1.5); x.stroke();
      x.lineWidth = 0.5; x.beginPath();
      const segs = Math.max(4, Math.floor(Math.abs(tipX - cr.bx) / 6));
      for (let i = 0; i < segs; i++) { const f0 = i / segs, f1 = (i + 1) / segs; x.moveTo(lerp(cr.bx, tipX, f0), lerp(jy, tipY, f0) - (i % 2 ? 4 : 0)); x.lineTo(lerp(cr.bx, tipX, f1), lerp(jy, tipY, f1) - (i % 2 ? 0 : 4)); }
      x.stroke();
      // counter-jib with counterweights
      x.lineWidth = 1.2; x.strokeStyle = colR; x.beginPath(); x.moveTo(cr.bx, jy - 1); x.lineTo(ctX, ctY - 1); x.stroke();
      x.fillStyle = css(lightRGB(E, [0.55, 0.55, 0.52], [0, 0, -1])); x.fillRect(ctX - (ctX < cr.bx ? 0 : 9), ctY - 2, 9, 7);
      // cab
      x.fillStyle = css(lit([0, 0, -1])); x.fillRect(cr.bx + sgn * 3, jy + 1, sgn * 6, 5);
      x.fillStyle = css(mix3([0.2, 0.3, 0.4], [1, 0.85, 0.6], E.lamps)); x.fillRect(cr.bx + sgn * 4, jy + 2, sgn * 3, 2.5);
      // trolley, cable, hook, load
      const trolleyX = clamp(ls.hx, Math.min(cr.bx, tipX) + 3, Math.max(cr.bx, tipX) - 2);
      const f = (trolleyX - cr.bx) / (tipX - cr.bx || 1), trolleyY = lerp(jy, tipY, f);
      const hookY = Math.max(trolleyY + 6, ls.hy);
      x.strokeStyle = 'rgba(40,40,40,0.9)'; x.lineWidth = 0.6;
      x.beginPath(); x.moveTo(trolleyX - 0.8, trolleyY); x.lineTo(trolleyX - 0.8, hookY); x.moveTo(trolleyX + 0.8, trolleyY); x.lineTo(trolleyX + 0.8, hookY); x.stroke();
      x.fillStyle = css(lightRGB(E, [0.8, 0.2, 0.1], [0, 0, -1])); x.fillRect(trolleyX - 2.5, trolleyY - 1, 5, 3); x.fillRect(trolleyX - 1.8, hookY - 1, 3.6, 3);
      if (ls.load) drawLoad(x, ls.load, trolleyX, hookY + 2, E, ls.job);
      // aviation light on the jib tip (blinks at night)
      if (E.n > 0.2) {
        const on = (Math.floor(t * 3 + (cr.id === 'A' ? 0 : 1)) % 2) === 0;
        x.fillStyle = `rgba(255,40,30,${(on ? 1 : 0.25) * E.n})`; x.beginPath(); x.arc(tipX, tipY - 2, 1.6, 0, 7); x.fill();
        if (on) { const g = x.createRadialGradient(tipX, tipY - 2, 0, tipX, tipY - 2, 8); g.addColorStop(0, `rgba(255,40,30,${0.5 * E.n})`); g.addColorStop(1, 'rgba(255,40,30,0)'); x.fillStyle = g; x.fillRect(tipX - 8, tipY - 10, 16, 16); }
      }
      // flood lamps on the mast head
      if (E.lamps > 0) {
        x.globalCompositeOperation = 'lighter';
        const g = x.createRadialGradient(cr.bx, jy + 8, 0, cr.bx, jy + 8, 22); g.addColorStop(0, `rgba(255,235,200,${0.9 * E.lamps})`); g.addColorStop(1, 'rgba(255,220,170,0)');
        x.fillStyle = g; x.fillRect(cr.bx - 22, jy - 14, 44, 44);
        // light cone down onto the site
        const cone = x.createLinearGradient(cr.bx, jy, cr.bx, cr.by);
        cone.addColorStop(0, `rgba(255,225,180,${0.12 * E.lamps})`); cone.addColorStop(1, 'rgba(255,225,180,0)');
        x.fillStyle = cone; x.beginPath(); x.moveTo(cr.bx - 2, jy + 8); x.lineTo(cr.bx + 2, jy + 8); x.lineTo(cr.bx + 90, cr.by); x.lineTo(cr.bx - 90, cr.by); x.closePath(); x.fill();
        x.globalCompositeOperation = 'source-over';
      }
    }
    x.restore();
  }
  function drawLoad(x, load, hx, hy, E, job) {
    const L = (b, n = [0, 0, -1]) => css(lightRGB(E, b, n, 0.6));
    x.strokeStyle = 'rgba(30,30,30,0.8)'; x.lineWidth = 0.5;
    if (load === 'rebar') { x.beginPath(); x.moveTo(hx, hy); x.lineTo(hx - 7, hy + 5); x.moveTo(hx, hy); x.lineTo(hx + 7, hy + 5); x.stroke(); x.fillStyle = L([0.45, 0.3, 0.2]); x.fillRect(hx - 9, hy + 5, 18, 3); }
    else if (load === 'beam') { x.beginPath(); x.moveTo(hx, hy); x.lineTo(hx - 9, hy + 4); x.moveTo(hx, hy); x.lineTo(hx + 9, hy + 4); x.stroke(); x.fillStyle = L([0.62, 0.22, 0.14]); x.fillRect(hx - 14, hy + 4, 28, 2.4); }
    else if (load === 'glass') { x.beginPath(); x.moveTo(hx, hy); x.lineTo(hx - 5, hy + 4); x.moveTo(hx, hy); x.lineTo(hx + 5, hy + 4); x.stroke(); x.fillStyle = L([0.3, 0.3, 0.32]); x.fillRect(hx - 6, hy + 4, 12, 10); x.fillStyle = L([0.55, 0.72, 0.85]); x.fillRect(hx - 5, hy + 5, 10, 8); }
    else if (load === 'petal' || load === 'crown') {
      x.beginPath(); x.moveTo(hx, hy); x.lineTo(hx - 8, hy + 5); x.moveTo(hx, hy); x.lineTo(hx + 8, hy + 5); x.stroke();
      x.fillStyle = L([0.94, 0.91, 0.85], [0, 0.3, -0.95]);
      x.beginPath(); x.moveTo(hx - 14, hy + 6); x.quadraticCurveTo(hx, hy + 2, hx + 14, hy + 6); x.quadraticCurveTo(hx + 4, hy + 16, hx - 14, hy + 6); x.fill();
      x.strokeStyle = L([0.7, 0.68, 0.62]); x.lineWidth = 0.6; x.stroke();
    }
  }

  // ---------------------------------------------------------------- walkers
  function drawPerson(x, px, py, hgt, col, legPh, E, dir, alpha = 1) {
    const lit = add3(scl3(E.sunCol, 0.75), E.amb);
    const night = E.n;
    const skin = [0.8, 0.62, 0.5];
    const shade = (c) => css(mix3(mul3(c, lit), mul3(c, [0.32, 0.27, 0.22]), night * 0.7), alpha);
    // shadow on the ground (day)
    if (E.sunI > 0.05 && E.sun[1] > 0.03) {
      const tl = E.sun[1] / Math.hypot(E.sun[0], E.sun[2]);
      const sl = Math.min(3.5, 1 / tl) * hgt * 0.6;
      const sx = -E.sun[0], sz = -E.sun[2];
      x.fillStyle = `rgba(20,25,40,${0.28 * E.sunI * (1 - night) * alpha})`;
      x.beginPath(); x.ellipse(px + sx * sl * 0.5, py - sz * sl * 0.12, Math.max(1, Math.abs(sx) * sl * 0.5 + 1), Math.max(0.6, hgt * 0.06), 0, 0, 7); x.fill();
    }
    const sw = Math.sin(legPh) * hgt * 0.12;
    x.strokeStyle = shade([0.15, 0.15, 0.18]); x.lineWidth = Math.max(0.6, hgt * 0.085); x.lineCap = 'round';
    x.beginPath(); x.moveTo(px, py - hgt * 0.47); x.lineTo(px + sw, py); x.moveTo(px, py - hgt * 0.47); x.lineTo(px - sw, py); x.stroke();
    x.fillStyle = shade(col);
    x.beginPath(); x.roundRect ? x.roundRect(px - hgt * 0.12, py - hgt * 0.82, hgt * 0.24, hgt * 0.4, hgt * 0.06) : x.rect(px - hgt * 0.12, py - hgt * 0.82, hgt * 0.24, hgt * 0.4); x.fill();
    x.lineWidth = Math.max(0.5, hgt * 0.06); x.strokeStyle = shade(col);
    x.beginPath(); x.moveTo(px - hgt * 0.1, py - hgt * 0.78); x.lineTo(px - hgt * 0.1 - sw * 0.6, py - hgt * 0.5); x.moveTo(px + hgt * 0.1, py - hgt * 0.78); x.lineTo(px + hgt * 0.1 + sw * 0.6, py - hgt * 0.5); x.stroke();
    x.fillStyle = shade(skin); x.beginPath(); x.arc(px, py - hgt * 0.9, hgt * 0.085, 0, 7); x.fill();
    // warm rim light from the lamps at night
    if (night > 0.3) { x.fillStyle = `rgba(255,200,130,${0.35 * night * alpha})`; x.fillRect(px + hgt * 0.06, py - hgt * 0.82, Math.max(0.5, hgt * 0.05), hgt * 0.4); }
  }
  // the quay disappears behind the trees and the curved wall at its far end
  const QUAY_CLIP = [[930, 662], [1005, 662], [1000, 690], [1012, 726], [1046, 782], [1098, 848], [1168, 920], [1192, 941], [930, 941]];
  function drawWalkers(E) {
    const te = effT(E.t), x = out;
    x.save();
    x.beginPath(); QUAY_CLIP.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.closePath(); x.clip();
    const vis = [];
    for (const w of walkers) {
      const d = (te - w.t0) * w.speed; if (d < 0 || d > w.lane.len + 3) continue;
      const s = w.dir > 0 ? d - 2 : w.lane.len + 2 - d;
      const [px, py] = laneAt(w.lane, s);
      vis.push({ w, px, py, d });
    }
    vis.sort((a, b) => a.py - b.py);
    for (const { w, px, py, d } of vis) {
      const hgt = personH(py) * w.h / 1.72;
      // fade gently where the quay curves out of sight behind the trees
      const a = sstep(664, 676, py);
      drawPerson(x, px, py, hgt, w.col, d * 3.2 + w.phase, E, w.dir, a);
    }
    x.restore();
    // plaza walkers, once the steps are revealed
    const rev = sstep(19.4, 20.6, E.t);
    if (rev > 0) {
      x.save();
      const vp = [];
      for (const w of plazaWalkers) {
        const L = w.lane, span = L.len + 4;
        const d = ((((te - w.t0) * w.speed) % span) + span) % span;
        const s = w.dir > 0 ? d - 2 : L.len + 2 - d;
        if (s < 0 || s > L.len) continue;
        const [px, py] = laneAt(L, s);
        const edge = Math.min(sstep(0, 1.5, s), sstep(0, 1.5, L.len - s));
        vp.push({ w, px, py, d, a: rev * edge });
      }
      vp.sort((a, b) => a.py - b.py);
      for (const { w, px, py, d, a } of vp) drawPerson(x, px, py, personH(py) * w.h / 1.72, w.col, d * 3.2 + w.phase, E, w.dir, a);
      x.restore();
    }
  }

  // ---------------------------------------------------------------- additive lights and grade
  function drawLights(E) {
    const x = out;
    if (E.lamps > 0) {
      x.save(); x.globalCompositeOperation = 'lighter';
      for (const [lx, ly] of [[112, 690], [935, 676], [612, 866], [985, 880]]) {
        x.fillStyle = css([0.35, 0.33, 0.3]); x.fillRect(lx - 0.6, ly - 30, 1.2, 30);
        const g = x.createRadialGradient(lx, ly - 31, 0, lx, ly - 31, 26); g.addColorStop(0, `rgba(255,240,210,${E.lamps})`); g.addColorStop(0.2, `rgba(255,220,170,${0.45 * E.lamps})`); g.addColorStop(1, 'rgba(255,210,160,0)');
        x.fillStyle = g; x.fillRect(lx - 26, ly - 57, 52, 52);
      }
      x.restore();
    }
    // red aviation lights on the finished crown at night
    if (E.t > 19.6 && E.n > 0.3) {
      const on = (Math.floor(E.t * 1.5) % 2) === 0;
      x.save(); x.globalCompositeOperation = 'lighter';
      for (const [lx, ly] of [[812, 42], [400, 76]]) {
        const g = x.createRadialGradient(lx, ly, 0, lx, ly, 7); g.addColorStop(0, `rgba(255,50,40,${(on ? 0.9 : 0.3) * E.n})`); g.addColorStop(1, 'rgba(255,50,40,0)');
        x.fillStyle = g; x.fillRect(lx - 7, ly - 7, 14, 14);
      }
      x.restore();
    }
  }
  function drawGrade(E) {
    const x = out;
    const v = x.createRadialGradient(SW / 2, SH * 0.55, SH * 0.45, SW / 2, SH * 0.55, SW * 0.72);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, `rgba(0,0,0,${0.18 + 0.1 * E.n})`);
    x.fillStyle = v; x.fillRect(0, 0, SW, SH);
  }

  return { render, duration: FILM, env, debug: { cranes, secTime, SEC, BOATS } };
}
