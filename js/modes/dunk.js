import { J, ARM, body, clamp, lerp, smooth, mid } from '../logic/geometry.js';
import { DunkDetector, DUNKS, judge } from '../logic/dunk.js';
import { dunkScene, SCENE_TIME } from '../dunkscene.js';
import { C, NUM, drawBall, drawSideHoop, paintArena, text, plate } from '../draw.js';
import { drawScore } from '../session.js';
import { play } from '../audio.js';

const ROUND = 3;          // dunks per player in a contest
const TAPE = 42, TAPE_FPS = 24;
const REPLAY = 3.6, SLOW = 0.36;
const HOME = 0.27, RISE = 0.3, HANG = 0.42; // start spot, seconds up to the rim, seconds holding it

/** The player's own picture is lifted off the floor and carried to the rim. */
export class DunkMode {
  constructor({ target, names, contest }) {
    Object.assign(this, { target, names, contest });
    this.players = 1;
    this.needsBody = true;
    this.needsFeet = true;
    this.standAt = 0.5;
    this.cards = (contest ? names : [names[0]]).map((name) => ({ name, score: 0, dunks: [] }));
    this.simNext = 0;
  }

  layout(W, H) { this.W = W; this.H = H; this.arena = null; this.tape = null; this.px = W * HOME; }

  begin(turn) {
    this.turn = turn;
    this.det = new DunkDetector();
    this.px = (this.W ?? 0) * HOME; this.fly = 0; this.vy = 0; this.cam = { z: 1, x: 0, y: 0 };
    this.fx = {}; this.dust = []; this.trail = []; this.flight = null;
    this.ball = null; this.show = null; this.slamAt = -9; this.p = null; this.live = false; this.foot = null; this.midX = null;
  }
  go() { this.det.reset(); this.live = true; }
  get card() { return this.cards[this.contest ? this.turn : 0]; }
  over(t) { return this.contest && this.card.dunks.length >= ROUND && this.show && t - this.show.t > REPLAY + 2.4; }

  /** For the no-camera demo. */
  simMove() { const k = Object.keys(DUNKS); return this.target ?? k[this.simNext++ % k.length]; }

  get cut() { return this.session.source.canCut && !this.plain; }
  /** Torso length everyone is drawn at, however far they stand. A torso is about 50 cm, a rim 45. */
  get T() { return Math.min(this.H * 0.115, this.W * 0.13); }
  get floor() { return this.H * 0.93; }
  get k() { return this.cut ? clamp(this.T / (this.det.T || this.T), 0.3, 2.2) : 1; }

  rim() {
    const { W, T } = this;
    if (this.cut || !this.p) return { x: W * 0.63, y: this.floor - 5.4 * T, w: T };
    // Camera picture as background: the hoop hangs over the player and comes down to the hand.
    const b = body(this.p), D = this.det.T || b.T, a = this.near ?? 0, h = this.hand();
    return { x: lerp(b.sh.x + 1.5 * D, h.x, a), y: lerp(Math.max(b.sh.y - 2.1 * D, D * 2.2), b.sh.y - 0.72 * D, a), w: D };
  }

  /** Stage → arena: same size for everyone, feet on the arena floor, then lifted by the flight. */
  view(q) {
    if (!this.cut) return q;
    return { x: this.px + (q.x - (this.midX ?? q.x)) * this.k, y: this.floor + (q.y - (this.foot ?? q.y)) * this.k - this.fly };
  }

  /** The hand with the ball. The rim is on the right, so the left only counts when it is clearly the one. */
  reach() { return this.p[J.wrL].y < this.p[J.wrR].y - 0.5 * (this.det.T || this.T) ? 'L' : 'R'; }

  /** Where the ball sits, in stage pixels: between two hands, or cupped past one wrist. */
  hand(side = this.reach()) {
    const q = this.p, T = this.det.T || body(q).T, a = ARM[side];
    if (Math.hypot(q[J.wrL].x - q[J.wrR].x, q[J.wrL].y - q[J.wrR].y) < 0.75 * T) { const m = mid(q[J.wrL], q[J.wrR]); return { x: m.x, y: m.y - 0.08 * T }; }
    return { x: q[a.wr].x + (q[a.wr].x - q[a.el].x) * 0.38, y: q[a.wr].y + (q[a.wr].y - q[a.el].y) * 0.38 };
  }

