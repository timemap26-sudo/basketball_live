import { J, body, clamp, lerp, smooth, mid } from '../logic/geometry.js';
import { ShotDetector, calibrate, resolveShot } from '../logic/shot.js';
import { DunkDetector, DUNKS } from '../logic/dunk.js';
import { Handler, Swipe } from '../logic/handle.js';
import { MOVES, MOVE_TIME, pose, shotMove, dribblePose, reachPose, CALL, GUARD, HANDS_UP } from '../logic/moves.js';
import { C, NUM, drawBall, drawFigure, drawHoop, paintArena, text, plate } from '../draw.js';
import { drawClock } from '../session.js';
import { play } from '../audio.js';
import { dribbleHeight } from './three.js';

// One against one, through your own eyes. Metres: the rim is at x 0, z 0, 3.05 up, and z grows toward half court.
const RIM = 3.05, ARC = 6.75, WIN = 11, CLOCK = 14, EYE = 1.7, BALL = 0.12, G = 13;
const RUN = 2.3, SLIDE = 2.6, GAP = 2.5;
const DUNK_FROM = 3.3, WINDUP = 0.95, TURN = 0.42;
const SKIN = '#d99a6c';

export class OneMode {
  constructor({ level }) {
    this.level = level; this.players = 1; this.needsBody = true; this.needsFeet = true; this.standAt = 0.5;
    this.score = [0, 0];
    this.me = { pts: 0, dunks: 0, made: 0, shots: 0, beat: 0, blocks: 0, boards: 0, steals: 0 };
    this.ref = null;
  }
  layout(W, H) { this.W = W; this.H = H; this.arena = null; }

  begin() {
    this.det = new DunkDetector(); this.shot = new ShotDetector(); this.handler = new Handler(); this.swipe = new Swipe();
    this.p = null; this.neutral = null; this.midX = null; this.live = false; this.upAt = null;
    this.x = 0; this.z = 7.6; this.up = 0; this.vy = 0; this.look = -1; this.turnAt = -9;
    this.opp = { x: 0, z: 5, run: 0, v: 0, act: null, shoot: null };
    this.note = null; this.pending = null; this.flight = null; this.slamAt = -9; this.netAt = -9;
    this.pushedAt = -9; this.beatUntil = -9; this.reachedAt = -9; this.bounce = null;
    this.ball = { st: 'me' }; this.side = 0; this.state = 'dead';
  }
  go(t) { this.live = true; this.det.reset(); this.shot.reset(); this.possession(0, t ?? 0); }
  over() { return Math.max(...this.score) >= WIN; }

  possession(side, t) {
    this.side = side; this.state = 'live'; this.t0 = this.clockAt = t; this.pending = this.flight = this.bounce = null;
    this.beatUntil = -9; this.up = this.vy = 0;
    Object.assign(this.opp, { act: null, shoot: null, open: null });
    if (side) {
      this.face(1, t);
      Object.assign(this.opp, { x: 0, z: 8.2, tx: 0, think: t + 1, shootAt: t + 4.2 + Math.random() * 3 });
      this.x = 0; this.z = this.opp.z - GAP; this.ball = { st: 'opp' };
    } else {
      this.face(-1, t);
      this.x = 0; this.z = 7.6; Object.assign(this.opp, { x: 0, z: this.z - GAP });
      this.ball = { st: 'me' }; this.gotAt = t;
    }
  }
  face(dir, t) { if (this.look !== dir) { this.look = dir; this.turnAt = t; } }
  get mine() { return this.ball.st === 'me'; }
  say(s, t, fill = C.sun) { this.note = { s, t, fill }; }
  /** The defender counts only while they stand in the lane between you and the rim. */
  guarded(t) { return t > this.beatUntil && Math.abs(this.opp.x - this.laneX(this.opp.z)) < 0.95 && this.opp.z < this.z; }
  laneX(z) { return this.x * clamp(z / this.z, 0, 1); }

