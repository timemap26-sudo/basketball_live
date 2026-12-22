import { J, clamp, lerp, dist, angle } from './logic/geometry.js';

export const C = {
  clay: '#c4472f', clayDeep: '#9c3322', blue: '#17408b', night: '#0c2350', line: '#fff6e6',
  sun: '#ffcf33', ball: '#e8722c', ballDark: '#3a1a10', ink: '#1c1210', good: '#ffcf33', bad: '#ff9d8a',
};
export const NUM = '"Big Shoulders Display", "PingFang TC", "Noto Sans TC", sans-serif';
export const TXT = '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif';

export function drawBall(g, x, y, r, rot = 0, gold = false) {
  g.save();
  g.translate(x, y); g.rotate(rot);
  const f = g.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.05);
  if (gold) { f.addColorStop(0, '#fff3b0'); f.addColorStop(0.55, C.sun); f.addColorStop(1, '#c98a08'); } else { f.addColorStop(0, '#ffa35c'); f.addColorStop(0.55, C.ball); f.addColorStop(1, '#a8431a'); }
  g.fillStyle = f;
  g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill();
  g.strokeStyle = C.ballDark; g.lineWidth = Math.max(1, r * 0.075);
  g.stroke();
  g.beginPath(); g.moveTo(-r, 0); g.lineTo(r, 0); g.moveTo(0, -r); g.lineTo(0, r); g.stroke();
  g.beginPath(); g.arc(-r * 1.25, 0, r * 0.95, -0.83, 0.83); g.stroke();
  g.beginPath(); g.arc(r * 1.25, 0, r * 0.95, Math.PI - 0.83, Math.PI + 0.83); g.stroke();
  g.restore();
}

function net(g, w, ry, sway) {
  const n = 7, rows = 4, depth = w * 0.85 * (1 + Math.abs(sway) * 0.25);
  const at = (i, k) => {
    const f = k / rows, half = (w / 2) * (1 - 0.42 * f), c = clamp((i + (k % 2) / 2) / n * 2 - 1, -1, 1);
    return [c * half + sway * w * 0.28 * f * Math.sin(k * 1.3), Math.sqrt(1 - c * c) * ry * (1 - f * 0.4) + f * depth];
  };
  g.strokeStyle = 'rgba(255,250,240,.92)'; g.lineWidth = Math.max(1.3, w * 0.02);
  g.beginPath();
  for (let k = 0; k < rows; k++) for (let i = 0; i <= n; i++) {
    const [a, b] = at(i, k);
    for (const j of k % 2 ? [i, i + 1] : [i - 1, i]) if (j >= 0 && j <= n) { g.moveTo(a, b); g.lineTo(...at(j, k + 1)); }
  }
  g.stroke();
}

/**
 * The hoop from the side, board on the right, in real proportions: board 4 rims wide, 2.35 high.
 * (x, y) is the rim centre. bend tips the rim down in radians. floor draws the stand down to that y.
 */
