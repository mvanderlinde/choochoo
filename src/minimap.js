import { Vector3 } from 'three';
import { naturalHeight, biomeWeights, WATER_Y } from './heights.js';

// A small round map in the bottom-right corner, turned so the train always points up. The circle's
// flat, and the map in it is tipped back as if you were looking along the ground ahead (a CSS
// perspective on the map's canvas, bigger than the circle so it fills it once it's tipped). It shows the
// track around the train (the way it's going in green, tunnels dashed, bridges red), stations, depots
// and grand bridges, the land underneath (water, and each biome's colour), so at a junction you can
// see what's down each way, and the train itself. Round its rim, the nearest places that are off the
// map (POI_COUNT of them) each sit on the rim in their direction: the farther away, the fainter.
// M toggles it (remembered between visits).
// Only track the train has come along or can still reach is drawn: a branch not taken drops off the
// map as soon as the train passes its junction (in the 3D world it stays until it's far away), as it's
// a dead end. Planned track (the default) has none, so all of it is drawn.
// AHEAD is kept small enough that the map never shows track being generated, or the end of the
// track that's been generated so far: rides measured with the map's shape put the nearest of those
// at about 820 m (on winding lowland track), so 700 m leaves a margin.
const AHEAD = 700;   // metres from the train to the top edge of the map
const TRAIN_Y = 0.57; // the train sits a bit below the middle of the map's canvas, so there's more to see ahead
const BG_N = 96;     // the land is sampled on a BG_N x BG_N grid...
const BG_SPAN = 2500; // ...this many metres across, centred near the train
const BG_MOVE = 230;  // re-sample once the train is this far from the grid's centre
const BG_BUDGET = 2.5; // ms per frame spent sampling the land
const STEP = 6;       // track polylines are sampled every STEP metres
const TILT = 42;      // degrees the map's tipped back...
const PERSP = 2.4;    // ...seen from this many circle-widths away
const MAP_K = 1.8;    // the map's canvas is this many times the circle's width (index.html)
const POI_COUNT = 10; // the nearest places off the map, round its rim...
const POI_NEAR = 500, POI_FAR = 2200; // ...full size and solid this near (m), half the size and faint this far
const POI_ALPHA = 0.15; // (how faint the farthest are)
// the train on the map: the engine, its tender and the coaches (as train.js has them), in map pixels
const CARS = [{ c: '#d8342c', top: '#26262b', len: 1.25 }, { c: '#2b2b30', len: 0.8 }, { c: '#2f7fd8' }, { c: '#f2b632' }, { c: '#3fae5a' }];

const BIOME_RGB = {
  meadow: [118, 178, 86], autumn: [196, 140, 64], winter: [226, 234, 242], christmas: [232, 238, 246],
  swamp: [108, 124, 78], rainforest: [56, 140, 62], mountain: [150, 144, 132], ocean: [222, 206, 150],
  quarry: [196, 176, 140],
};

export class Minimap {
  constructor(el, net, train, stations, depots, crossings) {
    this.el = el; this.net = net; this.train = train; this.stations = stations; this.depots = depots; this.crossings = crossings;
    // the map (tipped back) and, over it, the rim's icons (upright)
    this.mapEl = el.querySelector('.map'); this.rimEl = el.querySelector('.rim');
    this.ctx = this.mapEl.getContext('2d'); this.rimCtx = this.rimEl.getContext('2d');
    this.pois = []; this.poiAge = Infinity;
    this.lines = new WeakMap();
    this.bg = document.createElement('canvas');
    this.bg.width = this.bg.height = BG_N;
    this.bgCtx = this.bg.getContext('2d');
    this.bgReady = false;
    this.job = null;
    let on = true;
    try { on = localStorage.getItem('choochoo.minimap') !== 'off'; } catch { /* no storage */ }
    this.setVisible(on);
  }

  setVisible(on) {
    this.visible = on;
    this.el.style.display = on ? 'block' : 'none';
    try { localStorage.setItem('choochoo.minimap', on ? 'on' : 'off'); } catch { /* no storage */ }
  }
  toggle() { this.setVisible(!this.visible); }