  // ---- every frame ----
  update(t, dt, people, fresh, live) {
    this.now = t;
    if (fresh && people[0]) {
      const p = this.p = people[0]; this.seen = t;
      const dunk = this.det.update(p, t), shot = this.shot.update(p, t), push = this.handler.update(p, t), swipe = this.swipe.update(p, t);
      const x = mid(p[J.hipL], p[J.hipR]).x, up = Math.min(p[J.wrL].y, p[J.wrR].y) < p[J.nose].y;
      if (this.det.state !== 'air' && this.det.state !== 'slam') this.midX = x;
      this.midX ??= x;
      if (!this.live) this.neutral = this.neutral === null ? x : lerp(this.neutral, x, 0.1);
      this.upAt = up ? this.upAt ?? t : null;
      if (live) { this.act(t, dunk, shot, push); if (swipe) this.steal(t); }
    }
    if (t - (this.seen ?? t) > 1) this.p = null;
    if (live) { this.walk(t, dt); this.rival(t, dt); }
    this.lift(t, dt);
    this.fly(t, dt);
    if (live && this.state === 'dead' && t > this.nextAt) this.possession(this.nextSide, t);
  }

  act(t, dunk, shot, push) {
    const near = this.z < DUNK_FROM;
    if (push && this.mine && !this.flight) {
      this.bounce = { t, hand: push.hand }; this.pushedAt = t; this.floorHit = false;
      if (push.cross && this.guarded(t)) {
        this.beatUntil = t + 1.9; this.me.beat++;
        this.opp.act = { kind: 'stumble', t }; this.opp.slip = push.hand === 'R' ? -1 : 1;
        this.say('過人！', t); play('cheer');
      }
    }
    if (dunk?.type === 'takeoff' && this.mine && near) { this.bounce = null; this.flight = { t, z: this.z, x: this.x, up: this.up }; this.vy = 0; play('throw'); }
    if (dunk?.type === 'slam' && this.mine && (near || this.flight)) {
      this.flight ??= { t, z: this.z, x: this.x, up: this.up };
      this.flight.slam = t; this.slamAt = this.netAt = t + 0.05; this.pending = null;
      this.ball = { st: 'slam', t, dur: 0.05 }; this.me.dunks++; play('slam');
      this.scored(0, 1, true, t, '灌進！');
    }
    if (dunk?.type === 'result' && t - this.slamAt < 0.9) this.say(DUNKS[dunk.kind].name, t);
    // Close in, wait a moment: a hand going up may be the start of a dunk.
    if (shot?.type === 'release' && this.mine) { if (near) this.pending = { shot, t }; else this.shoot(shot, t); }
  }

  /** Steps move you sideways; dribbling takes you forward. */
  walk(t, dt) {
    if (this.pending && t - this.pending.t > 0.5 && this.mine) { const { shot } = this.pending; this.pending = null; this.flight = null; this.shoot(shot, t); }
    if (!this.p || !this.det.T || this.flight || this.up > 0) return;
    this.neutral = lerp(this.neutral ?? this.midX, this.midX, 1 - Math.exp(-dt / 9));
    const off = (this.midX - this.neutral) / this.det.T, step = Math.sign(off) * clamp((Math.abs(off) - 0.2) / 0.6, 0, 1);
    if (this.side === 1) { this.x = clamp(this.x - step * SLIDE * dt, -4.5, 4.5); return; } // facing away from the rim: right is -x
    if (!this.mine || t - this.pushedAt > 0.9) return;    // no walking with the ball
    this.x = clamp(this.x + step * RUN * dt, -5, 5);
    const block = this.guarded(t) && this.z - this.opp.z < GAP * 0.86;
    if (!block) this.z = Math.max(1.5, this.z - (this.guarded(t) ? 0.75 : RUN) * dt);
    if (this.z < 2.6) this.x *= Math.exp(-dt * 1.2);
  }