export function drawSideHoop(g, x, y, w, layer, { bend = 0, sway = 0, flash = 0, rattle = 0, floor = null } = {}) {
  const ry = w * 0.17, bx = w * 1.04;
  // u: across the board (-1 near, 1 far), v: up from the rim, in rim widths
  const on = (u, v) => [bx + u * w * 0.44 + rattle * w * v * 0.05, -v * w * (1 - u * 0.07) - u * w * 0.2];
  const quad = (u0, u1, v0, v1) => { g.beginPath(); g.moveTo(...on(u0, v0)); g.lineTo(...on(u1, v0)); g.lineTo(...on(u1, v1)); g.lineTo(...on(u0, v1)); g.closePath(); };
  g.save();
  g.translate(x, y); g.lineCap = 'round'; g.lineJoin = 'round';
  if (layer === 'back') {
    if (floor !== null) {
      const fy = floor - y, px = w * 2.75;
      g.strokeStyle = '#0a1c42'; g.lineWidth = w * 0.2;
      g.beginPath(); g.moveTo(bx + w * 0.1, w * 0.05); g.lineTo(px, w * 0.75); g.moveTo(bx + w * 0.1, -w * 0.9); g.lineTo(px, w * 0.1); g.stroke();
      g.lineWidth = w * 0.34; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, fy); g.stroke();
      g.strokeStyle = C.clay; g.lineWidth = w * 0.5; g.beginPath(); g.moveTo(px, fy - w * 1.9); g.lineTo(px, fy - w * 0.25); g.stroke();
    }
    quad(-1, 1, -0.33, 2.02);
    g.fillStyle = `rgba(214,232,248,${0.3 + flash * 0.45})`; g.fill();
    g.strokeStyle = C.line; g.lineWidth = w * 0.075; g.stroke();
    quad(-0.36, 0.36, 0.06, 1.06); g.lineWidth = w * 0.05; g.stroke();
    quad(-1, 1, -0.33, -0.2); g.fillStyle = C.clay; g.fill();
    g.strokeStyle = C.clayDeep; g.lineWidth = w * 0.13;
    g.beginPath(); g.moveTo(bx, 0); g.lineTo(w * 0.52, 0); g.stroke();
  }
  g.translate(bx, 0); g.rotate(-bend); g.translate(-bx, 0);
  if (layer === 'back') {
    g.strokeStyle = C.clayDeep; g.lineWidth = w * 0.07;
    g.beginPath(); g.ellipse(0, 0, w / 2, ry, 0, Math.PI, 0); g.stroke();
  } else {
    net(g, w, ry, sway);
    g.strokeStyle = '#ff5a2b'; g.lineWidth = w * 0.075;
    g.beginPath(); g.ellipse(0, 0, w / 2, ry, 0, 0, Math.PI); g.stroke();
  }
  g.restore();
}

/** w is the rim width. Call with 'back', draw the ball, then call with 'front'. */
export function drawHoop(g, x, y, w, layer, { sway = 0, dip = 0, flash = 0 } = {}) {
  const ry = w * 0.15;
  g.save();
  g.translate(x, y); g.lineCap = 'round'; g.lineJoin = 'round';
  if (layer === 'back') {
    const bw = w * 2.6, bh = w * 1.65, by = -bh + w * 0.2;
    g.fillStyle = `rgba(255,255,255,${0.3 + flash * 0.5})`;
    g.fillRect(-bw / 2, by, bw, bh);
    g.strokeStyle = C.line; g.lineWidth = w * 0.06; g.strokeRect(-bw / 2, by, bw, bh);
    g.strokeStyle = C.clay; g.lineWidth = w * 0.05; g.strokeRect(-w * 0.46, -w * 0.86, w * 0.92, w * 0.7);
    g.fillStyle = C.clayDeep; g.fillRect(-w * 0.13, -w * 0.02, w * 0.26, w * 0.12);
    g.translate(0, dip * w);
    g.strokeStyle = C.clayDeep; g.lineWidth = w * 0.065;
    g.beginPath(); g.ellipse(0, 0, w / 2, ry, 0, Math.PI, 0); g.stroke();
  } else {
    g.translate(0, dip * w);
    net(g, w, ry, sway);
    g.strokeStyle = '#ff5a2b'; g.lineWidth = w * 0.07;
    g.beginPath(); g.ellipse(0, 0, w / 2, ry, 0, 0, Math.PI); g.stroke();
  }
  g.restore();
}