  // The track's shape as a flat polyline (x, z pairs), worked out once per piece of track.
  line(e) {
    let l = this.lines.get(e);
    if (l) return l;
    const n = Math.max(2, Math.ceil(e.length / STEP) + 1), pts = new Float32Array(n * 2), v = new Vector3();
    for (let i = 0; i < n; i++) {
      e.pointAt((i / (n - 1)) * e.length, v);
      pts[i * 2] = v.x; pts[i * 2 + 1] = v.z;
    }
    l = { pts, n, step: e.length / (n - 1) };
    this.lines.set(e, l);
    return l;
  }

  pathOf(ctx, e, a = 0, b = e.length) {
    const { pts, n, step } = this.line(e);
    const i0 = Math.max(0, Math.floor(a / step)), i1 = Math.min(n - 1, Math.ceil(b / step));
    if (i1 <= i0) return;
    ctx.moveTo(pts[i0 * 2], pts[i0 * 2 + 1]);
    for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
  }

  // ---------- the land underneath, sampled a little at a time ----------
  updateBackground(px, pz) {
    if (!this.job && (!this.bgReady || Math.hypot(px - this.bgX, pz - this.bgZ) > BG_MOVE)) {
      this.job = { x: px, z: pz, img: this.bgCtx.createImageData(BG_N, BG_N), i: 0 };
    }
    const job = this.job;
    if (!job) return;
    const t0 = performance.now(), cell = BG_SPAN / BG_N, data = job.img.data;
    const x0 = job.x - BG_SPAN / 2, z0 = job.z - BG_SPAN / 2;
    while (job.i < BG_N * BG_N && performance.now() - t0 < BG_BUDGET) {
      for (let k = 0; k < 24 && job.i < BG_N * BG_N; k++, job.i++) {
        const gi = job.i % BG_N, gj = Math.floor(job.i / BG_N);
        const rgb = landColour(x0 + (gi + 0.5) * cell, z0 + (gj + 0.5) * cell);
        data.set(rgb, job.i * 4);
        data[job.i * 4 + 3] = 255;
      }
    }
    if (job.i >= BG_N * BG_N) {
      this.bgCtx.putImageData(job.img, 0, 0);
      this.bgX = job.x; this.bgZ = job.z; this.bgReady = true;
      this.job = null;
    }
  }

