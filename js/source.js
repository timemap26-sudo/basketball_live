import { J, clamp } from './logic/geometry.js';
import { pose, shotMove, MOVES, MOVE_TIME, SHOT_TIME } from './logic/moves.js';
import { drawFigure, paintCourt, C } from './draw.js';

const base = new URL('..', import.meta.url).href;
const FILES = { wasm: ['vendor/mediapipe/wasm/vision_wasm_internal.wasm', 9574032], model: ['models/pose_landmarker_lite.task', 5777746] };
let loading = null, onProgress = null, remake = null;

async function bytes([path, size], got) {
  const res = await fetch(base + path);
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  if (!res.body?.getReader) { const b = new Uint8Array(await res.arrayBuffer()); got(size); return b; }
  const out = [], r = res.body.getReader();
  for (;;) { const { done, value } = await r.read(); if (done) break; out.push(value); got(value.length); }
  return new Uint8Array(await new Blob(out).arrayBuffer());
}

/** Loads the pose model once per visit. progress(0..1) reports real bytes. */
export function loadPose(progress) {
  onProgress = progress;
  loading ??= (async () => {
    const total = FILES.wasm[1] + FILES.model[1];
    let n = 0;
    const got = (k) => { n += k; onProgress?.(Math.min(1, n / total)); };
    const [{ PoseLandmarker }, wasm, model] = await Promise.all([
      import('../vendor/mediapipe/vision_bundle.mjs'), bytes(FILES.wasm, got), bytes(FILES.model, got)]);
    const fileset = {
      wasmLoaderPath: base + 'vendor/mediapipe/wasm/vision_wasm_internal.js',
      wasmBinaryPath: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })),
    };
    const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model.slice(), delegate }, runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    remake = () => (loading = make('CPU'));
    try { return await make('GPU'); } catch (e) { console.warn('GPU pose failed, using CPU', e); return make('CPU'); }
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/** Torso length in pixels, and the middle of the head whichever way it is turned (a nose alone sits on the edge of a profile). */
function scaleOf(lm, w, h) {
  const m = (i, j) => [(lm[i].x + lm[j].x) / 2 * w, (lm[i].y + lm[j].y) / 2 * h], a = m(11, 12), b = m(23, 24);
  return Math.max(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.abs(lm[11].x - lm[12].x) * w * 1.1, 1);
}
const headOf = (lm, w, h) => ({ x: (lm[0].x + lm[7].x + lm[8].x) / 3 * w, y: (lm[0].y + lm[7].y + lm[8].y) / 3 * h });

/** Average colour of the middle of the face. */
function skinAt(cv, x, y, T) {
  const n = Math.max(4, Math.round(T * 0.08)), d = cv.getContext('2d').getImageData(Math.round(x - n / 2), Math.round(y - n / 2), n, n).data, sum = [0, 0, 0];
  let k = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { k++; for (let j = 0; j < 3; j++) sum[j] += d[i + j]; }
  return k > d.length / 8 ? `rgb(${sum.map((v) => Math.round(v / k))})` : null;
}

/** How much of the head the mask has, 0 to 1. Anything outside the picture is missing. */
export function headSeen(mask, nose, T, cw, ch) {
  let hit = 0, n = 0;
  for (let i = -2; i <= 2; i++) for (let j = -3; j <= 2; j++) {
    const u = i / 2.4, v = j / 3.4;
    if (u * u + v * v > 1) continue;
    n++;
    hit += clamp((mask((nose.x + u * 0.16 * T) / cw, (nose.y - 0.05 * T + v * 0.27 * T) / ch) - 0.3) * 2.5, 0, 1);
  }
  return hit / n;
}

/** How much of an arm shows beside a shoulder, from hanging down to raised, leaving out the very top of the picture. */
export function armSeen(mask, s, out, T, cw, ch) {
  let hit = 0;
  for (const r of [0.42, 0.55]) for (let d = -55; d <= 72; d += 9) {
    const a = d * Math.PI / 180, x = s.x + out * Math.cos(a) * r * T, y = s.y + Math.sin(a) * r * T;
    if ((y > 0.05 * ch || Math.abs(d) < 35) && mask(x / cw, Math.max(y / ch, 0.01)) > 0.3) hit++;
  }
  return hit;
}

const PAIRS = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];

