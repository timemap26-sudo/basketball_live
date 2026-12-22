import { J, clamp, lerp } from '../logic/geometry.js';
import { Handler, Bounce } from '../logic/handle.js';
import { ShotDetector, calibrate, resolveShot, formScore, DISTANCES, LEVELS } from '../logic/shot.js';
import { C, NUM, drawBall, drawHoop, drawArm, text, plate } from '../draw.js';
import { drawClock, drawScore } from '../session.js';
import { play } from '../audio.js';

const WHY = { short: '太短，多用腿的力量', long: '太大力，放輕一點', left: '偏左了', right: '偏右了' };
const ORDER = ['mid', 'near', 'three'];

/** Virtual ball, virtual hoop, real shooting motion. One player, or two sharing the hoop. */
export class ArShoot {
  constructor({ distance, level, names, duel, turns }) {
    Object.assign(this, { distance, level, names, duel, turns });
    this.players = duel ? 2 : 1;
    this.needsBody = true;
    this.standAt = 0.3;
    this.side = 1; // hoop to the right of the player
    this.cards = (duel || turns ? names : [names[0]]).map((name) => ({ name, score: 0, made: 0, shots: 0, streak: 0, best: 0, forms: [], misses: {} }));
  }

  layout(W, H) { this.W = W; this.H = H; }

  begin(turn) {
    this.turn = turn;
    this.balls = [];
    this.arms = Array.from({ length: this.players }, () => ({ det: new ShotDetector(), handler: new Handler(), bounce: new Bounce(), ref: null, last: null, form: null }));
    this.fx = { sway: 0, flash: 0, note: null };
    this.lit = null;
  }

  go(t) { this.t0 = t; for (const a of this.arms) a.det.reset(); this.balls = []; }

  card(i) { return this.cards[this.duel ? i : this.turns ? this.turn : 0]; }

  get dist() {
    if (this.distance !== 'mix') return this.distance;
    return ORDER[Math.floor(Math.max(0, (this.now ?? 0) - (this.t0 ?? this.now ?? 0)) / 15) % 3];
  }

  hoop() {
    const { W, H } = this, w = Math.min(W * 0.115, H * 0.15) * DISTANCES[this.dist].scale;
    this.rw = this.rw ? lerp(this.rw, w, 0.08) : w;
    const tx = this.duel ? W / 2 : W * (0.5 + 0.25 * this.side);
    this.hx = this.hx === undefined ? tx : lerp(this.hx, tx, 0.1);
    return { x: this.hx, y: Math.max(H * 0.33, 160 + this.rw * 1.5), w: this.rw };
  }

  update(t, dt, people, fresh, live) {
    this.now = t;
    if (!live && !this.duel && people[0]) this.side = people[0][J.nose].x > this.W / 2 ? -1 : 1;
    if (fresh) people.forEach((p, i) => {
      if (!p) { this.arms[i].p = null; return; }
      const a = this.arms[i];
      a.p = p;
      const e = a.det.update(p, t), d = a.handler.update(p, t);
      if (d && a.det.state === 'ready') a.bounce.push(d.hand, t);
      if (!e || !live) return;
      if (e.type === 'release') this.release(e, i, t);
      else if (a.last) {
        a.form = formScore(a.last, e.held, e.elbow);
        this.card(i).forms.push(a.form.score);
        this.note(a.form.tip ?? '姿勢滿分', i, t, a.form.tip ? C.line : C.sun);
      }
    });
    this.fly(t, dt);
    this.fx.sway *= Math.exp(-dt * 4);
    this.fx.flash *= Math.exp(-dt * 5);
  }

  note(s, i, t, fill) { this.tip = { s, i, t, fill }; }