  update(t, dt, people, fresh, live) {
    const src = this.session.source;
    // Slow iPad: keep the camera background instead of cutting the player out.
    if (fresh && src.live && !this.plain && this.live && src.cost > 95) this.plain = true;
    if (fresh && people[0]) {
      this.p = people[0]; this.seen = t;
      const e = this.det.update(this.p, t);
      this.measure();
      if (live && !(this.show && t - this.show.t < REPLAY)) this.on(e, t);
    }
    if (t - (this.seen ?? t) > 1) this.p = null;
    this.move(t, dt);
    this.moveBall(t, dt);

    const since = t - this.slamAt;
    this.fx = {
      bend: since < HANG ? 0.34 * smooth(since / 0.07) : 0.3 * Math.exp(-(since - HANG) * 5) * Math.cos((since - HANG) * 34),
      rattle: Math.sin(since * 46) * Math.exp(-since * 4), sway: Math.sin(since * 13) * 1.3 * Math.exp(-since * 2.4),
      flash: Math.exp(-since * 5), floor: this.cut ? this.floor : null,
    };
    for (const d of this.dust) { d.x += d.vx * dt; d.y += d.vy * dt; d.a -= dt * 1.7; }
    this.dust = this.dust.filter((d) => d.a > 0);
    if (this.show && t - this.show.t > REPLAY + 2.6) { this.show = null; this.ball = null; }
  }

  /** Standing position and foot line, learned while on the ground. */
  measure() {
    const p = this.p, T = this.det.T, hipX = mid(p[J.hipL], p[J.hipR]).x;
    if (this.det.state === 'air' || this.det.state === 'slam') return;
    const seen = Math.min(p[J.anL].v ?? 1, p[J.anR].v ?? 1) > 0.4;
    const foot = seen ? Math.max(p[J.anL].y, p[J.anR].y) + 0.1 * T : (this.det.ground ?? body(p).hip.y) + 1.75 * T;
    this.midX = this.midX === null ? hipX : lerp(this.midX, hipX, 0.15);
    this.foot = this.foot === null ? foot : lerp(this.foot, foot, 0.12);
  }

  move(t, dt) {
    const { T, k } = this, since = t - this.slamAt, f = this.flight;
    this.near = lerp(this.near ?? 0, f ? 1 : 0, 1 - Math.exp(-dt * (f ? 12 : 5)));
    if (f && this.p && this.cut) {
      const rim = this.rim(), a = ARM[f.hand ?? this.reach()], sh = this.p[a.sh], wr = this.p[a.wr], D = this.det.T;
      const lean = wr.y < sh.y ? clamp(wr.x - sh.x, -0.1 * D, 0.6 * D) : 0.1 * D;
      const toX = rim.x - (sh.x + lean - this.midX) * k;                     // hand over the ring
      const base = this.floor + (sh.y - this.foot) * k;
      const toY = Math.max(0, base - 1.12 * T - (rim.y - 0.42 * T));          // a raised hand clears it by a ball
      if (!f.slam) {
        const u = clamp((t - f.t) / RISE, 0, 1), up = 1 - (1 - u) ** 2;       // slows toward the top, as gravity makes it
        this.px = lerp(f.x, toX, u); this.fly = toY * up - Math.max(0, t - f.t - RISE - 0.35) * T * 0.35;
        if (this.det.state !== 'air' && this.det.state !== 'slam') this.fall();
      } else if (since < HANG) {
        // Holding the rim: the wrist stays on it while the arm bends, within what an arm can do.
        const grip = this.floor + (wr.y - this.foot) * k - (rim.y + 0.06 * T);
        const goal = clamp(grip, f.fly - 0.12 * T, f.fly + 0.55 * T) + Math.sin(since * 12) * T * 0.03;
        const e = 1 - Math.exp(-dt * 16);
        f.x1 ??= toX; // arms coming down must not drag the body through the net
        this.fly = lerp(this.fly, goal, e); this.px = lerp(this.px, f.x1 + Math.sin(since * 7) * T * 0.1, e);
      } else this.fall();
    } else {
      if (f && since > HANG && (f.slam || this.det.state === 'wait')) this.flight = null;
      if (this.fly > 0) {
        this.vy += this.H * 3 * dt; this.fly -= this.vy * dt;
        if (this.fly <= 0) { this.fly = 0; this.landedAt = t; this.puff(this.px); play('bounce'); }
      } else if (t - (this.landedAt ?? -9) > 0.5) this.px = lerp(this.px, this.W * HOME, 1 - Math.exp(-dt * 4));
    }
    // The camera goes up with the player.
    const near = this.cut && (this.flight || this.fly > T * 0.6), rim = this.rim(), e = 1 - Math.exp(-dt * (near ? 7 : 3.2)), c = this.cam;
    c.z = lerp(c.z, near ? 1.45 : 1, e);
    c.x = lerp(c.x || this.W / 2, near ? rim.x - 0.5 * T : this.W / 2, e); c.y = lerp(c.y || this.H / 2, near ? rim.y + 0.7 * T : this.H / 2, e);
  }
  fall() { this.flight = null; this.vy = 0; }