export class CameraSource {
  constructor() {
    this.video = Object.assign(document.createElement('video'), { playsInline: true, muted: true, autoplay: true });
    this.video.setAttribute('playsinline', '');
    this.poses = [];
    this.live = true;
    this.lastTime = -1;
    this.arms = [];
    this.stamp = 0;
  }

  async open(facing) {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera api'), { name: 'NoCameraApi' });
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } },
    });
    // 4:3 is the full height of the sensor, so more of a standing player fits. Undo any zoom as well.
    const track = this.stream.getVideoTracks()[0], zoom = track.getCapabilities?.().zoom;
    if (facing === 'user' && zoom && track.getSettings().zoom > zoom.min) await track.applyConstraints({ advanced: [{ zoom: zoom.min }] }).catch(() => {});
    const got = this.stream.getVideoTracks()[0].getSettings?.().facingMode;
    this.mirror = (got ?? facing) !== 'environment';
    this.video.srcObject = this.stream;
    await this.video.play();
    for (let i = 0; i < 100 && !this.video.videoWidth; i++) await new Promise((r) => setTimeout(r, 30));
    if (!this.video.videoWidth) throw new Error('camera gave no picture');
    // Safari's currentTime runs on between camera frames, so ask for real frame events where they exist.
    if (this.video.requestVideoFrameCallback) {
      const next = () => { this.arrived = true; if (this.stream) this.video.requestVideoFrameCallback(next); };
      this.video.requestVideoFrameCallback(next);
    }
  }

  /** players: 0 turns pose tracking off (real hoop). cutout: lift the player off their background. */
  async configure({ players, cutout = false, progress }) {
    this.pose = null;
    this.cutout = null;
    this.wantCut = cutout;
    if (!players) return;
    const pose = await loadPose(progress);
    await pose.setOptions({ numPoses: players, outputSegmentationMasks: cutout });
    this.pose = pose;
    this.players = players;
    if (cutout) {
      this.snap = document.createElement('canvas');
      this.small = document.createElement('canvas');
      this.maskCv = document.createElement('canvas');
      this.cutCv = document.createElement('canvas');
    }
  }

  layout(W, H) { this.W = W; this.H = H; }
  /** Is the camera still open and giving pictures? */
  get running() { return this.stream?.getVideoTracks()[0]?.readyState === 'live'; }

  /** Cover-fit of the camera picture on the stage. */
  get fit() {
    const w = this.video.videoWidth, h = this.video.videoHeight, k = Math.max(this.W / w, this.H / h);
    return { k, w: w * k, h: h * k, x: (this.W - w * k) / 2, y: (this.H - h * k) / 2 };
  }
  toStage(nx, ny) {
    const f = this.fit;
    return { x: f.x + (this.mirror ? 1 - nx : nx) * f.w, y: f.y + ny * f.h };
  }
  toVideo(x, y) {
    const f = this.fit, nx = (x - f.x) / f.w;
    return { x: this.mirror ? 1 - nx : nx, y: (y - f.y) / f.h };
  }

  /** True when a new camera frame has been looked at. */
  poll() {
    const v = this.video;
    if (v.readyState < 2) return false;
    if (v.requestVideoFrameCallback ? !this.arrived : v.currentTime === this.lastTime) return false;
    this.arrived = false;
    this.lastTime = v.currentTime;
    if (!this.pose) return true;
    const t0 = performance.now();
    this.stamp = Math.max(this.stamp + 1, t0);
    let input = v;
    if (this.wantCut) {
      const w = 448, h = Math.round(w * v.videoHeight / v.videoWidth);
      if (this.small.height !== h) { this.small.width = w; this.small.height = h; }
      // One snapshot feeds both the tracker and the cut-out, or fast arms leave their outline.
      const sw = Math.min(960, v.videoWidth), sh = Math.round(sw * v.videoHeight / v.videoWidth);
      if (this.snap.width !== sw || this.snap.height !== sh) { this.snap.width = sw; this.snap.height = sh; }
      this.snap.getContext('2d').drawImage(v, 0, 0, sw, sh);
      this.small.getContext('2d').drawImage(this.snap, 0, 0, w, h);
      input = this.small;
    }
    let res;
    try { res = this.pose.detectForVideo(input, this.stamp); } catch (e) { this.useCpu(e); return false; }
    this.poses = res.landmarks.map((lm) => {
      const p = lm.map((q) => ({ ...this.toStage(q.x, q.y), v: q.visibility ?? 1 }));
      // Unmirrored (rear camera): name the arms by screen side, so the game logic is the same.
      if (!this.mirror) for (const [a, b] of PAIRS) [p[a], p[b]] = [p[b], p[a]];
      return p;
    });
    if (this.wantCut) this.cut(res.segmentationMasks?.[0], res.landmarks[0]);
    res.close?.();
    return true;
  }

  /** Some GPUs accept the model and then fail on the first frame. */
  async useCpu(e) {
    console.warn('pose tracking failed, switching to CPU', e);
    this.pose = null;
    if (this.onCpu) return;
    this.onCpu = true;
    const pose = await remake();
    await pose.setOptions({ numPoses: this.players, outputSegmentationMasks: this.wantCut });
    this.pose = pose;
  }

  cut(mask, lm) {
    if (!mask) { if (this.stamp - (this.cutAt ?? -1e9) > 500) this.cutout = null; return; } // a missed frame keeps the last one
    this.cutAt = this.stamp;
    const { width: w, height: h } = mask, a = mask.getAsFloat32Array(), m = this.maskCv, c = this.cutCv, cw = this.snap.width, ch = this.snap.height;
    if (m.width !== w || m.height !== h) { m.width = w; m.height = h; this.img = new ImageData(w, h); }
    const px = this.img.data;
    for (let i = 0; i < a.length; i++) px[i * 4 + 3] = Math.max(0, Math.min(1, (a[i] - 0.3) * 2.5)) * 255;
    if (lm) { // hair and a moving head come out faint in the mask, so be generous there
      const s = scaleOf(lm, w, h), c = headOf(lm, w, h);
      for (let y = Math.max(0, Math.floor(c.y - 0.75 * s)), y1 = Math.min(h - 1, c.y + 0.25 * s); y <= y1; y++) for (let x = Math.max(0, Math.floor(c.x - 0.5 * s)), x1 = Math.min(w - 1, c.x + 0.5 * s); x <= x1; x++) {
        const i = y * w + x; px[i * 4 + 3] = Math.max(px[i * 4 + 3], Math.max(0, Math.min(1, (a[i] - 0.12) * 3.5)) * 255);
      }
    }
    m.getContext('2d').putImageData(this.img, 0, 0);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const g = c.getContext('2d');
    g.globalCompositeOperation = 'copy'; g.drawImage(m, 0, 0, cw, ch);
    g.globalCompositeOperation = 'source-in'; g.drawImage(this.snap, 0, 0);
    // Legs cut by the bottom of the picture fade out instead of ending in a straight line.
    const p = this.poses[0];
    if (p && Math.max(p[J.anL].y, p[J.anR].y) > this.toStage(0, 0.985).y) {
      const f = g.createLinearGradient(0, ch * 0.88, 0, ch);
      f.addColorStop(0, 'rgba(0,0,0,0)'); f.addColorStop(1, '#000');
      g.globalCompositeOperation = 'destination-out'; g.fillStyle = f; g.fillRect(0, ch * 0.88, cw, ch * 0.12);
    }
    this.cutout = c;
    this.keepHead(lm, (x, y) => (x < 0 || y < 0 || x >= 1 || y >= 1 ? 0 : a[((y * h) | 0) * w + ((x * w) | 0)]), cw, ch);
  }

  /**
   * A jump can take the head out of the top of the picture, and a fast one can blur it out of the mask.
   * Keep the last good picture of it, from the front and from behind, and put it back when it goes.
   */
  keepHead(lm, mask, cw, ch) {
    this.head = null; this.arms = [];
    if (!lm) return;
    const at = (i) => ({ x: lm[i].x * cw, y: lm[i].y * ch }), l = at(11), r = at(12), sh = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
    const T = scaleOf(lm, cw, ch), c0 = headOf(lm, cw, ch), wide = Math.abs(l.x - r.x), now = this.stamp;
    const side = l.x >= r.x ? 'front' : 'back', heads = this.heads ??= {}, old = heads[side];
    const seen = headSeen(mask, c0, T, cw, ch), whole = c0.y > 0.58 * T;       // is the crown inside the picture?
    const clear = [15, 16].every((i) => Math.hypot(at(i).x - c0.x, at(i).y - c0.y) > 0.6 * T);
    // Any head is better than none; after that only a view at least about as complete replaces it.
    if (whole && clear && seen > 0.7 && wide > 0.35 * T && sh.y - c0.y > 0.25 * T && now - (old?.stamp ?? -1e9) > 250 && seen > (old?.seen ?? 0) - 0.03) {
      const cv = old?.cv ?? document.createElement('canvas'), w = Math.round(1.0 * T), h = Math.round(1.08 * T);
      cv.width = w; cv.height = h;
      const g = cv.getContext('2d');
      g.drawImage(this.cutCv, c0.x - w / 2, c0.y - 0.7 * T, w, h, 0, 0, w, h);
      const f = g.createLinearGradient(0, h * 0.84, 0, h);
      f.addColorStop(0, 'rgba(0,0,0,0)'); f.addColorStop(1, '#000');
      g.globalCompositeOperation = 'destination-out'; g.fillStyle = f; g.fillRect(0, h * 0.84, w, h * 0.16);
      heads[side] = { cv, stamp: now, T, seen, dx: (c0.x - sh.x) / T, dy: (c0.y - sh.y) / T };
    }
    if (seen > 0.7 && at(0).y > 0) this.skin = skinAt(this.cutCv, at(0).x, at(0).y, T) ?? this.skin;
    // Arms that reach out of the top of the picture are drawn on, in the player's own skin colour.
    if (this.skin) for (const ids of [[11, 13, 15], [12, 14, 16]]) {
      const [s, e, w] = ids.map(at), out = Math.sign(s.x - sh.x) || 1;
      // The tracker guesses a hand it cannot see to be just inside the picture. If the crown is out and there is
      // no arm anywhere beside this shoulder, it went out of the top.
      const gone = !whole && s.y < 0.95 * T && w.x > 0 && w.x < cw && armSeen(mask, s, out, T, cw, ch) < 2;
      if (w.y >= 0.02 * ch && !gone) continue;
      if (gone) { w.x = s.x + out * 0.06 * T; w.y = Math.min(w.y, s.y - 0.95 * T); e.y = Math.min(e.y, s.y - 0.45 * T); e.x = s.x + out * 0.18 * T; }
      this.arms.push({ pts: [s, e, w].map((q) => ({ x: q.x / cw, y: q.y / ch })), w: T / cw, gone });
      // Say so to the game as well, next to the guess: with the body off the floor that arm counts as raised.
      if (gone && this.poses[0]) {
        const k = ids[2] === (this.mirror ? 15 : 16) ? [13, 15, 19] : [14, 16, 20], p = this.poses[0], up = (q) => this.toStage(q.x / cw, q.y / ch);
        p[k[0]].up = up(e); p[k[1]].up = p[k[2]].up = up(w);
      }
    }
    if (whole && seen > 0.95) return;
    const own = heads[side] ?? heads.front ?? heads.back;
    // Out of the picture the nose is a guess; the shoulders are still a measurement.
    const sure = c0.y > 0.15 * T && (lm[0].visibility ?? 1) > 0.6, c = sure || !own ? c0 : { x: sh.x + own.dx * T, y: sh.y + own.dy * T };
    if (!own) { // never seen whole: a plain head rather than none
      if (!whole && this.skin) this.head = { x: c.x / cw, y: Math.min(c.y, sh.y - 0.42 * T) / ch, r: 0.24 * T / cw };
      return;
    }
    const k = T / own.T;
    this.head = { cv: own.cv, x: (c.x - 0.5 * T) / cw, y: (c.y - 0.7 * T) / ch, w: own.cv.width * k / cw, h: own.cv.height * k / ch };
  }

  paint(g, img) {
    const f = this.fit;
    g.save();
    if (this.mirror) { g.translate(this.W, 0); g.scale(-1, 1); }
    g.drawImage(img, this.mirror ? this.W - f.x - f.w : f.x, f.y, f.w, f.h);
    g.restore();
  }
  drawScene(g) { this.paint(g, this.video); }
  drawPlayer(g) {
    if (!this.cutout) return;
    const f = this.fit, q = this.head;
    if (q || this.arms.length) { // behind the cut-out, so it only fills in what is missing
      const x0 = this.mirror ? this.W - f.x - f.w : f.x;
      g.save();
      if (this.mirror) { g.translate(this.W, 0); g.scale(-1, 1); }
      if (q && !q.cv) {
        const x = x0 + q.x * f.w, y = f.y + q.y * f.h, R = q.r * f.w;
        g.fillStyle = this.skin; g.beginPath(); g.ellipse(x, y, R * 0.86, R * 1.12, 0, 0, 7); g.fill(); g.fillRect(x - R * 0.36, y, R * 0.72, R * 1.9);
        g.fillStyle = '#241612'; g.beginPath(); g.ellipse(x, y - R * 0.2, R * 0.92, R * 1.02, 0, Math.PI, 0); g.fill();
      } else if (q) g.drawImage(q.cv, x0 + q.x * f.w, f.y + q.y * f.h, q.w * f.w, q.h * f.h);
      g.lineCap = g.lineJoin = 'round'; g.strokeStyle = g.fillStyle = this.skin;
      for (const { pts, w } of this.arms) {
        const T = w * f.w, [a, b, c] = pts.map((p) => ({ x: x0 + p.x * f.w, y: f.y + p.y * f.h }));
        g.lineWidth = T * 0.17; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(c.x, c.y); g.stroke();
        g.beginPath(); g.arc(c.x, c.y, T * 0.12, 0, 7); g.fill();
      }
      g.restore();
    }
    this.paint(g, this.cutout);
  }
  /** Where the ball is when the hands have left the picture, or null. */
  get raised() {
    const up = this.arms.filter((a) => a.gone).map((a) => this.toStage(a.pts[2].x, a.pts[2].y));
    return up.length ? { x: up.reduce((s, q) => s + q.x, 0) / up.length, y: up.reduce((s, q) => s + q.y, 0) / up.length } : null;
  }
  get canCut() { return !!this.cutout; }

  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
    this.stream = null;
  }
}