  release(e, i, t) {
    const a = this.arms[i], h = this.hoop();
    a.bounce.stop();
    a.last = e;
    const first = !a.ref;
    a.ref ??= calibrate(e);
    // The first ball sets this player's own natural power, whatever the distance is.
    const shot = first ? { ...e, speed: a.ref.speed * DISTANCES[this.dist].power, lean: a.ref.lean } : e;
    const r = resolveShot(shot, a.ref, this.dist, this.level);
    a.power = r.power;
    const toward = Math.sign(h.x - e.x) || 1;
    const off = r.made ? clamp(r.dx * 0.3 + r.dz * 0.12 * toward, -0.2, 0.2) : awayFromRim(r.dx * 0.55 + r.dz * 0.44 * toward);
    const x1 = h.x + off * h.w, y1 = h.y, G = this.H * 3.1;
    const top = Math.min(e.y, y1 - h.w * 0.6) - this.H * 0.11;
    const up = Math.sqrt(2 * (e.y - top) / G), down = Math.sqrt(2 * (y1 - top) / G);
    this.balls.push({
      i, t0: t, x: e.x, y: e.y, vx: (x1 - e.x) / (up + down), vy: -up * G, G, land: t + up + down,
      r0: a.det.T * 0.24, r1: h.w * 0.27, rot: 0, off, made: r.made, r, state: 'air', trail: [],
      hot: this.card(i).streak >= 3, pts: DISTANCES[this.dist].pts, first,
    });
    play('throw');
  }

  fly(t, dt) {
    const h = this.hoop();
    for (const b of this.balls) {
      b.rot += dt * 7;
      if (b.state === 'air') {
        b.trail.push([b.x, b.y]); if (b.trail.length > 12) b.trail.shift();
        if (t >= b.land) { this.arrive(b, h, t); continue; }
      }
      const drag = b.state === 'net' && b.y < h.y + h.w * 0.6 ? 0.35 : 1;
      b.vy += b.G * dt * drag;
      b.x += b.vx * dt; b.y += b.vy * dt;
    }
    this.balls = this.balls.filter((b) => b.y < this.H + 200 && t - b.t0 < 5);
  }

  arrive(b, h, t) {
    const c = this.card(b.i);
    c.shots++;
    b.x = h.x + b.off * h.w; b.y = h.y;
    if (b.made) {
      c.made++; c.streak++; c.best = Math.max(c.best, c.streak); c.score += b.pts;
      Object.assign(b, { state: 'net', vx: b.vx * 0.05, vy: this.H * 0.3 });
      this.fx.sway = b.off >= 0 ? 1 : -1; this.fx.flash = 1;
      play(b.r.swish ? 'swish' : 'rim'); if (!b.r.swish) play('swish');
      if (c.streak >= 3) play('cheer');
      this.fx.note = { t, s: b.first ? '進！力道記住了' : c.streak >= 3 ? `連進 ${c.streak} 球` : b.r.swish ? '空心！' : '進！', fill: C.sun, pts: b.pts };
    } else {
      c.streak = 0; c.misses[b.r.reason] = (c.misses[b.r.reason] ?? 0) + 1;
      if (Math.abs(b.off) < 0.85) {
        play('rim');
        Object.assign(b, { state: 'out', vx: Math.sign(b.off) * h.w * (1 + Math.random()), vy: -this.H * 0.55 });
      } else b.state = 'out';
      this.fx.note = { t, s: WHY[b.r.reason], fill: C.line };
    }
  }