/** A jersey-wearing puppet, for lessons and for the demo without a camera. */
export function drawFigure(g, p, T, { shirt = C.blue, skin = '#d99a6c', num = '7', ink = C.line, band = C.sun } = {}) {
  const line = (w, col, ...ids) => {
    g.strokeStyle = col; g.lineWidth = w * T; g.beginPath();
    ids.forEach((i, n) => (n ? g.lineTo(p[i].x, p[i].y) : g.moveTo(p[i].x, p[i].y)));
    g.stroke();
  };
  const away = p[J.shR].x < p[J.shL].x;
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
  const arms = () => {
    for (const h of ['L', 'R']) {
      line(0.2, skin, J['sh' + h], J['el' + h], J['wr' + h]);
      g.fillStyle = skin; g.beginPath(); g.arc(p[J['wr' + h]].x, p[J['wr' + h]].y, T * 0.13, 0, 7); g.fill();
    }
  };
  if (away) arms();
  for (const h of ['L', 'R']) {
    line(0.25, skin, J['hip' + h], J['kn' + h], J['an' + h]);
    const a = p[J['hip' + h]], b = p[J['kn' + h]];
    g.strokeStyle = shirt; g.lineWidth = 0.36 * T;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(lerp(a.x, b.x, 0.7), lerp(a.y, b.y, 0.7)); g.stroke();
    g.strokeStyle = C.line; g.lineWidth = 0.22 * T;
    const an = p[J['an' + h]];
    g.beginPath(); g.moveTo(an.x, an.y); g.lineTo(an.x + (h === 'R' ? 0.13 : -0.13) * T, an.y + 0.03 * T); g.stroke();
  }
  g.fillStyle = shirt; g.strokeStyle = shirt; g.lineWidth = 0.26 * T;
  g.beginPath();
  [J.shL, J.shR, J.hipR, J.hipL].forEach((i, n) => (n ? g.lineTo(p[i].x, p[i].y + (n < 2 ? 0.08 * T : 0)) : g.moveTo(p[i].x, p[i].y + 0.08 * T)));
  g.closePath(); g.fill(); g.stroke();
  const wide = Math.abs(p[J.shR].x - p[J.shL].x) / T;
  if (wide > 0.35) {
    g.fillStyle = ink; g.font = `900 ${T * 0.6}px ${NUM}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(num, (p[J.shL].x + p[J.shR].x) / 2, (p[J.shL].y + p[J.hipL].y) / 2 + T * 0.05);
  }
  const n = p[J.nose], sx = (p[J.shL].x + p[J.shR].x) / 2, sy = p[J.shL].y;
  g.strokeStyle = skin; g.lineWidth = 0.2 * T; g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx, n.y); g.stroke();
  g.fillStyle = skin; g.beginPath(); g.arc(sx, n.y - 0.02 * T, T * 0.27, 0, 7); g.fill();
  g.fillStyle = '#2a1712'; g.beginPath();
  if (away) g.arc(sx, n.y - 0.05 * T, T * 0.28, 0, 7); else g.arc(sx, n.y - 0.05 * T, T * 0.285, Math.PI * 1.02, Math.PI * 1.98);
  g.fill();
  g.fillStyle = band; g.fillRect(sx - 0.28 * T, n.y - 0.17 * T, 0.56 * T, 0.09 * T);
  if (!away) arms();
  g.restore();
}

export function drawArm(g, p, T, hand, col) {
  const ids = hand === 'R' ? [J.shR, J.elR, J.wrR] : [J.shL, J.elL, J.wrL];
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = col; g.lineWidth = Math.max(4, T * 0.05);
  g.beginPath(); ids.forEach((i, n) => (n ? g.lineTo(p[i].x, p[i].y) : g.moveTo(p[i].x, p[i].y))); g.stroke();
  g.fillStyle = C.line;
  for (const i of ids) { g.beginPath(); g.arc(p[i].x, p[i].y, Math.max(5, T * 0.055), 0, 7); g.fill(); }
  g.restore();
  return angle(p[ids[0]], p[ids[1]], p[ids[2]]);
}

export function text(g, s, x, y, size, { fill = C.line, stroke = null, align = 'center', font = TXT, weight = 900, max } = {}) {
  g.save();
  g.font = `${weight} ${size}px ${font}`; g.textAlign = align; g.textBaseline = 'middle'; g.lineJoin = 'round';
  if (max) { const w = g.measureText(s).width; if (w > max) g.font = `${weight} ${size * max / w}px ${font}`; }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = size * 0.2; g.strokeText(s, x, y); }
  g.fillStyle = fill; g.fillText(s, x, y);
  g.restore();
}

export function plate(g, x, y, w, h, fill, r = 10) {
  g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
}

/** Night arena for dunks: stands, crowd, floor. Painted once per size. */
export function paintArena(W, H, lane = true) {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), fy = H * 0.74;
  const sky = g.createLinearGradient(0, 0, 0, fy);
  sky.addColorStop(0, '#07142f'); sky.addColorStop(1, '#17408b');
  g.fillStyle = sky; g.fillRect(0, 0, W, fy);
  let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const cols = ['#c4472f', '#ffcf33', '#fff6e6', '#2f63bd', '#e8722c', '#0f2d66'];
  const u = Math.max(W, H) / 78;
  for (let r = 0; r < 11; r++) {
    const y = H * 0.17 + r * (fy - H * 0.17) / 11, k = 0.6 + r * 0.06;
    g.fillStyle = `rgba(5,14,36,${0.5 - r * 0.03})`; g.fillRect(0, y + u * 0.5, W, (fy - H * 0.17) / 11);
    for (let x = (r % 2) * u; x < W + u; x += u * 1.7) {
      const jx = x + rnd() * u * 0.4, jy = y - rnd() * u * 0.5;
      g.globalAlpha = 0.28 + r * 0.045;
      g.fillStyle = cols[(rnd() * cols.length) | 0];
      g.beginPath(); g.roundRect(jx - u * 0.55 * k, jy + u * 0.3, u * 1.1 * k, u * 1.4, u * 0.4); g.fill();
      if (rnd() > 0.7) g.fillRect(jx + u * 0.45 * k, jy - u * 0.8, u * 0.22, u * 1.2);
      g.fillStyle = ['#d99a6c', '#8a5a3a', '#f0c8a0'][(rnd() * 3) | 0];
      g.beginPath(); g.arc(jx, jy, u * 0.45 * k, 0, 7); g.fill();
    }
  }
  g.globalAlpha = 1;
  for (const x of [0.12, 0.37, 0.63, 0.88]) {
    const b = g.createLinearGradient(W * x, 0, W * x, H * 0.8);
    b.addColorStop(0, 'rgba(255,246,230,.34)'); b.addColorStop(1, 'rgba(255,246,230,0)');
    g.fillStyle = b; g.beginPath(); g.moveTo(W * x - 12, 0); g.lineTo(W * x + 12, 0);
    g.lineTo(W * lerp(x, 0.5, 0.35) + W * 0.13, H * 0.8); g.lineTo(W * lerp(x, 0.5, 0.35) - W * 0.13, H * 0.8); g.fill();
    g.fillStyle = C.line; g.beginPath(); g.roundRect(W * x - 26, 0, 52, 9, 4); g.fill();
  }
  g.fillStyle = C.night; g.fillRect(0, fy - H * 0.05, W, H * 0.05);
  g.fillStyle = C.clay; g.fillRect(0, fy, W, H - fy);
  if (!lane) return cv;
  g.fillStyle = C.blue; g.beginPath(); g.moveTo(W * 0.42, H * 0.82); g.lineTo(W * 0.9, H * 0.82); g.lineTo(W * 0.98, H); g.lineTo(W * 0.34, H); g.closePath(); g.fill();
  g.strokeStyle = C.line; g.lineWidth = Math.max(3, W / 260); g.stroke();
  g.beginPath(); g.moveTo(0, fy); g.lineTo(W, fy); g.stroke();
  g.beginPath(); g.ellipse(W * 0.38, H * 0.91, W * 0.1, H * 0.085, 0, Math.PI * 0.5, Math.PI * 1.5); g.stroke();
  return cv;
}

/** Outdoor court used behind the puppet when there is no camera. */
export function paintCourt(W, H) {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), fy = H * 0.66;
  g.fillStyle = '#f0b55a'; g.fillRect(0, 0, W, fy);
  g.fillStyle = '#fbe3a6'; g.beginPath(); g.arc(W * 0.8, H * 0.3, H * 0.13, 0, 7); g.fill();
  g.fillStyle = '#b9663f';
  for (let i = 0; i < 16; i++) { const h = H * (0.1 + ((i * 37) % 17) / 90); g.fillRect(i * W / 15 - 10, fy - h, W / 19, h); }
  g.fillStyle = '#7d3d2c'; g.fillRect(0, fy - H * 0.05, W, H * 0.05);
  g.fillStyle = C.clay; g.fillRect(0, fy, W, H - fy);
  g.fillStyle = C.blue; g.beginPath(); g.moveTo(W * 0.32, fy); g.lineTo(W * 0.68, fy); g.lineTo(W * 0.86, H); g.lineTo(W * 0.14, H); g.fill();
  g.strokeStyle = C.line; g.lineWidth = Math.max(3, W / 280); g.stroke();
  g.beginPath(); g.moveTo(0, fy); g.lineTo(W, fy); g.stroke();
  return cv;
}
export { dist };
