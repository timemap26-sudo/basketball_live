import { clamp, lerp, smooth } from '../logic/geometry.js';
import { ShotDetector, calibrate, resolveShot, formScore, LEVELS, DISTANCES } from '../logic/shot.js';
import { C, NUM, drawBall, text, plate } from '../draw.js';
import { drawClock, drawScore } from '../session.js';
import { play } from '../audio.js';
import { FirstPerson, arcTo, RIM, EYE, BALL, G } from './firstperson.js';

// Five spots round the arc, five balls on each rack. The last ball of a rack is gold and counts double: 30 in all.
export const SPOTS = ['左底角', '左側翼', '弧頂', '右側翼', '右底角'];
export const PER = 5, TOTAL = SPOTS.length * PER, RACK_TIME = 70;
const R = 7.15, CORNER = 0.13;                          // metres from the rim, and how far round the corners sit (radians off the baseline)
const WAIT = 0.35, RUN = 1.25;                          // seconds: see the ball leave, then run
const WHY = { short: '太短，多用腿的力量', long: '太大力，放輕一點', left: '偏左了', right: '偏右了' };
/** Angle round the arc of spot i (fractions are between spots): left corner to right corner. */
const angleAt = (i) => Math.PI - CORNER - (Math.PI - 2 * CORNER) * i / (SPOTS.length - 1);

/** The three-point contest, on the court and through your own eyes. */
export class ThreePoint extends FirstPerson {
  constructor({ level, names, turns }) {
    super();
    Object.assign(this, { level, names, turns, players: 1, needsBody: true, standAt: 0.5 });
    this.cards = (turns ? names : [names[0]]).map((name) => ({ name, score: 0, made: 0, shots: 0, streak: 0, best: 0, forms: [], misses: {}, balls: [] }));
  }

  begin(turn) {
    this.turn = turn;
    this.shot = new ShotDetector(); this.ref = null; this.last = null; this.p = null; this.power = null;
    this.out = 0; this.spot = 0; this.leg = null; this.steps = 0; this.gotAt = -9; this.netAt = -9;
    this.balls = []; this.note = null; this.tip = null; this.det = this.shot; this.live = false; this.had = false;
  }
  go() { this.shot.reset(); this.balls = []; this.live = true; }
  get card() { return this.cards[this.turns ? this.turn : 0]; }
  over() { return this.out >= TOTAL && !this.balls.some((b) => b.st === 'arc'); }

  // ---- where you are ----
  get running() { return !!this.leg; }
  /** 0 to 4 along the arc. */
  get place() { return this.leg ? lerp(this.leg.from, this.leg.from + 1, smooth(this.leg.u)) : this.spot; }
  get cx() { return Math.cos(angleAt(this.place)) * (R + this.swing * 0.35); }
  get cz() { return Math.sin(angleAt(this.place)) * (R + this.swing * 0.35); }
  /** 0 standing, 1 in full stride. */
  get swing() { return this.leg ? Math.sin(Math.PI * clamp(this.leg.u, 0, 1)) : 0; }
  get eye() { return EYE + Math.abs(Math.sin(this.steps)) * 0.07 * this.swing; }
  /** Facing the rim; on the run, turned a little toward where you are going. */
  get yaw() { return angleAt(this.place) - Math.PI / 2 + 0.3 * this.swing; }
  get horizon() { return this.H * 0.62; }
  get wall() { return 12.5; }
  get pan() { return -this.yaw * this.F; }
  get gold() { return this.out % PER === PER - 1; }
  get holding() { return !this.leg && this.out < TOTAL && this.shot.state !== 'cool'; }

  // ---- every frame ----
  update(t, dt, people, fresh, live) {
    if (fresh && people[0]) {
      this.p = people[0]; this.seen = t;
      const e = this.shot.update(this.p, t);
      if (live && e?.type === 'release') this.release(e, t);
      else if (live && e && this.last) {
        const form = formScore(this.last, e.held, e.elbow);
        this.card.forms.push(form.score); this.last = null;
        this.tip = { s: form.tip ?? '姿勢滿分', t };
      }
    }
    if (t - (this.seen ?? t) > 1) this.p = null;
    if (this.holding && !this.had) this.gotAt = t;       // the next ball comes off the rack
    this.had = this.holding;
    this.move(t, dt);
    this.fly(t, dt);
  }

  move(t, dt) {
    const l = this.leg;
    if (!l) return;
    if (t < l.t) return;
    l.u = Math.min(1, l.u + dt / RUN);
    const was = Math.floor(this.steps / Math.PI);
    this.steps += dt * 11.5;
    if (Math.floor(this.steps / Math.PI) !== was) play('step');
    if (l.u >= 1) { this.spot = l.from + 1; this.leg = null; }
  }