  // ---- the opponent ----
  rival(t, dt) {
    const o = this.opp, live = this.state === 'live', left = CLOCK - (t - this.clockAt);
    if (live && left <= 0 && (this.mine || this.ball.st === 'opp') && !this.flight && !o.shoot) { this.say(`${CLOCK} 秒違例`, t, C.line); play('buzzer'); this.dead(1 - this.side, t); }
    let tx = o.x, tz = o.z, fast = 2.1;
    if (this.side === 0) {
      tz = clamp(this.z - GAP, 0.7, 7); tx = this.laneX(tz);
      if (o.act?.kind === 'stumble' && t < this.beatUntil) { tx = this.x + o.slip * 1.7; tz = this.z - 1.6; fast = 2.6; }
    } else if (this.ball.st === 'opp' && live) {
      if (o.shoot) {
        if (!o.shoot.done && t - o.shoot.t > WINDUP) { o.shoot.done = true; this.rivalShot(t); }
      } else {
        if (t > o.think) { o.tx = clamp((Math.random() * 2 - 1) * 2.6, -2.6, 2.6); o.think = t + 1 + Math.random() * 1.2; }
        tx = o.tx; tz = Math.max(4.6, o.z - 0.5); fast = 1.7;
        const free = Math.abs(o.x - this.x) > 1.15;
        o.open = free ? o.open ?? t : null;
        if ((free && t - o.open > 0.9) || t > o.shootAt) { o.shoot = { t, free }; o.think = t + 9; }
      }
      if (!o.shoot) this.z = lerp(this.z, o.z - GAP, 1 - Math.exp(-dt * 4));
    }
    if (o.shoot) return;
    const dx = tx - o.x, dz = tz - o.z, d = Math.hypot(dx, dz), go = Math.min(d, fast * dt);
    if (d > 0.001) { o.x += dx / d * go; o.z += dz / d * go; }
    o.v = lerp(o.v, dt ? go / dt : 0, 0.2); o.run += go * 3;
  }

  steal(t) {
    if (this.side !== 1 || this.state !== 'live' || this.ball.st !== 'opp' || this.opp.shoot) return;
    if (t - this.reachedAt < 1.1 || t - this.t0 < 0.8) return;
    this.reachedAt = t;
    if (Math.abs(this.opp.x - this.x) > 1.2) return this.say('太遠了，先跟住他', t, C.line);
    if (dribbleHeight(t) > 0.78) return this.say('差一點！', t, C.line);
    this.me.steals++; play('steal'); play('cheer');
    this.possession(0, t); this.beatUntil = t + 2.4; this.z = 6.4;
    Object.assign(this.opp, { x: 2.2, z: 6, act: { kind: 'stumble', t }, slip: 1 });
    this.say('抄到球！', t);
  }

  rivalShot(t) {
    const o = this.opp, close = Math.abs(o.x - this.x) < 1.15, up = this.p && this.upAt != null;
    // A block is hands going up at the shot; standing with the arms raised only bothers it.
    if (close && up && this.upAt > o.shoot.t - 0.15) {
      this.me.blocks++; this.say('火鍋！', t); play('slam'); play('cheer');
      this.ball = { st: 'loose', x: o.x, y: 2.4, z: o.z - 0.5, vx: (Math.random() - 0.5) * 4, vy: 3, vz: 4 };
      return this.dead(0, t, 1.3);
    }
    const chance = close ? (up ? 0.3 : 0.48) : 0.75;
    this.state = 'shot'; play('throw');
    this.launch({ x: o.x, y: 2.5, z: o.z - 0.3 }, Math.random() < chance, { team: 1, pts: Math.hypot(o.x, o.z) >= ARC ? 2 : 1 }, t);
    this.z = Math.max(this.z, 3.2);
    this.face(-1, t);                                  // turn round to watch it
  }

  shoot(shot, t) {
    const D = Math.hypot(this.x, this.z), dist = D < 3.2 ? 'near' : D < ARC ? 'mid' : 'three', first = !this.ref, hot = this.guarded(t) && this.z - this.opp.z < GAP * 1.05;
    this.ref ??= calibrate(shot);
    const power = { near: 0.85, mid: 1, three: 1.2 }[dist];
    const r = resolveShot(first ? { ...shot, speed: this.ref.speed * power, lean: this.ref.lean } : shot, this.ref, dist, this.level);
    const made = r.err * (hot && !first ? 1.5 : 1) <= 1;
    this.me.shots++; this.state = 'shot'; this.bounce = null; play('throw');
    this.launch({ x: this.x, y: 2.15, z: this.z - 0.9 }, made, { team: 0, me: true, pts: D >= ARC ? 2 : 1, from: this.hand(), off: r.dx, why: r.made ? '被干擾了，換手過掉他再投' : { short: '太短', long: '太大力', left: '偏左', right: '偏右' }[r.reason] }, t);
  }