/** Puppet players in place of a camera: lets anyone see the game before trying it. */
export class SimSource {
  constructor() { this.poses = []; this.live = false; this.mirror = true; this.last = 0; this.next = null; this.script = null; }
  async open() {}
  async configure({ players, cutout }) { this.players = players; this.dunk = cutout; this.runs = []; }
  layout(W, H) { this.W = W; this.H = H; this.bg = null; }
  poll(t) {
    if (t - this.last < 1 / 31) return false;
    this.last = t;
    const T = Math.min(this.H * 0.2, this.W * 0.16), y = this.H * 0.95 - T * 1.7;
    this.poses = [];
    this.T = T;
    if (this.script) {
      const { q, dx } = this.script(t);
      this.poses.push(pose(q, { x: this.W * 0.5 + dx * T, y, T }));
      return true;
    }
    for (let i = 0; i < this.players; i++) {
      const r = this.runs[i] ??= { t0: t + 1 + i * 1.3, len: 0, move: 'one', power: 1, lean: 0 };
      if (t - r.t0 > r.len) {
        if (r.len) r.t0 = t;
        const wild = Math.random() < 0.35 ? 0.5 : 0.12;
        Object.assign(r, this.dunk
          ? { len: MOVE_TIME + 0.5, move: this.next?.() ?? 'one' }
          : { len: SHOT_TIME, power: 1 + (Math.random() - 0.5) * 2 * wild, lean: (Math.random() - 0.5) * wild });
      }
      const u = Math.max(0, t - r.t0);
      const q = this.dunk ? (u < MOVE_TIME ? MOVES[r.move](u) : {}) : shotMove(Math.min(u, SHOT_TIME), r.power, r.lean);
      const x = this.players === 2 ? this.W * (i ? 0.8 : 0.2) : this.W * (this.dunk ? 0.42 : 0.3);
      this.poses.push(pose(q, { x, y, T }));
    }
    return true;
  }
  drawScene(g) {
    this.bg ??= paintCourt(this.W, this.H);
    g.drawImage(this.bg, 0, 0);
    this.drawPlayer(g);
  }
  drawPlayer(g) { this.poses.forEach((p, i) => drawFigure(g, p, this.T, i ? { num: '23', shirt: C.night } : { num: '7', shirt: '#b5382a' })); }
  get canCut() { return this.poses.length > 0; }
  close() {}
}