  update() {
    if (!this.visible) return;
    const el = this.mapEl, dpr = Math.min(devicePixelRatio, 2);
    const S = el.clientWidth, D = S / MAP_K; // (the map's canvas, and the circle it's seen through)
    if (!S) return;
    if (el.width !== Math.round(S * dpr)) {
      el.width = el.height = Math.round(S * dpr);
      el.style.transform = `perspective(${Math.round(PERSP * D)}px) rotateX(${TILT}deg)`;
    }
    // (where a point on the map's canvas is seen, from the circle's middle, once it's tipped back: as
    // the CSS transform does it)
    const Pp = Math.round(PERSP * D), sinT = Math.sin(TILT * Math.PI / 180), cosT = Math.cos(TILT * Math.PI / 180);
    const seen = (sx, sy) => { const u = sx - S / 2, v = sy - S / 2, k = Pp / (Pp - v * sinT); return [u * k, v * cosT * k]; };
    const loco = this.train.loco.group, P = loco.position;
    this.updateBackground(P.x, P.z);

    // world (x, z) -> screen: forward is up, the train's right is to the right
    // (the engine's local +z, rotated by its quaternion, flattened)
    const q = loco.quaternion, qx = 2 * (q.x * q.z + q.w * q.y), qz = 1 - 2 * (q.x * q.x + q.y * q.y);
    const fl = Math.hypot(qx, qz) || 1, Fx = qx / fl, Fz = qz / fl;
    const Rx = -Fz, Rz = Fx; // same as rightOf() in structures.js
    const cx = S / 2, cy = S * TRAIN_Y, s = (cy - S * 0.04) / AHEAD; // (AHEAD: to about the top of the circle)
    const a = s * Rx, c = s * Rz, b = -s * Fx, d = -s * Fz;
    const ex = cx - (a * P.x + c * P.z), ey = cy - (b * P.x + d * P.z);
    const toScreen = (x, z) => [a * x + c * z + ex, b * x + d * z + ey];
    const reach = (S * (1 - TRAIN_Y) + S / 2) / s; // the farthest the map can see from the train (m)

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.fillStyle = '#8fbf6a';
    ctx.fillRect(0, 0, S, S);
    ctx.setTransform(a * dpr, b * dpr, c * dpr, d * dpr, ex * dpr, ey * dpr);
    if (this.bgReady) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.bg, this.bgX - BG_SPAN / 2, this.bgZ - BG_SPAN / 2, BG_SPAN, BG_SPAN);
    }

    // highways under the grand bridges (the rivers are in the land underneath)
    for (const cr of this.crossings?.list ?? []) {
      if (cr.river) continue;
      const a = cr.at(-cr.L1, 0, 0), b = cr.at(cr.L2, 0, 0);
      ctx.beginPath(); ctx.moveTo(a.x, a.z); ctx.lineTo(b.x, b.z);
      ctx.setLineDash([]); ctx.lineCap = 'butt';
      ctx.strokeStyle = '#6d7077'; ctx.lineWidth = 30; ctx.stroke();
      ctx.strokeStyle = '#f2f2f2'; ctx.lineWidth = 3 / s; ctx.setLineDash([16 / s, 12 / s]); ctx.stroke();
    }
    ctx.setLineDash([]);

    // the track: what's behind us and every way we can still go, then the way we're going on top
    // (planned track has no dead ends, so it's all shown: every piece built round the train)
    const shown = new Set([...this.train.history, this.train.edge]), stack = [this.train.edge.to];
    if (this.net.pieces) for (const [a] of this.net.pieces.values()) shown.add(a);
    else while (stack.length) for (const e of stack.pop().outs) if (!shown.has(e)) { shown.add(e); stack.push(e.to); }
    const near = [];
    for (const e of shown) if (Math.hypot(e.mid.x - P.x, e.mid.z - P.z) < reach + e.length / 2) near.push(e);
    const px = 1 / s; // one screen pixel, in metres
    const stroke = (style, w, dash) => { ctx.strokeStyle = style; ctx.lineWidth = w * px; ctx.setLineDash(dash ? dash.map((x) => x * px) : []); ctx.stroke(); };
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath(); for (const e of near) this.pathOf(ctx, e);
    stroke('rgba(255,255,255,0.85)', 6);
    stroke('#5b4636', 3);

    const route = this.train.routeAhead(reach + 50);
    ctx.beginPath();
    for (const { edge, start } of route) this.pathOf(ctx, edge, Math.max(0, -start));
    stroke('#ffffff', 8);
    stroke('#2fbf4a', 4.5);

    // tunnels and bridges
    for (const e of near) for (const sp of e.spans ?? []) {
      ctx.beginPath(); this.pathOf(ctx, e, sp.a, sp.b);
      if (sp.type === 'tunnel') stroke('#2a2a2a', 4.5, [5, 4]);
      else stroke('#d23a2a', 4.5);
    }

    // stations, depots and the train itself, drawn upright in screen space
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.setLineDash([]);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(D * 0.1)}px system-ui, sans-serif`;
    const icon = (x, z, ch) => {
      const [sx, sy] = toScreen(x, z);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath(); ctx.arc(sx, sy, D * 0.065, 0, Math.PI * 2); ctx.fill();
      ctx.fillText(ch, sx, sy + 1);
    };
    // (places on the map are drawn on it; the nearest of the rest go round the rim)
    const pois = this.places(P, shown), rim = [];
    for (const p of pois) {
      const [dx, dy] = seen(...toScreen(p.x, p.z)), r = Math.hypot(dx, dy);
      if (r <= D / 2 - 6) icon(p.x, p.z, p.icon);
      else if (rim.length < POI_COUNT) rim.push({ ...p, ang: Math.atan2(dy, dx), d: Math.hypot(p.x - P.x, p.z - P.z) });
    }

    this.drawTrain(ctx, toScreen, s, D);
    ctx.restore();
    this.drawRim(rim, D, dpr);
  }

  // Every place to show (stations, depots and grand bridges), nearest first. From the plan (built or
  // not, a few km round the train), worked out again now and then; on grown track, what's built.
  places(P, shown) {
    if (++this.poiAge > 20 || !this.pois.length) {
      this.poiAge = 0;
      const out = [];
      if (this.net.lineById) {
        for (const l of this.net.lineById.values()) {
          if (l.station) out.push({ x: l.station.x, z: l.station.z, icon: stationIcon(l.station.x, l.station.z, l.station) });
          if (l.depot) out.push({ x: l.depot.x, z: l.depot.z, icon: '🫧' });
          if (l.grand) out.push({ x: l.grand.x, z: l.grand.z, icon: l.grand.kind === 'river' ? '🚢' : '🌉' });
        }
      } else {
        for (const dp of this.depots.list) if (shown.has(dp.edge)) out.push({ x: dp.p.x, z: dp.p.z, icon: '🫧' });
        for (const st of this.stations.list) if (shown.has(st.edge)) out.push({ x: st.trackPos.x, z: st.trackPos.z, icon: stationIcon(st.trackPos.x, st.trackPos.z, null) });
        for (const cr of this.crossings?.list ?? []) if (shown.has(cr.edge)) out.push({ x: cr.c.x, z: cr.c.z, icon: cr.river ? '🚢' : '🌉' });
      }
      this.pois = out;
    }
    return this.pois.sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z));
  }

  // The train, on the track behind the engine's front: each car a little block (bigger than it really
  // is, so it's easy to see), its side showing below it as the map's tipped back.
  drawTrain(ctx, toScreen, s, D) {
    const L = D * 0.062, gap = D * 0.022, W = D * 0.05, side = D * 0.022, v = new Vector3(), w = new Vector3();
    const cars = [];
    let o = 0; // (map pixels back from the front of the engine)
    for (const car of CARS) {
      const len = L * (car.len ?? 1);
      const a = this.train.pointAt(-o / s, v), [x0, y0] = toScreen(a.x, a.z);
      const b = this.train.pointAt(-(o + len) / s, w), [x1, y1] = toScreen(b.x, b.z);
      const ang = Math.atan2(y0 - y1, x0 - x1);
      cars.push({ car, len, x: (x0 + x1) / 2, y: (y0 + y1) / 2, ang });
      o += len + gap;
    }
    const block = (c, dy, fill, shade) => {
      ctx.save(); ctx.translate(c.x, c.y + dy); ctx.rotate(c.ang);
      ctx.beginPath(); ctx.roundRect(-c.len / 2, -W / 2, c.len, W, W * 0.3);
      ctx.fillStyle = fill; ctx.fill();
      if (!shade) { ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke(); }
      ctx.restore();
    };
    for (const c of cars.reverse()) { // (from the back, so the engine's on top)
      block(c, side * 0.9, 'rgba(0,0,0,0.25)', true); // shadow
      block(c, side * 0.55, shadeOf(c.car.c), true);  // side
      block(c, 0, c.car.c);                           // roof
      if (c.car.top) { // the engine: its black cab at the back and chimney at the front
        ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.ang); ctx.fillStyle = c.car.top;
        ctx.beginPath(); ctx.roundRect(-c.len / 2, -W / 2, c.len * 0.38, W, W * 0.3); ctx.fill();
        ctx.beginPath(); ctx.arc(c.len * 0.3, 0, W * 0.2, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }
  }

  // The rim: each place off the map, upright on the circle in the direction it's seen in.
  drawRim(rim, D, dpr) {
    const el = this.rimEl, CW = el.clientWidth, CH = el.clientHeight;
    if (el.width !== Math.round(CW * dpr) || el.height !== Math.round(CH * dpr)) { el.width = Math.round(CW * dpr); el.height = Math.round(CH * dpr); }
    const ctx = this.rimCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, CW, CH);
    // (each the nearer it is, the bigger and more solid)
    const R = D / 2, rIcon = Math.max(8, D * 0.06);
    for (const p of rim) { p.far = Math.min(1, Math.max(0, (p.d - POI_NEAR) / (POI_FAR - POI_NEAR))); p.r = rIcon * (1 - 0.5 * p.far); }
    // (spread out any that would overlap)
    rim.sort((a, b) => a.ang - b.ang);
    for (let it = 0; it < 12; it++) {
      for (let i = 0; i < rim.length && rim.length > 1; i++) {
        const a = rim[i], b = rim[(i + 1) % rim.length];
        let gapA = b.ang - a.ang; if (i === rim.length - 1) gapA += Math.PI * 2;
        const sep = (1.1 * (a.r + b.r)) / R;
        if (gapA < sep) { const push = (sep - gapA) / 2; a.ang -= push; b.ang += push; }
      }
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // (the faintest first, so the nearer ones are on top)
    for (const p of [...rim].sort((a, b) => b.d - a.d)) {
      const x = CW / 2 + Math.cos(p.ang) * R, y = CH / 2 + Math.sin(p.ang) * R;
      ctx.globalAlpha = 1 - (1 - POI_ALPHA) * p.far;
      ctx.font = `${Math.round(p.r * 1.25)}px system-ui, sans-serif`;
      ctx.beginPath(); ctx.arc(x, y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
      ctx.lineWidth = 1.5 * (1 - 0.5 * p.far); ctx.strokeStyle = '#2b2f36'; ctx.stroke();
      ctx.fillStyle = '#000'; ctx.fillText(p.icon, x, y + 1);
    }
    ctx.globalAlpha = 1;
  }
}

// A station's icon: the country it's in (or what kind of place it is).
const BIOME_ICON = { meadow: '🌼', autumn: '🍂', winter: '⛄', christmas: '🎅', swamp: '🐸', rainforest: '🌴', mountain: '⛰️', ocean: '🏖️', quarry: '⛏️' };
function stationIcon(x, z, planned) {
  const w = biomeWeights(x, z).w;
  let top = 'meadow', best = -1;
  for (const k in w) if (w[k] > best) { best = w[k]; top = k; }
  if (top === 'quarry' || top === 'christmas') return BIOME_ICON[top];
  if (planned?.lift) return '⛷️';    // a ski village
  if (planned?.town) return '⛰️';    // a mountain village
  return BIOME_ICON[top] ?? '🚉';
}
const shadeOf = (hex) => {
  const n = parseInt(hex.slice(1), 16), f = 0.62;
  return `rgb(${((n >> 16) & 255) * f | 0},${((n >> 8) & 255) * f | 0},${(n & 255) * f | 0})`;
};


// What colour the land is at (x, z): water, or the biome's colour, lighter higher up (and snowy on
// the mountain tops).
function landColour(x, z) {
  const h = naturalHeight(x, z), bw = biomeWeights(x, z).w;
  const cold = (bw.winter ?? 0) + (bw.christmas ?? 0);
  if (h < WATER_Y) {
    const deep = Math.min(1, (WATER_Y - h) / 10);
    return cold > 0.5 ? [205, 228, 244] : [96 - 40 * deep, 160 - 50 * deep, 222 - 30 * deep];
  }
  let r = 0, g = 0, b = 0;
  for (const k in bw) { const c = BIOME_RGB[k]; r += c[0] * bw[k]; g += c[1] * bw[k]; b += c[2] * bw[k]; }
  const lift = Math.min(1, Math.max(0, (h - 5) / 60));
  const shade = 0.86 + 0.24 * lift;
  const snow = Math.min(1, Math.max(0, (h - 245) / 40)) * (bw.mountain ?? 0);
  const mixc = (v) => Math.min(255, v * shade * (1 - snow) + 245 * snow);
  return [mixc(r), mixc(g), mixc(b)];
}
