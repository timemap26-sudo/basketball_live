import { J, ARM, body, clamp, lerp, smooth, mid } from '../logic/geometry.js';
import { DunkDetector, DUNKS, judge } from '../logic/dunk.js';
import { MOVES, MOVE_TIME, pose } from '../logic/moves.js';
import { C, NUM, drawBall, drawHoop, drawFigure, paintArena, text, plate } from '../draw.js';
import { drawScore } from '../session.js';
import { play } from '../audio.js';

const ROUND = 3;          // dunks per player in a contest
const TAPE = 42, TAPE_FPS = 24;
const REPLAY = 3.1, SLOW = 0.36;

/** The player's own picture is lifted off the floor and carried to the rim. */
export class DunkMode {
  constructor({ target, names, contest }) {
    Object.assign(this, { target, names, contest });
    this.players = 1;
    this.needsBody = true;
    this.standAt = 0.5;
    this.cards = (contest ? names : [names[0]]).map((name) => ({ name, score: 0, dunks: [] }));
    this.simNext = 0;
  }

  layout(W, H) { this.W = W; this.H = H; this.arena = null; this.tape = null; }

  begin(turn) {
    this.turn = turn;
    this.det = new DunkDetector();
    this.fly = 0; this.dx = 0; this.fx = { sway: 0, dip: 0, flash: 0 };
    this.ball = null; this.show = null; this.slamAt = -9; this.p = null; this.live = false;
  }
  go() { this.det.reset(); this.live = true; }
  get card() { return this.cards[this.contest ? this.turn : 0]; }
  over(t) { return this.contest && this.card.dunks.length >= ROUND && this.show && t - this.show.t > REPLAY + 2.4; }

  /** For the no-camera demo. */
  simMove() { const k = Object.keys(DUNKS); return this.target ?? k[this.simNext++ % k.length]; }

  hoop() {
    const { W, H } = this, w = Math.min(W * 0.21, H * 0.25);
    return { x: W / 2, y: Math.max(H * 0.33, w * 1.5 + 16), w };
  }

  /** Stage → arena. The player is drawn a little smaller, standing on the arena floor. */
  get k() { return this.session.source.canCut && !this.plain ? 0.74 : 1; }
  view(q) {
    const { W, H, k } = this, foot = k < 1 ? H * 0.98 : H;
    return { x: W / 2 + (q.x - W / 2) * k + this.dx, y: foot + (q.y - H) * k - this.fly };
  }

  update(t, dt, people, fresh, live) {
    const src = this.session.source;
    // Slow iPad: keep the camera background instead of cutting the player out.
    if (fresh && src.live && !this.plain && this.live && src.cost > 95) this.plain = true;
    if (fresh && people[0]) {
      this.p = people[0]; this.seen = t;
      const e = this.det.update(this.p, t);
      if (live && !(this.show && t - this.show.t < REPLAY)) this.on(e, t);
    }
    if (t - (this.seen ?? t) > 1) this.p = null;

    const h = this.hoop(), aloft = t - this.slamAt < 0.55;
    const flying = live && this.p && (this.det.state === 'air' || aloft) && !(this.show && t - this.show.t > 0.6);
    if (flying) {
      const b = body(this.p), a = ARM[this.det.state === 'air' ? this.reach() : this.det.hand], k = this.k, T = this.det.T;
      const sh = this.p[a.sh], foot = k < 1 ? this.H * 0.98 : this.H;
      const up = foot + (b.sh.y - 1.12 * T - this.H) * k - h.y;
      const side = this.W / 2 + (sh.x - this.W / 2) * k - h.x;
      if (!aloft) { this.fly = lerp(this.fly, Math.max(0, up), 1 - Math.exp(-dt * 9)); }
      this.dx = lerp(this.dx, -side, 1 - Math.exp(-dt * 9));
    } else {
      this.drop = this.fly > 1 ? (this.drop ?? 0) + dt * this.H * 5 : 0;
      this.fly = Math.max(0, this.fly - this.drop * dt);
      this.dx *= Math.exp(-dt * 6);
    }

    if (this.ball) {
      const b = this.ball;
      b.vy += this.H * 2.6 * dt * (b.y < h.y + h.w * 0.6 ? 0.5 : 1);
      b.y += b.vy * dt; b.x = lerp(b.x, h.x, 0.2); b.rot += dt * 5;
      const floor = this.H * 0.93;
      if (b.y > floor && b.vy > 0) { b.y = floor; b.vy *= -0.55; if (b.vy < -120) play('bounce'); }
    }
    this.fx.dip = Math.sin((t - this.slamAt) * 38) * 0.16 * Math.exp(-(t - this.slamAt) * 5) + (aloft ? 0.05 : 0);
    this.fx.sway = Math.sin((t - this.slamAt) * 13) * 1.3 * Math.exp(-(t - this.slamAt) * 2.4);
    this.fx.flash = Math.exp(-(t - this.slamAt) * 4);
    if (this.show && t - this.show.t > REPLAY + 2.6) { this.show = null; this.ball = null; }
  }