  launch(p, made, more, t) {
    const top = Math.max(p.y, RIM) + 0.95 + p.z * 0.06, up = Math.sqrt(2 * G * (top - p.y)), T = up / G + Math.sqrt(2 * (top - RIM) / G);
    const miss = made ? 0 : (Math.random() < 0.5 ? -1 : 1) * 0.24, tx = made ? clamp((more.off ?? 0) * 0.05, -0.05, 0.05) : miss;
    this.ball = { st: 'arc', t, T, ...p, vx: (tx - p.x) / T, vy: up, vz: -p.z / T, made, ...more };
  }
  scored(team, pts, me, t, s) {
    this.score[team] += pts; if (me) this.me.pts += pts;
    this.say(`${s}  +${pts}`, t, team ? C.line : C.sun); if (!team) play('cheer');
    this.dead(1 - team, t, 1.7);
  }
  dead(next, t, wait = 1.3) { this.state = 'dead'; this.nextSide = next; this.nextAt = t + wait; }

  /** The jump to the rim: your eyes come up level with it, and drop back after the slam. */
  lift(t, dt) {
    const f = this.flight;
    if (f) {
      const u = clamp((t - f.t) / 0.26, 0, 1), rise = 1 - (1 - u) ** 2, held = f.slam ? t - f.slam : 0;
      this.up = lerp(f.up, 1.62, rise); this.z = lerp(f.z, 1.25, smooth(u)); this.x = lerp(f.x, 0, smooth(u));
      if (f.slam ? held > 0.45 : this.det.state !== 'air' && this.det.state !== 'slam') { this.flight = null; this.vy = 0; }
    } else if (this.up > 0) {
      this.vy += 11 * dt; this.up -= this.vy * dt; this.z = Math.min(2.2, this.z + dt * 1.5);
      if (this.up <= 0) { this.up = 0; play('bounce'); }
    }
  }

  fly(t, dt) {
    const b = this.ball;
    if (this.bounce && !this.floorHit && t - this.bounce.t > 0.17) { this.floorHit = true; play('bounce'); }
    if (b.st === 'slam' && t - b.t >= b.dur) this.ball = { st: 'net', x: 0, y: RIM, z: 0, vx: 0, vy: -3.2, vz: 0 };
    if (!['arc', 'net', 'loose'].includes(b.st)) return;
    b.vy -= G * dt;
    if (b.st === 'net' && b.y > RIM - 0.45) b.vy = Math.max(b.vy, -3.4);
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (b.st === 'arc' && t - b.t >= b.T) {
      Object.assign(b, { y: RIM, z: 0 });
      if (b.made) {
        this.ball = { st: 'net', x: b.x, y: RIM, z: 0, vx: 0, vy: -2.2, vz: 0 }; this.netAt = t; play('swish');
        if (b.me) this.me.made++;
        this.scored(b.team, b.pts, b.me, t, b.team ? '對手得分' : '你投進了');
      } else {
        this.ball = { ...b, st: 'loose', vx: b.x * 5, vy: 3.4, vz: 2.6 + Math.random() * 1.4, boardAt: t + 0.75 }; play('rim');
        this.say(b.me ? b.why : '沒進，舉手搶籃板！', t, C.line);
      }
    }
    if (b.y < BALL && b.vy < 0) { b.y = BALL; b.vy *= -0.62; if (b.vy > 1) play('bounce'); b.vx *= 0.8; b.vz *= 0.8; }
    if (b.boardAt && t > b.boardAt) {
      b.boardAt = null;
      const mine = Math.random() < (this.p && this.handler.calling ? 0.85 : b.team ? 0.4 : 0.2);
      if (mine) { this.me.boards++; this.say('你搶到籃板！', t); } else this.say('對手搶到籃板', t, C.line);
      this.dead(mine ? 0 : 1, t, 0.6);
    }
  }

