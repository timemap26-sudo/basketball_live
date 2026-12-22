import { J, ARM, body, clamp, lerp, smooth, mid } from '../logic/geometry.js';
import { DunkDetector, DUNKS, SLAM_DROP, judge } from '../logic/dunk.js';
import { Handler, Bounce } from '../logic/handle.js';
import { dunkScene, SCENE_TIME } from '../dunkscene.js';
import { C, NUM, drawBall, drawSideHoop, paintArena, text, plate } from '../draw.js';
import { drawScore } from '../session.js';
import { play } from '../audio.js';

const ROUND = 3;          // dunks per player in a contest
const TAPE = 34, TAPE_FPS = 20;
const SHOW = 3.4, SLOW = 0.36; // seconds the score and the replay window stay up; play goes on meanwhile
const ZOOM = 1.08;
const HOME = 0.27, RISE = 0.24, HANG = 0.42; // start spot, seconds up to the rim, seconds holding it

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

  layout(W, H) { this.W = W; this.H = H; this.arena = null; this.tapes = null; this.px = W * HOME; }

  begin(turn) {
    this.turn = turn;
    this.det = new DunkDetector();
    this.handler = new Handler(); this.bounce = new Bounce();
    this.px = (this.W ?? 0) * HOME; this.fly = 0; this.vy = 0; this.cam = { z: 1, x: 0, y: 0 };
    this.combo = 0; this.lastDunk = -9; this.fx = {}; this.dust = []; this.trail = []; this.flight = null;
    this.ball = null; this.show = null; this.slamAt = -9; this.p = null; this.live = false; this.foot = null; this.midX = null;
  }
  go() { this.det.reset(); this.live = true; }
  get card() { return this.cards[this.contest ? this.turn : 0]; }
  over(t) { return this.contest && this.card.dunks.length >= ROUND && this.show && t - this.show.t > SHOW - 0.2; }

  /** For the no-camera demo. */
  simMove() { const k = Object.keys(DUNKS); return this.target ?? k[this.simNext++ % k.length]; }

  get cut() { return this.session.source.canCut && !this.plain; }
  /** Torso length everyone is drawn at, however far they stand. A torso is about 50 cm, a rim 45. */
  get T() { return Math.min(this.H * 0.115, this.W * 0.13); }
  get floor() { return this.H * 0.93; }
  /** Where the player walks back to after landing. */
  get homeX() { return this.W * HOME; }
  get k() { return this.cut ? clamp(this.T / (this.det.T || this.T), 0.3, 2.2) : 1; }

  rim() {
    const { W, T } = this;
    if (this.cut || !this.p) return { x: W * 0.63, y: this.floor - 5.4 * T, w: T };
    // Camera picture as background: the hoop hangs over the player and comes down to the hand.
    const b = body(this.p), D = this.det.T || b.T, a = this.near ?? 0, h = this.hand();
    return { x: lerp(b.sh.x + 1.5 * D, h.x, a), y: lerp(Math.max(b.sh.y - 2.1 * D, D * 2.2), b.sh.y - ((this.flight?.reach ?? 1.25) - SLAM_DROP - 0.05) * D, a), w: D };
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

  /** The ball in play: bouncing under a hand, or carried. */
  held(t) {
    if (this.flight) this.bounce.stop();
    const r = 0.25 * (this.cut ? this.T : this.det.T || this.T);
    const ground = this.cut ? this.floor - r : Math.min(this.H - r, (this.foot ?? this.H) - r);
    return this.bounce.at(t, (side) => this.view(this.hand(side)), ground, () => play('bounce')) ?? this.view(this.hand());
  }

  update(t, dt, people, fresh, live) {
    const src = this.session.source;
    // Slow iPad: keep the camera background instead of cutting the player out.
    if (fresh && src.live && !this.plain && this.live && src.cost > 95) this.plain = true;
    if (fresh && people[0]) {
      this.p = people[0]; this.seen = t;
      const e = this.det.update(this.p, t);
      this.measure();
      const d = this.handler.update(this.p, t);
      if (d && !this.flight && !this.ball) this.bounce.push(d.hand, t);
      if (live) this.on(e, t);
    }
    if (t - (this.seen ?? t) > 1) this.p = null;
    this.move(t, dt);
    this.moveBall(t, dt);

    const since = t - this.slamAt;
    this.fx = {
      bend: since < HANG ? 0.34 * smooth(since / 0.07) : 0.3 * Math.exp(-(since - HANG) * 5) * Math.cos((since - HANG) * 34),
      rattle: since < 0 ? 0 : Math.sin(since * 46) * Math.exp(-since * 4), sway: since < 0 ? 0 : Math.sin(since * 13) * 1.3 * Math.exp(-since * 2.4),
      flash: since < 0 ? 0 : Math.exp(-since * 5), floor: this.cut ? this.floor : null,
    };
    for (const d of this.dust) { d.x += d.vx * dt; d.y += d.vy * dt; d.a -= dt * 1.7; }
    this.dust = this.dust.filter((d) => d.a > 0);
    if (this.show && t - this.show.t > SHOW) this.show = null;
    if (this.ball && since > 1) this.ball = null; // the next ball is already in hand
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
    if (f && !f.slam && this.p) {
      // Bring the ball itself to the rim, not a guessed arm: its highest point sits SLAM_DROP above
      // the ring, so the moment the slam is called is the moment the ball gets there.
      const side = this.reach(), up = (this.p[ARM[side].sh].y - this.hand(side).y) / (this.det.T || T);
      f.top = Math.max(f.top ?? 0, up);
      f.reach = lerp(f.reach ?? 1.25, f.top > 0.6 ? clamp(f.top, 0.75, 1.6) : 1.25, 1 - Math.exp(-dt * 12));
    }
    this.near = lerp(this.near ?? 0, f ? 1 : 0, 1 - Math.exp(-dt * (f ? 20 : 5)));
    if (f && this.p && this.cut) {
      const rim = this.rim(), a = ARM[f.hand ?? this.reach()], sh = this.p[a.sh], wr = this.p[a.wr], D = this.det.T;
      const ball = this.hand(f.hand ?? this.reach());
      const lean = ball.y < sh.y ? clamp(ball.x - sh.x, -0.45 * D, 0.75 * D) : 0.1 * D;
      const toX = rim.x - (sh.x + lean - this.midX) * k;                     // hand over the ring
      const base = this.floor + (sh.y - this.foot) * k;
      const toY = Math.max(0, base - (f.reach ?? 1.25) * T - (rim.y - (SLAM_DROP + 0.05) * T));
      if (!f.slam) {
        const u = clamp((t - f.t) / RISE, 0, 1), rise = 1 - (1 - u) ** 2;     // slows toward the top, as gravity makes it
        this.px = lerp(f.x, toX, u); this.fly = lerp(f.y, toY, rise);
        if (this.det.state !== 'air' && this.det.state !== 'slam') this.fall();
      } else if (since < HANG) {
        // Holding the rim: the wrist stays on it while the arm bends, within what an arm can do.
        const grip = this.floor + (wr.y - this.foot) * k - (rim.y + 0.06 * T);
        const goal = clamp(grip, f.fly - 0.12 * T, f.fly + 0.55 * T) + Math.sin(since * 12) * T * 0.03;
        const e = 1 - Math.exp(-dt * 26);
        f.x1 ??= toX; // arms coming down must not drag the body through the net
        this.fly = lerp(this.fly, goal, e); this.px = lerp(this.px, f.x1 + Math.sin(since * 7) * T * 0.1, e);
      } else this.fall();
    } else {
      if (f && since > HANG && (f.slam || this.det.state === 'wait')) this.flight = null;
      if (this.fly > 0) {
        this.vy += this.H * 3 * dt; this.fly -= this.vy * dt;
        if (this.fly <= 0) { this.fly = 0; this.landedAt = t; this.puff(this.px); play('bounce'); }
      } else if (t - (this.landedAt ?? -9) > 0.15) this.px = lerp(this.px, this.homeX, 1 - Math.exp(-dt * 6)); // straight back for the next one
    }
    this.frameUp(dt);
  }

  /** A light push toward the rim that never crops the player: whole body and ball stay in view. */
  frameUp(dt) {
    const { W, H, T } = this, c = this.cam, near = this.cut && (this.flight || this.fly > T * 0.6), rim = this.rim();
    const e = 1 - Math.exp(-dt * (near ? 6 : 3.2));
    c.z = lerp(c.z, near ? ZOOM : 1, e);
    c.x = lerp(c.x || W / 2, near ? rim.x - T : W / 2, e); c.y = lerp(c.y || H / 2, near ? H * 0.46 : H / 2, e);
    if (!this.p || !this.cut) return;
    const pts = [this.hand(), ...[J.nose, J.wrL, J.wrR, J.anL, J.anR, J.elL, J.elR].map((i) => this.p[i])].map((q) => this.view(q));
    const m = 0.45 * T, xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
    const x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, y0 = Math.min(...ys) - m, y1 = Math.max(...ys) + m;
    c.z = Math.max(1, Math.min(c.z, W / (x1 - x0), H / (y1 - y0)));
    const hw = W / 2 / c.z, hh = H / 2 / c.z;
    c.x = clamp(clamp(c.x, x1 - hw, x0 + hw), hw, W - hw); c.y = clamp(clamp(c.y, y1 - hh, y0 + hh), hh, H - hh);
  }
  fall() { this.flight = null; this.vy = 0; }

  puff(x) {
    for (let i = 0; i < 12; i++) { const s = i % 2 ? 1 : -1; this.dust.push({ x: x + s * 12, y: this.floor, vx: s * (40 + Math.random() * 150), vy: -Math.random() * 50, a: 0.7, r: 5 + Math.random() * 9 }); }
  }

  moveBall(t, dt) {
    const b = this.ball, h = this.rim();
    if (b) {
      const u = (t - b.t) / b.dur;
      if (u < 1) { // still in the hand, on its way down to the ring
        const q = this.p ? this.view(this.hand(b.side)) : b;
        b.x = lerp(q.x, h.x, smooth(u)); b.y = lerp(Math.min(q.y, h.y), h.y, u);
      } else {
        if (!b.in) { b.in = true; b.x = h.x; b.y = h.y; }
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
    if (e.type === 'takeoff') { this.ball = null; this.bounce.stop(); this.flight = { t, x: this.px, y: this.fly }; this.vy = 0; this.puff(this.px); play('throw'); }
    if (e.type === 'slam') {
      const side = this.reach(), at = this.view(this.hand(side));
      const h = this.rim(), v = e.speed * this.det.T * this.k, dur = clamp(Math.max((h.y - at.y) / v, Math.abs(h.x - at.x) / (7 * h.w)), 0.02, 0.09);
      this.slamAt = t + dur;
      this.flight ??= { t, x: this.px, y: this.fly };
      Object.assign(this.flight, { slam: true, hand: side, fly: this.fly });
      this.ball = { t, dur, side, x: at.x, y: at.y, vy: clamp(v, this.H * 0.75, this.H * 1.5), rot: 0 };
      play('slam');
    }
    if (e.type === 'result') {
      const { cards, total } = judge(e);
      const hit = !this.target || this.target === e.kind;
      this.card.dunks.push({ kind: e.kind, total, height: e.height });
      this.card.score += total;
      this.combo = t - this.lastDunk < 5 ? this.combo + 1 : 1; this.lastDunk = t;
      this.show = { t, slamAt: this.slamAt, combo: this.combo, kind: e.kind, cards, total, hit, height: e.height, tape: null };
      play('cheer');
    }
  }

  // ---- drawing ----
  draw(g, t) {
    const { W } = this, s = this.session;
    this.scene(g, t); this.record(t);
    if (this.show && !this.show.tape && t - this.show.t > 0.42) this.show.tape = this.cutTape(t);

    if (this.contest) this.cards.forEach((c, i) => drawScore(g, i ? W - 14 : 14, c.name, c.score, `${c.dunks.length}/${ROUND}`, i ? C.blue : C.clay, i ? 'right' : 'left'));
    else drawScore(g, 14, '最高分', Math.max(0, ...this.card.dunks.map((d) => d.total)), `灌了 ${this.card.dunks.length} 次`, C.clay);
    if (this.show) { this.verdict(g, t); this.playback(g, t); } else if (s.phase === 'play' || s.phase === 'gate') this.lesson(g, t);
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
      const b = this.held(t), r = 0.25 * (cut ? T : this.det.T || T);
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

  // Replay: two reels of small stage copies. One plays in the corner while the other records the next dunk.
  record(t) {
    if (!this.live || t - (this.tapedAt ?? 0) < 1 / TAPE_FPS) return;
    this.tapedAt = t;
    const cv = this.session.canvas;
    if (!this.tapes) {
      const w = Math.min(560, cv.width), h = Math.round(w * cv.height / cv.width);
      const reel = () => Array.from({ length: TAPE }, () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, t: -9 }; });
      this.tapes = [reel(), reel()]; this.reel = 0; this.head = 0;
    }
    const f = this.tapes[this.reel][this.head++ % TAPE];
    f.t = t;
    f.c.getContext('2d').drawImage(cv, 0, 0, f.c.width, f.c.height);
  }
  cutTape(t) {
    if (!this.tapes) return [];
    const cut = this.tapes[this.reel].filter((f) => f.t > t - 1.7).sort((a, b) => a.t - b.t);
    this.reel = 1 - this.reel; this.head = 0;
    return cut;
  }

  playback(g, t) {
    const { W, H, show } = this, u = t - show.t - 0.42;
    if (!show.tape?.length || u < 0) return;
    const w = W * (W > H ? 0.25 : 0.34), h = w * H / W, x = 14, y = 160;
    const at = Math.max(show.tape[0].t, show.slamAt - 0.48) + u * SLOW;
    let f = show.tape[0];
    for (const q of show.tape) if (q.t <= at) f = q;
    plate(g, x - 4, y - 4, w + 8, h + 40, C.night, 8);
    g.drawImage(f.c, x, y, w, h);
    text(g, '慢動作重播', x + 8, y + h + 18, 19, { align: 'left', fill: C.sun });
  }

  /** Name and judges' cards along the top, clear of the player and the rim. */
  verdict(g, t) {
    const { W, H, show } = this, u = t - show.t, wide = W > H, cx = W * (wide ? 0.41 : 0.5), size = Math.min(W * 0.062, 58);
    const max = W * (wide ? 0.4 : 0.44), y = 44;
    const name = DUNKS[show.kind].name + (show.combo > 1 ? `　連灌 ${show.combo} 次` : '');
    text(g, name, cx, y, size * (1 + 0.35 * Math.exp(-u * 9)), { fill: C.sun, stroke: C.night, max });
    const cw = Math.min(W * 0.055, 52), gap = 7, x0 = cx - (cw * 5 + gap * 4) / 2, top = y + size * 0.62;
    show.cards.forEach((n, i) => {
      if (u < 0.12 + i * 0.07) return;
      const x = x0 + i * (cw + gap);
      plate(g, x, top, cw, cw * 1.05, C.line, 5);
      text(g, String(n), x + cw / 2, top + cw * 0.57, cw * 0.88, { font: NUM, fill: C.clay });
    });
    if (this.target) text(g, show.hit ? '動作過關！' : `目標是「${DUNKS[this.target].name}」，再試一次`, cx, top + cw * 1.05 + 24, 24, { stroke: C.night, max });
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