  release(e, t) {
    if (this.out >= TOTAL) return;
    if (this.leg) { this.tip = { s: '跑到下一個點再投', t }; return; }
    const first = !this.ref;
    this.ref ??= calibrate(e);
    // The first ball sets this player's own natural power, whatever the distance is.
    const r = resolveShot(first ? { ...e, speed: this.ref.speed * DISTANCES.three.power, lean: this.ref.lean } : e, this.ref, 'three', this.level);
    this.power = r.power; this.last = e;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), gold = this.gold;
    const ball = arcTo({ x: this.cx + s * 0.9, y: 2.15, z: this.cz - c * 0.9 }, r.made, r.dx);
    this.balls.push({ ...ball, t, r, gold, first, pts: gold ? 2 : 1, n: this.out, card: this.card, from: this.W ? this.hand() : null });
    this.out++;
    play('throw');
    if (this.out % PER === 0 && this.out < TOTAL) this.leg = { from: this.spot, u: 0, t: t + WAIT };
  }

  fly(t, dt) {
    for (const b of this.balls) {
      b.vy -= G * dt;
      if (b.st === 'net' && b.y > RIM - 0.45) b.vy = Math.max(b.vy, -3.4);
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.st === 'arc' && t - b.t >= b.T) this.arrive(b, t);
      if (b.y < BALL && b.vy < 0) { b.y = BALL; b.vy *= -0.6; if (b.vy > 1) play('bounce'); b.vx *= 0.8; b.vz *= 0.8; }
    }
    this.balls = this.balls.filter((b) => t - b.t < 4.5);
  }

  arrive(b, t) {
    const c = b.card, away = Math.atan2(this.cz, this.cx);
    c.shots++; b.y = RIM; b.from = null;
    if (b.made) {
      c.made++; c.streak++; c.best = Math.max(c.best, c.streak); c.score += b.pts; c.balls[b.n] = b.pts;
      Object.assign(b, { st: 'net', z: 0, vx: 0, vy: -2.2, vz: 0 });
      this.netAt = t; play('swish'); if (c.streak >= 3 || b.gold) play('cheer');
      this.note = { t, s: `${b.first ? '進！力道記住了' : b.gold ? '金球進！' : c.streak >= 3 ? `連進 ${c.streak} 球` : b.r.swish ? '空心！' : '進！'}  +${b.pts}`, fill: C.sun };
    } else {
      c.streak = 0; c.balls[b.n] = 0; c.misses[b.r.reason] = (c.misses[b.r.reason] ?? 0) + 1;
      const a = away + (Math.random() - 0.5) * 2;
      Object.assign(b, { st: 'loose', vx: Math.cos(a) * 1.7, vy: 3, vz: Math.sin(a) * 1.7 });
      play('rim'); this.note = { t, s: WHY[b.r.reason], fill: C.line };
    }
  }

  // ---- drawing ----
  draw(g, t) {
    if (this.session.phase === 'gate') return this.gate(g);
    this.room(g);
    this.hoop(g, 'back', t);
    const deep = this.balls.filter((b) => b.st === 'net'), rest = this.balls.filter((b) => b.st !== 'net');
    for (const b of deep) this.flyer(g, b, t);
    this.hoop(g, 'front', t);
    for (const b of rest) this.flyer(g, b, t);
    SPOTS.map((_, i) => i).filter((i) => Math.abs(i - this.place) < 1.6).forEach((i) => this.rack(g, i));
    if (this.holding && this.p) {
      const f = smooth((t - this.gotAt) / 0.22), h = this.hand(), q = this.slot(this.spot, this.out % PER), from = this.at(q.x, q.y, q.z), u = Math.min(this.W, this.H);
      drawBall(g, lerp(from.x, h.x, f), lerp(from.y, h.y, f), lerp(BALL * from.k, u * 0.075, f), 0, this.gold);
    }
    this.arms(g);
    this.hud(g, t);
  }

  /** The hoop as a solid thing, so that it turns as you go round: board edge-on from the corner, square from the top. */
  hoop(g, layer, t) {
    const q = this.at(0, RIM, 0), px = (m) => Math.max(1, m * q.k), ring = 0.225, back = -0.38;
    const path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => { const s = this.at(...p); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); }); if (close) g.closePath(); };
    const fwd = [Math.sin(this.yaw), -Math.cos(this.yaw)], near = Math.atan2(-fwd[1], -fwd[0]);
    const arc = (a0) => Array.from({ length: 17 }, (_, i) => { const a = a0 - Math.PI / 2 + Math.PI * i / 16; return [Math.cos(a) * ring, RIM, Math.sin(a) * ring]; });
    const since = t - this.netAt, sway = since < 0 ? 0 : Math.sin(since * 13) * Math.exp(-since * 2.6) * 0.09;
    g.save(); g.lineCap = g.lineJoin = 'round';
    if (layer === 'back') {
      g.strokeStyle = C.night; g.lineWidth = px(0.2); path([[0, 0, -2.3], [0, 2.7, -2.3], [0, 3.3, back]]); g.stroke();
      g.strokeStyle = C.clayDeep; g.lineWidth = px(0.36); path([[0, 0.05, -2.3], [0, 1.7, -2.3]]); g.stroke();
      const box = (w, y0, y1) => [[-w, y0, back], [w, y0, back], [w, y1, back], [-w, y1, back]];
      path(box(0.9, 2.9, 3.95), true); g.fillStyle = `rgba(255,255,255,${0.32 + 0.4 * (since < 0 ? 0 : Math.exp(-since * 5))})`; g.fill(); g.strokeStyle = C.line; g.lineWidth = px(0.05); g.stroke();
      path(box(0.3, 3.05, 3.5), true); g.strokeStyle = C.clay; g.lineWidth = px(0.04); g.stroke();
      path([[0, RIM, back], [0, RIM, -ring]]); g.strokeStyle = C.clayDeep; g.lineWidth = px(0.09); g.stroke();
      path(arc(near + Math.PI)); g.lineWidth = px(0.04); g.stroke();
    } else {
      const n = 10, knot = (i, k) => { const a = (i + (k % 2) / 2) / n * Math.PI * 2, r = ring * (1 - 0.42 * k / 4); return [Math.cos(a) * r + sway * k / 4, RIM - k * 0.105, Math.sin(a) * r]; };
      g.strokeStyle = 'rgba(255,250,240,.92)'; g.lineWidth = px(0.014);
      for (let k = 0; k < 4; k++) for (let i = 0; i < n; i++) { path([knot(i, k), knot(i, k + 1)]); g.stroke(); path([knot(i, k), knot(i + (k % 2 ? 1 : -1), k + 1)]); g.stroke(); }
      path(arc(near)); g.strokeStyle = '#ff5a2b'; g.lineWidth = px(0.045); g.stroke();
    }
    g.restore();
  }

  /** Where ball n of rack i sits: a row on your left, running toward the rim. */
  slot(i, n) {
    const a = angleAt(i), c = Math.cos(a), k = Math.sin(a), left = Math.min(1.3, 0.8 * this.W / this.F), far = R - 2.15 - n * 0.27;
    return { x: c * far - k * left, y: 0.98, z: k * far + c * left };
  }

  rack(g, i) {
    const a = this.slot(i, -0.6), b = this.slot(i, PER - 0.4);
    if (this.depth(a.x, a.z) < 0.6 || this.depth(b.x, b.z) < 0.6) return;
    const bar = (p, y0, q, y1, w) => { const s = this.at(p.x, y0, p.z), e = this.at(q.x, y1, q.z); g.lineWidth = w * (s.k + e.k) / 2; g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(e.x, e.y); g.stroke(); };
    g.save(); g.lineCap = 'round'; g.strokeStyle = C.night;
    bar(a, 0, a, 0.86, 0.05); bar(b, 0, b, 0.86, 0.05); bar(a, 0.35, b, 0.35, 0.04); g.strokeStyle = C.line; bar(a, 0.86, b, 0.86, 0.06);
    g.restore();
    const used = clamp(this.out - i * PER, 0, PER) + (i === this.spot && this.holding ? 1 : 0);
    for (let n = PER - 1; n >= used; n--) { const q = this.slot(i, n), s = this.at(q.x, q.y, q.z); drawBall(g, s.x, s.y, BALL * s.k, n, n === PER - 1); }
  }

  hud(g, t) {
    const { W, H } = this, c = this.card, other = this.cards.find((k) => k !== c), top = 14;
    drawClock(g, W, this.session.left);
    if (other) { plate(g, 14, 226, 196, 40, C.blue, 8); text(g, `${other.name} ${other.score} 分`, 28, 247, 20, { align: 'left', max: 168 }); }
    drawScore(g, 14, other ? c.name : '得分', c.score, `${c.made}/${c.shots}`, C.clay);
    this.map(g, W - 258, top);
    // yourself, small, to see that the camera still has all of you
    const pw = Math.min(W * 0.15, 160);
    this.mirror(g, W - 14 - pw, top + 158, pw);
    // power: the band is the target, the ball is the last shot
    const w = 196, x = 14, y = 156, at = (v) => x + 10 + clamp((v - 0.4) / 1.3, 0, 1) * (w - 20), d = DISTANCES.three.power, tol = LEVELS[this.level].power * d;
    plate(g, x, y, w, 62, 'rgba(12,35,80,.86)', 8);
    text(g, this.ref ? '出手力道' : '第一球用自然的力道', x + 10, y + 17, 16, { align: 'left', weight: 700, max: w - 20 });
    plate(g, x + 10, y + 33, w - 20, 16, 'rgba(255,246,230,.25)', 4); plate(g, at(d - tol), y + 33, at(d + tol) - at(d - tol), 16, C.sun, 4);
    if (this.power) drawBall(g, at(this.power), y + 41, 13);

    const say = (s, yy, size, fill, a) => { g.globalAlpha = clamp(a, 0, 1); text(g, s, W / 2, yy, size, { fill, stroke: C.night, max: W * 0.5 }); g.globalAlpha = 1; };
    const low = Math.max(H * 0.215, 170), n = this.note;
    if (this.session.phase === 'play' && !this.p) this.session.banner(g, '看不到你，回到畫面中間');
    else if (n && t - n.t < 1.3) say(n.s, low, Math.min(W * 0.06, 60) * (1 + 0.3 * Math.exp(-(t - n.t) * 10)), n.fill, (1.3 - (t - n.t)) * 3);
    if (this.leg && t > this.leg.t) say(`跑向${SPOTS[this.leg.from + 1]}`, H * 0.56, Math.min(W * 0.06, 58), C.sun, 1);
    else if (this.tip && t - this.tip.t < 2) say(this.tip.s, H * 0.56, Math.min(W * 0.036, 30), C.line, (2 - (t - this.tip.t)) * 3);
  }

  /** The arc from above, a dot for every spot, and you on it. */
  map(g, x, y) {
    const w = 244, c = this.card, cx = x + w / 2, cy = y + 46;
    const on = (i) => { const a = Math.PI * (1 - i / (SPOTS.length - 1)); return [cx + Math.cos(a) * 92, cy + Math.sin(a) * 46]; };
    plate(g, x, y, w, 146, 'rgba(12,35,80,.9)', 8);
    text(g, this.out >= TOTAL ? '投完了' : this.leg ? '移動中' : SPOTS[this.spot], x + 14, y + 22, 21, { align: 'left' });
    text(g, `剩 ${TOTAL - this.out} 球`, x + w - 14, y + 22, 18, { align: 'right', weight: 700 });
    g.strokeStyle = C.line; g.lineWidth = 3; g.beginPath(); g.ellipse(cx, cy, 92, 46, 0, 0, Math.PI); g.stroke();
    SPOTS.forEach((_, i) => {
      const [px, py] = on(i), done = this.out >= (i + 1) * PER;
      g.fillStyle = done ? C.clay : C.blue; g.beginPath(); g.arc(px, py, 14, 0, 7); g.fill();
      if (done) text(g, String(c.balls.slice(i * PER, i * PER + PER).reduce((n, v) => n + (v ?? 0), 0)), px, py + 1, 21, { font: NUM });
    });
    const [mx, my] = on(this.place);
    g.strokeStyle = C.sun; g.lineWidth = 5; g.beginPath(); g.arc(mx, my, 17, 0, 7); g.stroke();
    const r = Math.min(SPOTS.length - 1, Math.floor(Math.max(0, this.out - (this.leg ? 1 : 0)) / PER));
    for (let i = 0; i < PER; i++) {
      const n = r * PER + i, bx = x + 38 + i * 42, by = y + 122, v = c.balls[n];
      g.globalAlpha = n < this.out ? 0.35 : 1; drawBall(g, bx, by, 15, 0, i === PER - 1); g.globalAlpha = 1;
      if (v !== undefined) text(g, v ? '✓' : '×', bx, by + 1, 24, { fill: v ? C.sun : C.line, stroke: C.night });
    }
  }

  summary() {
    return { kind: 'racks', cards: this.cards.map((c) => ({
      ...c, form: c.forms.length ? Math.round(c.forms.reduce((a, b) => a + b, 0) / c.forms.length) : null,
      racks: SPOTS.map((_, k) => c.balls.slice(k * PER, k * PER + PER).reduce((n, v) => n + (v ?? 0), 0)),
    })) };
  }
}