  // ---- drawing: a small pinhole camera ----
  get F() { return Math.min(this.H, this.W * 1.1) * 1.04; }
  /** Near the rim you look up at it, so it stays in the picture. */
  get horizon() { return this.H * (this.look < 0 ? lerp(0.63, 0.86, clamp((5 - this.z) / 3, 0, 1) * (1 - clamp(this.up / 1.3, 0, 1))) + 0.04 * clamp(this.up / 1.3, 0, 1) : 0.5); }
  depth(z) { return this.look < 0 ? this.z - z : z - this.z; }
  at(x, y, z) {
    const d = Math.max(0.12, this.depth(z)), k = this.F / d;
    return { x: this.W / 2 - this.look * (x - this.x) * k, y: this.horizon - (y - EYE - this.up) * k, k };
  }
  shape(g, pts, close) {
    const near = 0.4, out = [];
    for (let i = 0; i < pts.length - (close ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], da = this.depth(a[1]), db = this.depth(b[1]);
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
    const wall = this.look < 0 ? -4 : 18, base = this.at(this.x, 0, wall).y, src = this.arena.height * 0.74, h = Math.max(base + 2, H * 0.56), w = W * Math.max(1.12, h / (H * 0.74));
    g.fillStyle = '#07142f'; g.fillRect(0, 0, W, H);
    g.drawImage(this.arena, 0, 0, this.arena.width, src, (W - w) / 2 + clamp(this.x * this.look * 0.02, -0.05, 0.05) * W, base - h, w, h);
    g.fillStyle = C.clay; g.fillRect(0, base, W, H - base);
    g.strokeStyle = C.line;
    const line = (pts, close) => { this.shape(g, pts, close); g.lineWidth = Math.max(3, W / 240); g.stroke(); };
    const round = (cx, cz, r, a0, a1) => Array.from({ length: 41 }, (_, i) => { const a = lerp(a0, a1, i / 40); return [cx + Math.cos(a) * r, cz + Math.sin(a) * r]; });
    this.shape(g, [[-2.45, -1.2], [2.45, -1.2], [2.45, 4.6], [-2.45, 4.6]], true); g.fillStyle = C.blue; g.fill(); line([[-2.45, -1.2], [2.45, -1.2], [2.45, 4.6], [-2.45, 4.6]], true);
    line(round(0, 4.6, 1.8, 0, Math.PI)); line([[ARC, -1.2], ...round(0, 0, ARC, 0, Math.PI), [-ARC, -1.2]]);
    line([[-7.5, -1.2], [7.5, -1.2], [7.5, 12.8], [-7.5, 12.8]], true); line(round(0, 12.8, 1.8, 0, Math.PI * 2));
  }

  hoop(g, layer, t) {
    if (this.look > 0) return;
    const q = this.at(0, RIM, 0), since = t - this.slamAt, swing = t - this.netAt, w = 0.45 * q.k;
    if (layer === 'back') { // the post, behind the board
      const foot = this.at(0, 0, -1.8), top = this.at(0, RIM + 0.3, -1.8), s = foot.k * 0.2;
      g.fillStyle = C.night; g.fillRect(foot.x - s / 2, top.y, s, foot.y - top.y); g.fillStyle = C.clayDeep; g.fillRect(foot.x - s * 0.9, lerp(top.y, foot.y, 0.45), s * 1.8, (foot.y - top.y) * 0.55);
    }
    drawHoop(g, q.x, q.y, w, layer, { sway: swing < 0 ? 0 : Math.sin(swing * 13) * 1.1 * Math.exp(-swing * 2.6), dip: since < 0 ? 0 : 0.16 * Math.exp(-since * 5) * Math.cos(since * 24), flash: since < 0 ? 0 : Math.exp(-since * 5) });
  }

  rivalPose(t) {
    const o = this.opp, T = 0.52 * this.at(o.x, 0, o.z).k, foot = this.at(o.x, 0, o.z), at = { x: foot.x, y: foot.y - 1.66 * T, T };
    const go = clamp(o.v / 1.2, 0, 1), s = Math.sin(o.run * 2.2);
    let q = GUARD;
    if (o.shoot) q = shotMove(Math.min(0.2 + (t - o.shoot.t), 1.7));
    else if (o.act?.kind === 'stumble' && t - o.act.t < 1) q = { crouch: 0.45, R: [0.8, 0.2], L: [-0.85, -0.2], kneeL: 0.25 };
    else if (this.ball.st === 'opp') q = dribblePose(t, 'R');
    else if (this.pending || this.ball.st === 'arc') q = HANDS_UP;
    if (go > 0.05 && !o.shoot) q = { ...q, kneeL: 0.6 * go * Math.max(0, s), kneeR: 0.6 * go * Math.max(0, -s) };
    return { p: pose(q, at), T, foot };
  }
  drawRival(g, t) {
    if (this.depth(this.opp.z) < 0.7) return;
    const { p, T, foot } = this.rivalPose(t);
    g.fillStyle = 'rgba(8,18,46,.4)'; g.beginPath(); g.ellipse(foot.x, foot.y, T * 0.85, T * 0.16, 0, 0, 7); g.fill();
    drawFigure(g, p, T, { shirt: C.sun, ink: C.ink, band: C.night, num: '1', skin: '#b97a50' });
    if (this.ball.st !== 'opp') return;
    const w = p[J.wrR], r = BALL * 2 * T;
    if (this.opp.shoot) drawBall(g, w.x, w.y - r * 0.8, r); else drawBall(g, w.x + 0.05 * T, lerp(foot.y - r, w.y + r * 0.8, dribbleHeight(t)), r, t * 5);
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
  held(t) {
    const b = this.bounce, floor = this.H * 1.04;
    if (!b) return this.hand();
    const u = t - b.t, w = this.wrist(b.hand), h = { x: w.x, y: w.y + Math.min(this.W, this.H) * 0.07 };
    if (u < 0.17) return { x: h.x, y: lerp(h.y, floor, (u / 0.17) ** 1.4) };
    if (u < 0.4) return { x: h.x, y: lerp(floor, h.y, 1 - (1 - (u - 0.17) / 0.23) ** 1.6) };
    return u < 1.2 ? h : this.hand();
  }

  drawHands(g, t) {
    const { W, H } = this, u = Math.min(W, H), r = u * 0.075;
    const ball = this.mine ? this.held(t) : this.ball.st === 'slam' ? this.slamBall(t) : null;
    if (ball) drawBall(g, ball.x, ball.y, r, this.bounce ? t * 5 : 0);
    if (!this.p) return;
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
  slamBall(t) { const f = smooth((t - this.ball.t) / this.ball.dur), h = this.hand(), q = this.at(0, RIM, 0); return { x: lerp(h.x, q.x, f), y: lerp(h.y, q.y, f) }; }

  flyer(g, t) {
    const b = this.ball;
    if (!['arc', 'net', 'loose'].includes(b.st) || this.depth(b.z) < 0.3) return;
    const q = this.at(b.x, b.y, b.z);
    let r = BALL * q.k;
    if (b.from) { // out of your own hands, into the distance
      const f = smooth((t - b.t) / 0.3); q.x = lerp(b.from.x, q.x, f); q.y = lerp(b.from.y, q.y, f); r = lerp(Math.min(this.W, this.H) * 0.075, r, f);
    }
    drawBall(g, q.x, q.y, r, t * 6);
  }

  draw(g, t) {
    const { W } = this, turn = clamp((t - this.turnAt) / TURN, 0, 1), since = t - this.slamAt, shake = since > 0 ? Math.exp(-since * 8) * 12 : 0;
    g.save();
    if (turn < 1) g.translate((1 - smooth(turn)) * W * 0.9, 0);  // the head coming round
    g.translate(Math.sin(t * 91) * shake, Math.cos(t * 77) * shake);
    this.room(g);
    if (turn < 1) { g.save(); g.translate(-W, 0); this.room(g); g.restore(); }
    const inHoop = this.ball.st === 'net' || (this.ball.st === 'arc' && this.ball.z < 0.4), far = this.depth(this.ball.z ?? 0) > this.depth(this.opp.z);
    this.hoop(g, 'back', t);
    if (inHoop) this.flyer(g, t);
    this.hoop(g, 'front', t);
    if (!inHoop && far) this.flyer(g, t);
    this.drawRival(g, t);
    if (!inHoop && !far) this.flyer(g, t);
    g.restore();
    this.drawHands(g, t);
    this.hud(g, t);
  }

  coach(t) {
    if (!this.p) return '看不到你，回到畫面中間';
    if (this.state !== 'live') return null;
    if (this.side) {
      if (this.opp.shoot) return '他要投了，舉手封蓋！';
      return Math.abs(this.opp.x - this.x) > 0.9 ? (this.opp.x < this.x ? '往右踏步跟住他' : '往左踏步跟住他') : '球離手時伸手一撥，把球抄走';
    }
    if (this.z < DUNK_FROM) return '跳起來灌籃！';
    if (t - this.pushedAt > 1.1) return '上下拍球往前運，或直接投籃';
    return this.guarded(t) ? '換一隻手運球就能過人' : '前面沒人了，繼續運球！';
  }

  hud(g, t) {
    const { W, H } = this, w = 262, clock = CLOCK - (t - this.clockAt), src = this.session.source;
    plate(g, 14, 14, w / 2, 104, C.clay, 8); plate(g, 14 + w / 2, 14, w / 2, 104, C.sun, 8);
    ['你', '對手'].forEach((n, i) => { const x = 14 + w * (0.25 + i * 0.5), fill = i ? C.ink : C.line; text(g, n, x, 33, 18, { fill, weight: 700 }); text(g, String(this.score[i]), x, 80, 68, { fill, font: NUM }); });
    drawClock(g, W, this.session.left);
    if (this.live && this.state === 'live') { plate(g, W / 2 + 74, 14, 58, 64, clock < 4 ? C.clay : C.night, 8); text(g, String(Math.max(0, Math.ceil(clock))), W / 2 + 103, 49, 44, { font: NUM }); }
    // yourself, small, to see that the camera still has all of you
    const pw = Math.min(W * 0.17, 190), k = pw / W, ph = H * k, px = W - 14 - pw;
    plate(g, px - 4, 10, pw + 8, ph + 8, C.night, 8);
    g.save(); g.beginPath(); g.rect(px, 14, pw, ph); g.clip(); g.translate(px, 14); g.scale(k, k); src.drawScene(g); g.restore();
    const n = this.note;
    if (n && t - n.t < 1.5) {
      g.globalAlpha = clamp((1.5 - (t - n.t)) * 4, 0, 1);
      text(g, n.s, W / 2, Math.max(H * 0.25, 190), Math.min(W * 0.075, 74) * (1 + 0.35 * Math.exp(-(t - n.t) * 10)), { fill: n.fill, stroke: C.night, max: W * 0.7 });
      g.globalAlpha = 1;
    }
    const tip = this.live && this.session.phase === 'play' ? this.coach(t) : null;
    if (tip) {
      const s = Math.min(W * 0.036, 30); g.font = `900 ${s}px sans-serif`;
      const tw = g.measureText(tip).width + s * 1.6, y = Math.max(H * 0.15, 112);
      plate(g, W / 2 - tw / 2, y - s * 0.85, tw, s * 1.7, 'rgba(12,35,80,.88)', 8); text(g, tip, W / 2, y, s, { max: W * 0.7 });
    }
  }

  // ---- the demo player ----
  simPose(t) {
    if (this.sim) { const u = t - this.sim.t; if (u < this.sim.len) return { q: this.sim.q(u), dx: this.sim.dx }; this.sim = null; this.rest = t + 0.4; }
    if (!this.live || t < (this.rest ?? 0)) return { q: {}, dx: 0 };
    const start = (q, len, dx = 0, from = 0) => { this.sim = { t: t - from, len, q, dx }; return { q: q(from), dx }; };
    if (this.state === 'live' && this.side === 0 && this.mine) {
      if (this.me.shots < this.me.dunks && t - this.gotAt > 1.2) return start((u) => shotMove(u, 1), 2.2, 0, 0.4);
      if (this.z < DUNK_FROM - 0.2) return start(MOVES[Object.keys(DUNKS)[(this.me.dunks + 1) % 3]], MOVE_TIME, 0, 0.45);
      return { q: dribblePose(t, (t - this.gotAt) % 2 < 1 ? 'R' : 'L'), dx: 0 };
    }
    if (this.state === 'live' && this.side === 1) {
      const o = this.opp, dx = clamp((this.x - o.x) * 1.4, -1, 1);
      if (!o.shoot && this.me.blocks > this.me.steals && t - this.t0 > 1.6 && Math.abs(o.x - this.x) < 1 && dribbleHeight(t + 0.1) < 0.6 && t - this.reachedAt > 1.2) return start(reachPose, 0.5, dx);
      return { q: o.shoot && t - o.shoot.t > 0.5 ? HANDS_UP : GUARD, dx };
    }
    return { q: this.ball.boardAt ? CALL : {}, dx: 0 };
  }

  summary() { return { kind: 'one', cards: [{ name: '你', score: this.score[0], me: this.me }, { name: '對手', score: this.score[1] }] }; }
}