  puff(x) {
    for (let i = 0; i < 12; i++) { const s = i % 2 ? 1 : -1; this.dust.push({ x: x + s * 12, y: this.floor, vx: s * (40 + Math.random() * 150), vy: -Math.random() * 50, a: 0.7, r: 5 + Math.random() * 9 }); }
  }

  moveBall(t, dt) {
    const b = this.ball, h = this.rim();
    if (b) {
      const u = (t - b.t) / 0.07;
      if (u < 1) { b.x = lerp(b.x0, h.x, u); b.y = lerp(b.y0, h.y, u); } else {
        const inNet = b.y < h.y + h.w * 0.85;
        b.vy += this.H * 2.6 * dt; if (inNet) b.vy = Math.min(b.vy, this.H * 0.95);
        b.y += b.vy * dt; if (!inNet) b.x -= h.w * 0.5 * dt;
        const floor = (this.cut ? this.floor : this.H) - h.w * 0.25;
        if (b.y > floor && b.vy > 0) { b.y = floor; b.vy *= -0.6; if (b.vy < -150) play('bounce'); }
      }
      b.rot += dt * 5;
    } else if (this.p && this.flight) {
      const q = this.view(this.hand());
      this.trail.push({ x: q.x, y: q.y, t });
    }
    this.trail = this.trail.filter((q) => t - q.t < 0.16);
  }

