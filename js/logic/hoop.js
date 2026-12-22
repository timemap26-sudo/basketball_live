/**
 * Follows a moving ball around a real rim in a small RGBA crop of the camera.
 * The crop is a square SPAN rim-widths wide, centred on the rim.
 * update() returns null, {type:'made'} or {type:'miss'}.
 */
export const GRID = 120;
export const SPAN = 5;
export const ORANGE = { h: 20, s: 0.62, v: 0.7 };

export function rgbToHsv(r, g, b) {
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: mx ? d / mx : 0, v: mx / 255 };
}

export class HoopTracker {
  constructor(color = ORANGE) {
    this.color = color;
    const n = GRID * GRID;
    this.bg = new Float32Array(n);
    this.mask = new Uint8Array(n);
    this.stack = new Int32Array(n);
    this.reset();
  }

  reset() { this.ready = false; this.try = null; this.quietUntil = 0; this.ball = null; this.prev = null; }

  isBallColor(r, g, b) {
    const c = rgbToHsv(r, g, b), ref = this.color;
    if (ref.s < 0.22) return c.s < 0.3 && Math.abs(c.v - ref.v) < 0.25; // white, grey or black ball
    let dh = Math.abs(c.h - ref.h);
    if (dh > 180) dh = 360 - dh;
    return dh < 20 && c.s > Math.max(0.3, ref.s * 0.55) && c.v > 0.16;
  }

  find(rgba) {
    const { bg, mask } = this, n = GRID * GRID;
    for (let i = 0; i < n; i++) {
      const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      const y = 0.3 * r + 0.55 * g + 0.15 * b;
      if (!this.ready) { bg[i] = y; mask[i] = 0; continue; }
      const moving = Math.abs(y - bg[i]) > 14;
      mask[i] = moving && this.isBallColor(r, g, b) ? 1 : 0;
      bg[i] += (y - bg[i]) * (moving ? 0.02 : 0.12);
    }
    this.ready = true;

    const ballArea = Math.PI * (0.265 * GRID / SPAN) ** 2;
    let best = null;
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      let top = 0, area = 0, sx = 0, sy = 0, x0 = GRID, x1 = 0, y0 = GRID, y1 = 0;
      this.stack[top++] = i; mask[i] = 0;
      while (top) {
        const q = this.stack[--top], x = q % GRID, y = (q / GRID) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy, k = yy * GRID + xx;
          if (xx >= 0 && xx < GRID && yy >= 0 && yy < GRID && mask[k]) { mask[k] = 0; this.stack[top++] = k; }
        }
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1, fill = area / (w * h);
      if (area < ballArea * 0.14 || area > ballArea * 3 || fill < 0.34 || Math.max(w / h, h / w) > 3.6) continue;
      const score = Math.min(area, ballArea) * fill;
      if (!best || score > best.score) best = { score, x: sx / area, y: sy / area };
    }
    if (!best) return null;
    const s = SPAN / GRID;
    return { u: (best.x + 0.5) * s - SPAN / 2, v: (best.y + 0.5) * s - SPAN / 2 };
  }

  update(rgba, t) { return this.follow(this.find(rgba), t); }

  /** u, v: ball position in rim widths from the rim centre, v grows downward. */
  follow(ball, t) {
    this.ball = ball;
    const prev = this.prev;
    if (ball) this.prev = { ...ball, t };
    if (t < this.quietUntil) return null;

    if (ball && ball.v < -0.08 && Math.abs(ball.u) < 1.5) {
      this.try ??= { t0: t };
      this.try.above = { ...ball, t };
    }
    const a = this.try;
    if (!a) return null;

    if (ball && ball.v > 0.12) {
      const p = a.above;
      const dt = t - p.t;
      const cross = p.u + (ball.u - p.u) * (-p.v / (ball.v - p.v));
      if (dt < 0.7 && Math.abs(cross) < 0.48 && Math.abs(ball.u) < 0.62 && ball.v < 1.7) return this.end('made', t);
      if (prev && ball.v > prev.v && (ball.v > 0.9 || Math.abs(ball.u) > 0.75)) return this.end('miss', t);
    }
    const seen = this.prev?.t ?? a.t0;
    if (t - seen > 0.9 || t - a.t0 > 5) return this.end('miss', t);
    return null;
  }

  end(type, t) {
    this.try = null;
    this.quietUntil = t + 0.9;
    return { type };
  }
}
