import { J, body, clamp, lerp, smooth } from '../logic/geometry.js';
import { C, drawBall, drawFigure, paintArena, plate } from '../draw.js';

// The court through your own eyes. Metres: the rim is at x 0, z 0, 3.05 up, and z grows toward half court.
export const RIM = 3.05, ARC = 6.75, EYE = 1.7, BALL = 0.12, G = 13;
const SKIN = '#d99a6c';

/** A ball thrown from p that comes down on the rim (made) or on its edge. */
export function arcTo(p, made, off = 0) {
  const d = Math.hypot(p.x, p.z), top = Math.max(p.y, RIM) + 0.95 + d * 0.06;
  const up = Math.sqrt(2 * G * (top - p.y)), T = up / G + Math.sqrt(2 * (top - RIM) / G);
  const tx = made ? clamp(off * 0.05, -0.05, 0.05) : (Math.random() < 0.5 ? -1 : 1) * 0.24;
  return { st: 'arc', T, ...p, vx: (tx - p.x) / T, vy: up, vz: -p.z / T, made };
}

/**
 * A pinhole camera at (cx, eye, cz). yaw 0 looks along -z, at a rim straight ahead; positive turns right.
 * A mode supplies cx, cz, eye, yaw, horizon (pixels), wall (metres to the stands) and pan (pixels the stands are shifted).
 */