  reach() { return this.p[J.wrL].y < this.p[J.wrR].y - 0.2 * this.det.T ? 'L' : 'R'; }

  on(e, t) {
    if (!e) return;
    if (e.type === 'takeoff') { this.show = null; this.ball = null; this.drop = 0; play('throw'); }
    if (e.type === 'slam') {
      const h = this.hoop();
      this.slamAt = t;
      this.ball = { x: h.x, y: h.y, vy: this.H * 0.9, rot: 0 };
      play('slam');
    }
    if (e.type === 'result') {
      const { cards, total } = judge(e);
      const hit = !this.target || this.target === e.kind;
      this.card.dunks.push({ kind: e.kind, total, height: e.height });
      this.card.score += total;
      this.show = { t, kind: e.kind, cards, total, hit, height: e.height, tape: null };
      play('cheer');
    }
  }

  // ---- drawing ----
  draw(g, t) {
    const { W, H } = this, s = this.session;
    const replaying = this.show?.tape && t - this.show.t > 0.45 && t - this.show.t < REPLAY;
    if (replaying) this.playback(g, t); else { this.scene(g, t); this.record(t); }
    if (this.show && !this.show.tape && t - this.show.t > 0.42) this.show.tape = this.cutTape(t);

    if (this.contest) this.cards.forEach((c, i) => drawScore(g, i ? W - 14 : 14, c.name, c.score, `${c.dunks.length}/${ROUND}`, i ? C.blue : C.clay, i ? 'right' : 'left'));
    else drawScore(g, 14, '最高分', Math.max(0, ...this.card.dunks.map((d) => d.total)), `灌了 ${this.card.dunks.length} 次`, C.clay);
    if (this.show) this.verdict(g, t); else if (s.phase === 'play' || s.phase === 'gate') this.lesson(g, t);
  }

  scene(g, t) {
    const { W, H } = this, src = this.session.source, h = this.hoop(), cut = src.canCut && !this.plain;
    const shake = Math.exp(-(t - this.slamAt) * 7) * 13 * (t > this.slamAt ? 1 : 0);
    g.save();
    g.translate(Math.sin(t * 91) * shake, Math.cos(t * 77) * shake);
    if (cut) {
      this.arena ??= paintArena(Math.round(W), Math.round(H));
      g.drawImage(this.arena, -14, -14, W + 28, H + 28);
    }
    if (!cut) {
      // Whole camera picture: the rim comes down to the player instead.
      src.drawScene(g);
    }
    const hy = cut ? h.y : h.y + this.fly, hx = cut ? h.x : h.x - this.dx;
    drawHoop(g, hx, hy, h.w, 'back', this.fx);
    const over = this.fly > 20;
    if (cut) {
      const v = this.view({ x: 0, y: 0 });
      const shadow = this.p ? this.view(mid(this.p[J.hipL], this.p[J.hipR])).x : W / 2;
      const f = clamp(this.fly / (H * 0.4), 0, 1);
      g.fillStyle = `rgba(10,20,50,${0.45 - f * 0.25})`;
      g.beginPath(); g.ellipse(shadow, H * 0.955, W * 0.09 * (1 - f * 0.4), H * 0.014, 0, 0, 7); g.fill();
      if (over && t > this.slamAt + 0.1) this.streaks(g, shadow, t);
      const player = () => { g.save(); g.translate(v.x, v.y); g.scale(this.k, this.k); src.drawPlayer(g); g.restore(); };
      if (this.ball) drawBall(g, this.ball.x, this.ball.y, h.w * 0.27, this.ball.rot);
      drawHoop(g, hx, hy, h.w, 'front', this.fx);
      player();
    } else {
      if (this.ball) drawBall(g, hx, this.ball.y + this.fly, h.w * 0.27, this.ball.rot);
      drawHoop(g, hx, hy, h.w, 'front', this.fx);
    }
    if (this.p && !this.ball) {
      const T = this.det.T || body(this.p).T, q = this.p, k = this.k;
      const near = Math.hypot(q[J.wrL].x - q[J.wrR].x, q[J.wrL].y - q[J.wrR].y) < 0.75 * T;
      const a = ARM[this.reach()], end = near ? mid(q[J.wrL], q[J.wrR]) : { x: q[a.wr].x + (q[a.wr].x - q[a.el].x) * 0.35, y: q[a.wr].y + (q[a.wr].y - q[a.el].y) * 0.35 };
      const b = cut ? this.view(end) : end;
      drawBall(g, b.x, b.y, T * 0.23 * k, t * 2);
    }
    g.restore();
  }