  on(e, t) {
    if (!e) return;
    if (e.type === 'takeoff') { this.show = null; this.ball = null; this.flight = { t, x: this.px }; this.vy = 0; this.puff(this.px); play('throw'); }
    if (e.type === 'slam') {
      const side = this.reach(), at = this.view(this.hand(side));
      this.slamAt = t;
      this.flight ??= { t, x: this.px };
      Object.assign(this.flight, { slam: true, hand: side, fly: this.fly });
      this.ball = { t, x0: at.x, y0: at.y, x: at.x, y: at.y, vy: this.H * 0.8, rot: 0 };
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
    const { W } = this, s = this.session;
    const replaying = this.show?.tape && t - this.show.t > 0.45 && t - this.show.t < REPLAY;
    if (replaying) this.playback(g, t); else { this.scene(g, t); this.record(t); }
    if (this.show && !this.show.tape && t - this.show.t > 0.42) this.show.tape = this.cutTape(t);

    if (this.contest) this.cards.forEach((c, i) => drawScore(g, i ? W - 14 : 14, c.name, c.score, `${c.dunks.length}/${ROUND}`, i ? C.blue : C.clay, i ? 'right' : 'left'));
    else drawScore(g, 14, '最高分', Math.max(0, ...this.card.dunks.map((d) => d.total)), `灌了 ${this.card.dunks.length} 次`, C.clay);
    if (this.show) this.verdict(g, t); else if (s.phase === 'play' || s.phase === 'gate') this.lesson(g, t);
  }

  scene(g, t) {
    const { W, H, cut, T } = this, src = this.session.source, h = this.rim(), since = t - this.slamAt;
    const shake = since > 0 ? Math.exp(-since * 8) * 11 : 0, c = this.cam;
    g.save();
    if (cut) {
      const hw = W / 2 / c.z, hh = H / 2 / c.z;
      g.translate(W / 2 + Math.sin(t * 91) * shake, H / 2 + Math.cos(t * 77) * shake); g.scale(c.z, c.z);
      g.translate(-clamp(c.x || W / 2, hw, W - hw), -clamp(c.y || H / 2, hh, H - hh));
      this.arena ??= paintArena(Math.round(W), Math.round(H));
      g.drawImage(this.arena, -14, -14, W + 28, H + 28);
      this.flashes(g, since);
    } else src.drawScene(g);

    drawSideHoop(g, h.x, h.y, h.w, 'back', this.fx);
    if (this.ball) drawBall(g, this.ball.x, this.ball.y, h.w * 0.26, this.ball.rot);
    drawSideHoop(g, h.x, h.y, h.w, 'front', this.fx);
    if (cut) {
      const f = clamp(this.fly / (2.4 * T), 0, 1);
      g.fillStyle = `rgba(10,20,50,${0.45 - f * 0.25})`;
      g.beginPath(); g.ellipse(this.px, this.floor, T * (1 - f * 0.4), T * 0.13, 0, 0, 7); g.fill();
      for (const d of this.dust) { g.fillStyle = `rgba(255,246,230,${d.a * 0.6})`; g.beginPath(); g.arc(d.x, d.y, d.r * (1.6 - d.a), 0, 7); g.fill(); }
      const v = this.view({ x: 0, y: 0 });
      g.save(); g.translate(v.x, v.y); g.scale(this.k, this.k); src.drawPlayer(g); g.restore();
    }
    if (this.p && !this.ball) {
      const b = this.view(this.hand()), r = 0.25 * (cut ? T : this.det.T || T);
      this.trail.forEach((q) => { g.globalAlpha = 0.3 * (1 - (t - q.t) / 0.16); g.fillStyle = C.ball; g.beginPath(); g.arc(q.x, q.y, r * 0.85, 0, 7); g.fill(); });
      g.globalAlpha = 1;
      drawBall(g, b.x, b.y, r, t * 2);
    }
    g.restore();
  }

  /** Cameras going off in the stands. */
  flashes(g, since) {
    if (since < 0 || since > 0.9) return;
    for (let i = 0; i < 26; i++) {
      const a = Math.sin(clamp((since - (i % 9) * 0.07) / 0.16, 0, 1) * Math.PI);
      if (a <= 0) continue;
      const x = ((i * 0.6180) % 1) * this.W, y = this.H * (0.2 + 0.46 * ((i * 0.7548) % 1));
      g.fillStyle = `rgba(255,255,255,${a * 0.25})`; g.beginPath(); g.arc(x, y, this.T * 0.22, 0, 7); g.fill();
      g.fillStyle = `rgba(255,255,255,${a})`; g.beginPath(); g.arc(x, y, this.T * 0.06, 0, 7); g.fill();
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
    const from = Math.max(tape[0].t, this.slamAt - 0.52), at = from + u * SLOW;
    let f = tape[0];
    for (const x of tape) if (x.t <= at) f = x;
    const z = 1 + 0.12 * smooth(u / 1.6);
    g.save();
    g.translate(W / 2, H * 0.4); g.scale(z, z); g.translate(-W / 2, -H * 0.4);
    g.drawImage(f.c, 0, 0, W, H);
    g.restore();
    g.fillStyle = C.night; g.fillRect(0, H - 74, W, 74);
    text(g, '慢動作重播', W - 26, H - 36, 30, { align: 'right', fill: C.sun });
  }

  verdict(g, t) {
    const { W, H, show } = this, u = t - show.t, name = DUNKS[show.kind].name, size = Math.min(W * 0.11, H * 0.14);
    if (u < 0.45) { text(g, name, W / 2, H * 0.84, size * (1 + 0.5 * Math.exp(-u * 9)), { fill: C.sun, stroke: C.night, max: W * 0.9 }); return; }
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
    if (!kind || this.det.state === 'air' || this.flight) return;
    const w = Math.min(196, W * 0.21), h = w * 1.36, x = 14, y = 160;
    plate(g, x, y, w, h, C.night, 8);
    dunkScene(g, kind, (t * 0.6) % SCENE_TIME, { x: x + w * 0.24, rimX: x + w * 0.6, floor: y + h * 0.82, T: w * 0.115, shirt: C.clay });
    text(g, DUNKS[kind].name, x + w / 2, y + h - 19, 21, { max: w - 16 });
  }

  summary() {
    return { kind: 'dunk', cards: this.cards.map((c) => ({ ...c, best: Math.max(0, ...c.dunks.map((d) => d.total)) })), target: this.target };
  }
}