export class FirstPerson {
  layout(W, H) { this.W = W; this.H = H; this.arena = null; }
  get F() { return Math.min(this.H, this.W * 1.1) * 1.04; }
  depth(x, z) { return (x - this.cx) * Math.sin(this.yaw) - (z - this.cz) * Math.cos(this.yaw); }
  at(x, y, z) {
    const k = this.F / Math.max(0.12, this.depth(x, z)), side = (x - this.cx) * Math.cos(this.yaw) + (z - this.cz) * Math.sin(this.yaw);
    return { x: this.W / 2 + side * k, y: this.horizon - (y - this.eye) * k, k };
  }
  /** A path on the floor, cut where it passes behind you. */
  shape(g, pts, close) {
    const near = 0.4, out = [];
    for (let i = 0; i < pts.length - (close ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], da = this.depth(...a), db = this.depth(...b);
      const cut = () => { const f = (near - da) / (db - da); return [lerp(a[0], b[0], f), lerp(a[1], b[1], f)]; };
      if (da >= near) out.push(a); else if (!close) out.push(null);
      if ((da >= near) !== (db >= near)) out.push(cut());
      if (!close && i === pts.length - 2 && db >= near) out.push(b);
    }
    g.beginPath();
    let pen = false;
    for (const q of out) { if (!q) { pen = false; continue; } const s = this.at(q[0], 0, q[1]); if (pen) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); pen = true; }
    if (close) g.closePath();
  }

  room(g) {
    const { W, H } = this;
    this.arena ??= paintArena(Math.round(W), Math.round(H), false);
    const base = this.horizon + this.eye * this.F / this.wall, src = this.arena.height * 0.74, h = Math.max(base + 2, H * 0.56), w = W * Math.max(1.12, h / (H * 0.74));
    g.fillStyle = '#07142f'; g.fillRect(0, 0, W, H);
    // The stands go all the way round: every other copy is mirrored, so there is no seam.
    const x0 = (W - w) / 2 + this.pan;
    for (let i = Math.floor(-x0 / w); x0 + i * w < W; i++) {
      g.save(); g.translate(x0 + i * w, 0);
      if (i % 2) { g.translate(w, 0); g.scale(-1, 1); }
      g.drawImage(this.arena, 0, 0, this.arena.width, src, 0, base - h, w + 0.5, h); g.restore();
    }
    g.fillStyle = C.clay; g.fillRect(0, base, W, H - base);
    const line = (pts, close) => { this.shape(g, pts, close); g.strokeStyle = C.line; g.lineWidth = Math.max(3, W / 240); g.stroke(); };
    const round = (cz, r, a1) => Array.from({ length: 41 }, (_, i) => { const a = a1 * i / 40; return [Math.cos(a) * r, cz + Math.sin(a) * r]; });
    const lane = [[-2.45, -1.2], [2.45, -1.2], [2.45, 4.6], [-2.45, 4.6]];
    this.shape(g, lane, true); g.fillStyle = C.blue; g.fill(); line(lane, true);
    line(round(4.6, 1.8, Math.PI)); line([[ARC, -1.2], ...round(0, ARC, Math.PI), [-ARC, -1.2]]);
    line([[-7.5, -1.2], [7.5, -1.2], [7.5, 12.8], [-7.5, 12.8]], true); line(round(12.8, 1.8, Math.PI * 2));
  }

  /** Where your hand shows on the screen. */
  wrist(k) {
    const { W, H } = this, u = Math.min(W, H);
    if (!this.p) return { x: W / 2 + (k === 'R' ? 0.24 : -0.24) * u, y: H * 0.98 };
    const b = body(this.p), T = this.det.T || b.T, q = this.p[k === 'R' ? J.wrR : J.wrL];
    return { x: W / 2 + (q.x - b.sh.x) / T * u * 0.36, y: H * 0.56 + (q.y - b.sh.y) / T * H * 0.37 };
  }
  hand() {
    const l = this.wrist('L'), r = this.wrist('R'), u = Math.min(this.W, this.H);
    if (Math.hypot(l.x - r.x, l.y - r.y) < u * 0.3) return { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 - u * 0.03 };
    const q = l.y < r.y - u * 0.17 ? l : r;
    return { x: q.x, y: q.y - u * 0.07 };
  }
  /** Your own arms, reaching in from the bottom of the picture. */
  arms(g) {
    if (!this.p) return;
    const { W, H } = this, u = Math.min(W, H);
    g.save(); g.lineCap = 'round';
    for (const k of ['L', 'R']) {
      const s = k === 'R' ? 1 : -1, w = this.wrist(k), foot = { x: W / 2 + s * u * 0.34 + (w.x - W / 2) * 0.25, y: H * 1.16 };
      const a = Math.atan2(w.y - foot.y, w.x - foot.x), c = { x: w.x - Math.cos(a) * u * 0.075, y: w.y - Math.sin(a) * u * 0.075 };
      g.strokeStyle = SKIN; g.lineWidth = u * 0.085; g.beginPath(); g.moveTo(foot.x, foot.y); g.lineTo(w.x, w.y); g.stroke();
      g.strokeStyle = C.sun; g.lineWidth = u * 0.092; g.lineCap = 'butt'; g.beginPath(); g.moveTo(c.x - Math.cos(a) * u * 0.03, c.y - Math.sin(a) * u * 0.03); g.lineTo(c.x, c.y); g.stroke(); g.lineCap = 'round';
      g.fillStyle = SKIN; g.beginPath(); g.arc(w.x, w.y, u * 0.05, 0, 7); g.fill();
      g.strokeStyle = SKIN; g.lineWidth = u * 0.023;
      for (let i = -1.5; i <= 1.5; i++) { const f = a + i * 0.32; g.beginPath(); g.moveTo(w.x + Math.cos(f) * u * 0.03, w.y + Math.sin(f) * u * 0.03); g.lineTo(w.x + Math.cos(f) * u * 0.092, w.y + Math.sin(f) * u * 0.092); g.stroke(); }
      const th = a - s * 1.25; g.lineWidth = u * 0.027; g.beginPath(); g.moveTo(w.x, w.y); g.lineTo(w.x + Math.cos(th) * u * 0.08, w.y + Math.sin(th) * u * 0.08); g.stroke();
    }
    g.restore();
  }

  /** A ball in the air. b.from is where it left your hands on the screen. */
  flyer(g, b, t) {
    if (!['arc', 'net', 'loose'].includes(b.st) || this.depth(b.x, b.z) < 0.3) return;
    const q = this.at(b.x, b.y, b.z);
    let r = BALL * q.k;
    if (b.from) { // out of your own hands, into the distance
      const f = smooth((t - b.t) / 0.3); q.x = lerp(b.from.x, q.x, f); q.y = lerp(b.from.y, q.y, f); r = lerp(Math.min(this.W, this.H) * 0.075, r, f);
    }
    drawBall(g, q.x, q.y, r, t * 6, b.gold);
  }

  /** What the camera has of you, as a figure: enough to find your place, without showing your room. */
  mirror(g, x, y, w) {
    const { W, H } = this, k = w / W, h = H * k;
    plate(g, x - 4, y - 4, w + 8, h + 8, C.night, 8);
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = C.blue; g.fillRect(x, y, w, h);
    g.translate(x, y); g.scale(k, k); this.stand(g); g.restore();
  }
  stand(g) { if (this.p) drawFigure(g, this.p, body(this.p).T, { shirt: C.clay, num: '你', band: C.line }); }
  /** Before the game: the court, with you as a figure where the camera sees you. */
  gate(g) { this.room(g); this.stand(g); }
}