  streaks(g, x, t) {
    const { H } = this;
    g.strokeStyle = 'rgba(255,207,51,.55)'; g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const o = (i - 4) * 26, y = H * (0.5 + 0.42 * ((i * 0.37 + t * 2.1) % 1));
      g.lineWidth = 3 + (i % 3) * 2; g.beginPath(); g.moveTo(x + o, y); g.lineTo(x + o, y + 50 + this.fly * 0.25); g.stroke();
    }
  }

  // Replay tape: small copies of the last second and a half of the stage.
  record(t) {
    if (!this.live || t - (this.tapedAt ?? 0) < 1 / TAPE_FPS) return;
    this.tapedAt = t;
    const cv = this.session.canvas;
    if (!this.tape) {
      const w = Math.min(800, cv.width), h = Math.round(w * cv.height / cv.width);
      this.tape = Array.from({ length: TAPE }, () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, t: -9 }; });
      this.head = 0;
    }
    const f = this.tape[this.head++ % TAPE];
    f.t = t;
    f.c.getContext('2d').drawImage(cv, 0, 0, f.c.width, f.c.height);
  }
  cutTape(t) { return (this.tape ?? []).filter((f) => f.t > t - 1.7).sort((a, b) => a.t - b.t); }

  playback(g, t) {
    const { W, H } = this, { tape } = this.show, u = t - this.show.t - 0.45;
    if (!tape.length) { this.scene(g, t); return; }
    const from = Math.max(tape[0].t, this.slamAt - 0.62), at = from + u * SLOW;
    let f = tape[0];
    for (const x of tape) if (x.t <= at) f = x;
    const z = 1 + 0.3 * smooth(u / 1.4), h = this.hoop();
    g.save();
    g.translate(W / 2, H * 0.42); g.scale(z, z); g.translate(-lerp(W / 2, h.x, 0.6), -lerp(H * 0.42, h.y + h.w * 0.5, smooth(u / 1.4)));
    g.fillStyle = C.night; g.fillRect(-W, -H, W * 3, H * 3);
    g.drawImage(f.c, 0, 0, W, H);
    g.restore();
    g.fillStyle = C.night; g.fillRect(0, H - 74, W, 74);
    text(g, '慢動作重播', W - 26, H - 36, 30, { align: 'right', fill: C.sun });
  }

  verdict(g, t) {
    const { W, H, show } = this, u = t - show.t, name = DUNKS[show.kind].name, size = Math.min(W * 0.11, H * 0.14);
    if (u < 0.45) { text(g, name, W / 2, H * 0.66, size * (1 + 0.5 * Math.exp(-u * 9)), { fill: C.sun, stroke: C.night, max: W * 0.9 }); return; }
    if (u < REPLAY) { text(g, name, 26, H - 36, 34, { align: 'left' }); return; } // keep the replay clear
    const v = u - REPLAY, y = H * 0.6;
    text(g, name, W / 2, y, size, { fill: C.sun, stroke: C.night, max: W * 0.9 });
    const cw = Math.min(W * 0.13, 104), gap = cw * 0.14, x0 = W / 2 - (cw * 5 + gap * 4) / 2;
    show.cards.forEach((n, i) => {
      const s = clamp((v - i * 0.16) * 6, 0, 1);
      if (!s) return;
      const x = x0 + i * (cw + gap), top = y + size * 0.72 + (1 - s) * 40;
      g.globalAlpha = s;
      plate(g, x, top, cw, cw * 1.1, C.line, 6);
      text(g, String(n), x + cw / 2, top + cw * 0.6, cw * 0.9, { font: NUM, fill: C.clay });
      g.globalAlpha = 1;
    });
    if (!show.hit) this.session.banner(g, `這次辨識成「${DUNKS[show.kind].name}」，再試一次「${DUNKS[this.target].name}」`);
    else if (this.target) this.session.banner(g, '動作過關！');
  }

  lesson(g, t) {
    const { W, H } = this, kind = this.target;
    if (this.session.phase === 'play' && !this.p) { this.session.banner(g, '看不到你，回到畫面中間'); return; }
    if (!kind || this.det.state === 'air') return;
    const w = Math.min(210, W * 0.27), h = w * 1.42, x = W - w - 14, y = 14 + (W < 700 ? 60 : 0);
    plate(g, x, y, w, h, 'rgba(255,246,230,.94)', 8);
    const T = w * 0.2, p = pose(MOVES[kind]((t * 0.55) % MOVE_TIME), { x: x + w / 2, y: y + h * 0.565, T });
    drawFigure(g, p, T, { shirt: C.clay });
    const near = Math.hypot(p[J.wrL].x - p[J.wrR].x, p[J.wrL].y - p[J.wrR].y) < 0.7 * T, m = near ? mid(p[J.wrL], p[J.wrR]) : p[J.wrL].y < p[J.wrR].y - T * 0.6 ? p[J.wrL] : p[J.wrR];
    drawBall(g, m.x, m.y, T * 0.23);
    text(g, DUNKS[kind].name, x + w / 2, y + h - 22, 22, { fill: C.ink, max: w - 16 });
  }

  summary() {
    return { kind: 'dunk', cards: this.cards.map((c) => ({ ...c, best: Math.max(0, ...c.dunks.map((d) => d.total)) })), target: this.target };
  }
}