  draw(g, t) {
    const { W, H } = this, h = this.hoop(), s = this.session;
    s.source.drawScene(g);
    this.arms.forEach((a) => {
      if (a.p && a.det.T) drawArm(g, a.p, a.det.T, a.det.hand, a.det.state === 'cool' ? C.sun : 'rgba(255,246,230,.75)');
    });
    drawHoop(g, h.x, h.y, h.w, 'back', this.fx);
    for (const b of this.balls) if (b.state === 'net') drawBall(g, b.x, b.y, b.r1, b.rot, b.gold);
    drawHoop(g, h.x, h.y, h.w, 'front', this.fx);
    for (const b of this.balls) if (b.state !== 'net') {
      const f = b.state === 'air' ? clamp((t - b.t0) / (b.land - b.t0), 0, 1) : 1, r = lerp(b.r0, b.r1, f);
      b.trail.forEach(([x, y], n) => {
        g.globalAlpha = n / b.trail.length * (b.hot ? 0.75 : 0.28);
        g.fillStyle = b.hot ? C.sun : C.line; g.beginPath(); g.arc(x, y, r * (0.3 + 0.6 * n / b.trail.length), 0, 7); g.fill();
      });
      g.globalAlpha = 1;
      drawBall(g, b.x, b.y, r, b.rot, b.gold);
    }
    this.arms.forEach((a) => {
      if (!a.p || !a.det.ball || a.det.state !== 'ready') return;
      const r = a.det.T * 0.24, wrist = (k) => { const q = a.p[k === 'R' ? J.wrR : J.wrL]; return { x: q.x, y: q.y + r * 0.6 }; };
      const ground = Math.min(H - r, Math.max(a.p[J.anL].y, a.p[J.anR].y) + r * 0.3);
      const b = a.bounce.at(t, wrist, ground, () => play('bounce')) ?? a.det.ball;
      drawBall(g, b.x, b.y, r, b === a.det.ball ? 0 : t * 5, this.gold);
    });

    const n = this.fx.note;
    if (n && t - n.t < 1.3) {
      const f = t - n.t;
      g.globalAlpha = clamp((1.3 - f) * 3, 0, 1);
      text(g, n.s, h.x, h.y + h.w * 1.25 + 22 - f * 20, Math.min(W * 0.055, 56), { fill: n.fill, stroke: C.night, max: 2 * Math.min(h.x - 12, W - h.x - 116) });
      if (n.pts) text(g, `+${n.pts}`, h.x, h.y + h.w * 1.25 + 84 - f * 20, 72, { font: NUM, fill: C.line, stroke: C.clay });
      g.globalAlpha = 1;
    }
    this.hud(g, t);
  }

  hud(g, t) {
    const { W, H } = this, s = this.session;
    drawClock(g, W, s.left);
    const sub = (c) => `${c.made}/${c.shots}`;
    if (this.cards.length === 2) {
      drawScore(g, 14, this.cards[0].name, this.cards[0].score, sub(this.cards[0]), C.clay);
      drawScore(g, W - 14, this.cards[1].name, this.cards[1].score, sub(this.cards[1]), C.blue, 'right');
    } else drawScore(g, 14, DISTANCES[this.dist].name, this.cards[0].score, sub(this.cards[0]), C.clay);

    // Power meter: the band is the target, the ball is the last shot.
    this.arms.forEach((a, i) => {
      const w = Math.min(300, W * 0.36), x = this.duel && i ? W - w - 20 : 20, y = H - 34;
      const at = (v) => x + clamp((v - 0.4) / 1.3, 0, 1) * w, d = DISTANCES[this.dist].power, tol = LEVELS[this.level].power * d;
      plate(g, x - 8, y - 50, w + 16, 76, 'rgba(12,35,80,.86)', 8);
      text(g, a.ref ? '出手力道' : '第一球：用你最自然的力道投', x + 2, y - 30, 17, { align: 'left', weight: 700, max: w - 4 });
      plate(g, x, y - 10, w, 20, 'rgba(255,246,230,.25)', 4);
      plate(g, at(d - tol), y - 10, at(d + tol) - at(d - tol), 20, C.sun, 4);
      if (a.power) drawBall(g, at(a.power), y, 15);
    });
    if (this.tip && t - this.tip.t < 2.4) {
      const size = Math.min(W * 0.042, 34), x = this.duel ? W * (this.tip.i ? 0.75 : 0.25) : W / 2;
      const y = this.duel ? H - 122 : H - (W < 760 ? 122 : 42);
      text(g, this.tip.s, x, y, size, { fill: this.tip.fill, stroke: C.night, max: W * (this.duel ? 0.28 : 0.44) });
    }
  }

  summary() {
    return {
      kind: 'shoot',
      cards: this.cards.map((c) => ({
        ...c, form: c.forms.length ? Math.round(c.forms.reduce((a, b) => a + b, 0) / c.forms.length) : null,
        habit: WHY[Object.entries(c.misses).sort((a, b) => b[1] - a[1])[0]?.[0]] ?? null,
      })),
    };
  }
}
/** A miss must look like one: never let it land inside the ring. */
const awayFromRim = (o) => (o < 0 ? Math.min(o, -0.46) : Math.max(o, 0.46));
