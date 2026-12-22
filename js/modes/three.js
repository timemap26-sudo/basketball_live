import { J, clamp, lerp, mid, smooth } from '../logic/geometry.js';
import { ShotDetector, calibrate, resolveShot } from '../logic/shot.js';
import { DUNKS } from '../logic/dunk.js';
import { MOVES, MOVE_TIME, pose, shotMove, dribblePose, CALL, GUARD, HANDS_UP, reachPose } from '../logic/moves.js';
import { C, NUM, drawBall, drawFigure, drawSideHoop, paintArena, text, plate } from '../draw.js';
import { drawClock } from '../session.js';
import { play } from '../audio.js';
import { DunkMode } from './dunk.js';
import { Swipe } from '../logic/handle.js';

// Half court, one basket, 3x3 rules: 1 point inside the arc, 2 from behind it, 12-second clock, first to 21.
// Distances are in torso lengths (T). z is depth: 0 far side, 1 near the camera.
const ARC = 5.4, CLOCK = 12, WIN = 21, ME = 0.8, RIM_Z = 0.45;
const RUN = 3.3, AI_RUN = 2.7;
const DUNK_FROM = 3;                                   // how close a jump becomes a dunk
const WINDUP = 0.95;                                   // an AI shooter's warning before the ball leaves
const SPOTS = [[6.9, 0.22], [2.4, 0.02], [4.6, 0.08], [6.0, 0.3], [1.6, 0.16]];

/** You, two teammates and three defenders. The dunk flight is DunkMode's. */
export class ThreeMode extends DunkMode {
  constructor({ level }) {
    super({ target: null, names: ['我們'], contest: false });
    this.level = level;
    this.score = [0, 0];
    this.me = { pts: 0, dunks: 0, made: 0, shots: 0, beat: 0, blocks: 0, boards: 0, steals: 0 };
    this.ref = null;
  }

  // ---- what DunkMode's flight needs to know about this court ----
  get cut() { return true; }                           // always on the arena; a slow iPad draws a puppet instead
  get T() { return Math.min(this.H * 0.1, this.W * 0.1); }
  floorAt(z) { return this.H * lerp(0.795, 0.955, z); }
  get floor() { return this.floorAt(ME); }
  get homeX() { return this.px; }
  rim() { return { x: this.W * 0.78, y: this.floorAt(RIM_Z) - 5.1 * this.T, w: this.T }; }
  frameUp() {}
  measure() {
    super.measure();
    const x = mid(this.p[J.hipL], this.p[J.hipR]).x;
    if (this.det.state !== 'air' && this.det.state !== 'slam') this.midX = x;   // your steps become running, below
    if (!this.live) this.neutral = this.neutral === null ? x : lerp(this.neutral, x, 0.1);
  }

  begin(turn) {
    super.begin(turn);
    this.shot = new ShotDetector();
    this.swipe = new Swipe(); this.reachedAt = -9;
    this.neutral = null;
    this.note = null; this.arcs = null; this.pending = null; this.beatUntil = -9; this.pushedAt = -9;
    const man = (team, num) => ({ team, num, x: 0, z: 0.5, tx: 0, tz: 0.5, run: Math.random() * 6, v: 0, shoot: null, act: null, think: 0 });
    this.mates = [man(0, '11'), man(0, '24')];
    this.foes = [man(1, '3'), man(1, '8'), man(1, '30')];
    this.gb = { st: 'dead', x: 0, y: 0 };
    this.state = 'dead';
    this.placed = false;
  }
  go() { super.go(); this.shot.reset(); this.possession(0, this.now ?? 0, true); }
  over() { return Math.max(...this.score) >= WIN; }

  /** Everyone to their places; the ball goes to a teammate, or to the opponent you guard. */
  possession(side, t, jump = false) {
    const { T } = this, R = this.rim().x;
    this.side = side; this.state = 'live'; this.t0 = t; this.clockAt = t; this.pending = null;
    this.holder = side ? this.foes[0] : this.mates[0];
    this.gb = { st: 'ai', x: 0, y: 0 }; this.bounce.stop();
    const put = (m, d, z) => { m.tx = R - d * T; m.tz = z; m.shoot = null; m.act = null; m.think = t + 2 + Math.random() * 2; if (jump) { m.x = m.tx; m.z = z; } };
    if (side) { put(this.foes[0], 7, 0.62); put(this.foes[1], 4.4, 0.08); put(this.foes[2], 1.9, 0.02); this.foes[0].shootAt = t + 4 + Math.random() * 2.5; } else { put(this.mates[0], 6.9, 0.22); put(this.mates[1], 2.4, 0.02); this.mates[0].shootAt = t + 9; }
    if (jump) { this.px = R - (side ? 3.4 : 5.7) * T; this.foes.forEach((f, i) => { if (!side) { const g = this.guardSpot(i); f.x = g.x; f.z = g.z; } }); this.mates.forEach((f, i) => { if (side) { f.x = R - 3 * T; f.z = 0.1 * i; } }); }
  }

  guardSpot(i) {
    const { T } = this, R = this.rim().x, m = i === 0 ? { x: this.px, z: ME } : this.mates[i - 1];
    return { x: m.x + clamp((R - m.x) * 0.3, 0.5 * T, 1.55 * T), z: i === 0 ? ME - 0.1 : m.z + 0.09 };
  }

  get mine() { return this.gb.st === 'me'; }
  /** Is a defender in my face? Only one who is between me and the rim counts. */
  guarded(t) { const d = this.foes[0].x - this.px; return t > this.beatUntil && d > -0.3 * this.T && d < 1.7 * this.T; }
  say(s, t, fill = C.sun) { this.note = { s, t, fill }; }

  // ---- every frame ----
  update(t, dt, people, fresh, live) {
    const src = this.session.source;
    this.now = t;
    if (!this.placed && this.W) { this.placed = true; this.possession(0, t, true); }
    if (fresh && src.live && !this.plain && this.live && src.cost > 95) this.plain = true;
    if (fresh && people[0]) {
      this.p = people[0]; this.seen = t;
      const dunk = this.det.update(this.p, t), shot = this.shot.update(this.p, t), push = this.handler.update(this.p, t), swipe = this.swipe.update(this.p, t);
      this.measure();
      const up = Math.min(this.p[J.wrL].y, this.p[J.wrR].y) < this.p[J.nose].y;
      this.upAt = up ? this.upAt ?? t : null;
      if (live) { this.act(t, dunk, shot, push); if (swipe) this.steal(t); }
    }
    if (t - (this.seen ?? t) > 1) this.p = null;
    if (live) { this.walk(t, dt); this.think(t, dt); }
    this.move(t, dt);
    this.fly3(t, dt);
    const since = t - this.slamAt, swing = t - (this.netAt ?? -9);
    this.fx = {
      bend: since < 0 ? 0 : since < 0.42 ? 0.34 * smooth(since / 0.07) : 0.3 * Math.exp(-(since - 0.42) * 5) * Math.cos((since - 0.42) * 34),
      rattle: since < 0 ? 0 : Math.sin(since * 46) * Math.exp(-since * 4),
      sway: Math.sin(swing * 13) * 1.1 * Math.exp(-swing * 2.6), flash: since < 0 ? 0 : Math.exp(-since * 5), floor: this.floorAt(RIM_Z),
    };
    for (const d of this.dust) { d.x += d.vx * dt; d.y += d.vy * dt; d.a -= dt * 1.7; }
    this.dust = this.dust.filter((d) => d.a > 0);
    if (live && this.state === 'dead' && t > this.nextAt) this.possession(this.nextSide, t);
  }

  /** What the player's body just did. */
  act(t, dunk, shot, push) {
    const { T } = this, near = this.rim().x - this.px < DUNK_FROM * T;
    if (push && this.mine && !this.flight) {
      this.bounce.push(push.hand, t);
      this.pushedAt = t;
      const d = this.foes[0].x - this.px;
      if (push.cross && t > this.beatUntil + 0.6 && d > -0.3 * T && d < 2.4 * T) {
        this.beatUntil = t + 1.5; this.foes[0].act = { kind: 'stumble', t }; this.me.beat++;
        this.say('過人！', t); play('cheer');
      }
    }
    if (dunk?.type === 'takeoff' && this.mine && near) {
      this.bounce.stop(); this.flight = { t, x: this.px, y: this.fly }; this.vy = 0; this.puff(this.px); play('throw');
    }
    if (dunk?.type === 'slam' && this.mine && (near || this.flight)) {
      const side = this.reach(), at = this.view(this.hand(side)), h = this.rim(), v = dunk.speed * this.det.T * this.k;
      const dur = clamp(Math.max((h.y - at.y) / v, Math.abs(h.x - at.x) / (7 * h.w)), 0.02, 0.09);
      this.slamAt = this.netAt = t + dur;
      this.flight ??= { t, x: this.px, y: this.fly };
      Object.assign(this.flight, { slam: true, hand: side, fly: this.fly });
      this.gb = { st: 'slam', t, dur, side, x: at.x, y: at.y, vy: clamp(v, this.H * 0.75, this.H * 1.5) };
      this.pending = null; this.me.dunks++;
      play('slam');
      this.scored(0, 1, true, t, '灌進！');
    }
    if (dunk?.type === 'result' && t - this.slamAt < 0.9) this.say(DUNKS[dunk.kind].name, t);
    // Close in, wait a moment: a hand going up may be the start of a dunk.
    if (shot?.type === 'release' && this.mine) { if (near) this.pending = { shot, t }; else this.shoot(shot, t); }
  }

  /** Close enough, and the ball out of his hand: it is yours. Too early or too late leaves you standing. */
  steal(t) {
    const f = this.foes[0];
    if (this.side !== 1 || this.state !== 'live' || this.gb.st !== 'ai' || this.holder !== f || f.shoot) return;
    if (t - this.reachedAt < 1.1 || t - this.t0 < 0.8 || Math.abs(this.px - f.x) > 2 * this.T) return;
    this.reachedAt = t;
    if (dribbleHeight(t) > 0.78) { this.say('差一點！', t, C.line); return; }
    this.me.steals++; play('steal'); play('cheer');
    this.possession(0, t);
    this.holder = null; this.gb = { st: 'me' }; this.gotAt = t; this.beatUntil = t + 1.8;
    f.act = { kind: 'stumble', t };
    this.say('抄到球！', t);
  }

  /** Your steps left and right run the player along the court. */
  walk(t, dt) {
    if (this.pending && t - this.pending.t > 0.5 && this.mine) { const { shot } = this.pending; this.pending = null; this.fall(); this.shoot(shot, t); }
    // det.T is 0 from the whistle until the next camera frame.
    if (!this.p || !this.det.T || this.flight || this.fly > 0) return;
    // People drift while playing; without this the player would keep running on their own.
    this.neutral = lerp(this.neutral ?? this.midX, this.midX, 1 - Math.exp(-dt / 9));
    const { T } = this, R = this.rim().x, off = (this.midX - this.neutral) / this.det.T;
    const push = Math.sign(off) * clamp((Math.abs(off) - 0.22) / 0.7, 0, 1), dribbling = t - this.pushedAt < 0.9;
    let v = push * RUN;
    if (this.mine) {
      if (!dribbling) v = 0;                             // no walking with the ball
      else if (push > -0.1) v = Math.max(v, 1.15);        // dribbling alone already works its way in
    }
    this.v = v;
    let x = this.px + v * T * dt;
    if (this.mine && t > this.beatUntil && this.px <= this.foes[0].x - 0.7 * T) x = Math.min(x, Math.max(this.px, this.foes[0].x - 0.75 * T));
    this.px = clamp(x, this.W * 0.07, R - 0.9 * T);
  }

  // ---- the other five ----
  think(t, dt) {
    const { T } = this, R = this.rim().x, live = this.state === 'live';
    const clock = CLOCK - (t - this.clockAt);
    if (live && clock <= 0 && this.gb.st !== 'pass' && this.gb.st !== 'arc' && !this.flight) { this.say('12 秒違例', t, C.line); play('buzzer'); this.dead(1 - this.side, t); }

    if (this.side === 0) {
      this.foes.forEach((f, i) => { const g = this.guardSpot(i); f.tx = g.x; f.tz = g.z; });
      this.mates.forEach((m, i) => {
        if (t > m.think && this.holder !== m) { const free = SPOTS.filter((_, n) => n % 2 === i % 2); const s = free[(Math.random() * free.length) | 0]; m.tx = R - s[0] * T; m.tz = s[1]; m.think = t + 2 + Math.random() * 2.5; }
        if (this.holder === m && live && this.gb.st === 'ai') {
          if (this.handler.calling && this.p && !m.shoot) this.pass(m, t);
          else if (t > m.shootAt && !m.shoot) m.shoot = { t };
        }
      });
    } else {
      const f = this.foes[0];
      if (live && this.gb.st === 'ai' && !f.shoot) {
        if (t > f.think) { f.tx = R - (2.6 + Math.random() * 3.8) * T; f.think = t + 0.9 + Math.random() * 1.2; }
        if (t > f.shootAt && Math.abs(f.x - f.tx) < T) { f.shoot = { t }; f.tx = f.x; }
      }
      [this.foes[1], this.foes[2]].forEach((m, i) => { if (t > m.think) { const s = SPOTS[(i * 2 + ((Math.random() * 2) | 0)) % 5]; m.tx = R - s[0] * T; m.tz = Math.min(s[1], 0.2); m.think = t + 2 + Math.random() * 2; } });
      this.mates.forEach((m, i) => { const a = this.foes[i + 1]; m.tx = a.x + clamp((R - a.x) * 0.3, 0.6 * T, 1.4 * T); m.tz = a.z + 0.1; });
    }
    for (const m of [...this.mates, ...this.foes]) {
      if (m.shoot) {
        m.v = 0;
        if (!m.shoot.done && t - m.shoot.t > WINDUP) { m.shoot.done = true; this.aiShot(m, t); }
        if (t - m.shoot.t > WINDUP + 0.7) m.shoot = null;
        continue;
      }
      const slow = m.act?.kind === 'stumble' && t - m.act.t < 1.1 ? 0.12 : 1;
      const gap = m.tx - m.x, step = Math.sign(gap) * Math.min(Math.abs(gap), AI_RUN * T * dt * slow);
      m.x += step; m.v = lerp(m.v, dt ? step / dt / T : 0, 0.2); m.run += Math.abs(step) / T * 3.2;
      m.z += clamp(m.tz - m.z, -dt * 0.35, dt * 0.35);
    }
  }

  chest(m) { return { x: m.x, y: this.floorAt(m.z) - 2.35 * this.T * scale(m.z) }; }

  pass(m, t) {
    const a = this.chest(m);
    this.gb = { st: 'pass', t, x0: a.x, y0: a.y, x: a.x, y: a.y, dur: clamp(Math.abs(m.x - this.px) / (13 * this.T), 0.26, 0.55) };
    m.act = { kind: 'pass', t };
    this.holder = null;
    this.say('傳給你！', t); play('throw');
  }

  aim(from, off, G = this.H * 2.9) {
    const h = this.rim(), top = Math.min(from.y, h.y - h.w * 0.6) - this.H * 0.07;
    const up = Math.sqrt(2 * (from.y - top) / G), down = Math.sqrt(2 * (h.y - top) / G), x1 = h.x + off * h.w;
    return { x: from.x, y: from.y, vx: (x1 - from.x) / (up + down), vy: -up * G, G, T: up + down, off };
  }

  shoot(shot, t) {
    const { T } = this, d = (this.rim().x - this.px) / T, dist = d < 3 ? 'near' : d < ARC ? 'mid' : 'three';
    const first = !this.ref, hot = this.guarded(t);
    this.ref ??= calibrate(shot);
    const power = { near: 0.85, mid: 1, three: 1.2 }[dist];
    const r = resolveShot(first ? { ...shot, speed: this.ref.speed * power, lean: this.ref.lean } : shot, this.ref, dist, this.level);
    const made = r.err * (hot && !first ? 1.5 : 1) <= 1;
    const from = this.view(this.hand(shot.hand)), pts = d >= ARC ? 2 : 1;
    const why = r.made ? '被干擾了，先運球過人' : { short: '太短', long: '太大力', left: '偏左', right: '偏右' }[r.reason];
    this.me.shots++;
    this.gb = { st: 'arc', t, ...this.aim(from, made ? clamp(r.dz * 0.1, -0.15, 0.15) : (r.dz < 0 ? -1 : 1) * (0.5 + Math.min(0.5, r.err * 0.2))), made, pts, team: 0, me: true, why };
    this.bounce.stop();
    this.holder = null; this.state = 'shot'; play('throw');
  }

  aiShot(m, t) {
    const { T } = this, p = this.poseOf(m, t), from = { x: p[J.wrR].x, y: p[J.wrR].y - 0.2 * T }, pts = (this.rim().x - m.x) / T >= ARC ? 2 : 1;
    this.holder = null; this.state = 'shot'; play('throw');
    let chance = m.team ? 0.62 : 0.5;
    if (m === this.foes[0] && this.p && Math.abs(this.px - m.x) < 1.7 * T) {
      // A block is a hand going up at his shot; standing with arms raised only bothers him.
      if (this.upAt != null && this.upAt > m.shoot.t - 0.15) {
        this.me.blocks++; this.say('火鍋！', t); play('slam'); play('cheer');
        this.gb = { st: 'loose', t, x: from.x, y: from.y, vx: -this.W * 0.22, vy: -this.H * 0.35, G: this.H * 2.4 };
        this.dead(0, t, 1.5);
        return;
      }
      chance = 0.36;
    }
    const made = Math.random() < chance;
    this.gb = { st: 'arc', t, ...this.aim(from, made ? 0 : (Math.random() < 0.5 ? -1 : 1) * 0.55), made, pts, team: m.team };
  }

  scored(team, pts, me, t, s) {
    this.score[team] += pts;
    if (me) this.me.pts += pts;
    this.say(`${s}  +${pts}`, t, team ? C.line : C.sun);
    if (!team) play('cheer');
    this.dead(1 - team, t, 1.7);
  }
  dead(next, t, wait = 1.3) { this.state = 'dead'; this.nextSide = next; this.nextAt = t + wait; this.holder = null; }

  // ---- the ball ----
  fly3(t, dt) {
    const b = this.gb, h = this.rim(), { T } = this, r = 0.25 * T;
    if (b.st === 'pass') {
      const u = (t - b.t) / b.dur, to = this.p ? this.view(this.hand()) : { x: this.px, y: this.floor - 2.3 * T };
      b.x = lerp(b.x0, to.x, u); b.y = lerp(b.y0, to.y, u) - Math.sin(Math.min(u, 1) * Math.PI) * 0.35 * T;
      if (u >= 1) { this.gb = { st: 'me' }; this.clockAt = Math.max(this.clockAt, t - 4); this.gotAt = t; play('bounce'); }
    } else if (b.st === 'arc') {
      if (t - b.t >= b.T) {
        b.x = h.x + b.off * h.w; b.y = h.y;
        if (b.made) {
          this.gb = { st: 'net', t, x: b.x, y: b.y, vx: 0, vy: this.H * 0.4, G: this.H * 2.4 }; this.netAt = t; play('swish');
          if (b.me) this.me.made++;
          this.scored(b.team, b.pts, b.me, t, b.team ? '對手得分' : b.me ? '你投進了' : '隊友得分');
        } else {
          this.gb = { st: 'loose', t, x: b.x, y: b.y, vx: -(0.5 + Math.random()) * 1.6 * T, vy: -this.H * 0.42, G: this.H * 2.4, board: true, team: b.team, me: b.me }; play('rim');
          this.say(b.me ? b.why : '沒進，搶籃板！', t, C.line);
        }
      } else { b.vy += b.G * dt; b.x += b.vx * dt; b.y += b.vy * dt; }
    } else if (b.st === 'net' || b.st === 'loose' || b.st === 'slam') {
      const u = b.st === 'slam' ? (t - b.t) / b.dur : 1;
      if (u < 1) { const q = this.p ? this.view(this.hand(b.side)) : b; b.x = lerp(q.x, h.x, smooth(u)); b.y = lerp(Math.min(q.y, h.y), h.y, u); return; }
      if (b.st === 'slam' && !b.in) { b.in = true; b.x = h.x; b.y = h.y; }
      const inNet = b.st !== 'loose' && b.y < h.y + h.w * 0.85;
      b.vy += (b.G ?? this.H * 2.6) * dt; if (inNet) b.vy = Math.min(b.vy, this.H * 0.95);
      b.y += b.vy * dt; b.x += (b.vx ?? 0) * dt;
      const low = this.floorAt(RIM_Z + 0.15) - r;
      if (b.y > low && b.vy > 0) { b.y = low; b.vy *= -0.62; if (b.vy < -150) play('bounce'); }
      if (b.board && t - b.t > 0.75) this.rebound(b, t);
    }
  }

  rebound(b, t) {
    b.board = false;
    if (this.p && Math.abs(this.px - b.x) < 3 * this.T && this.handler.calling) {
      this.me.boards++; this.say('你搶到籃板！', t);
      this.possession(0, t); this.holder = null; this.gb = { st: 'me' }; this.gotAt = t; return;
    }
    const ours = Math.random() < (b.team === 0 ? 0.42 : 0.68);
    this.say(ours ? '隊友搶到籃板' : '對手搶到籃板', t, C.line);
    this.dead(ours ? 0 : 1, t, 0.7);
  }

  // ---- drawing ----
  poseOf(m, t) {
    const T = this.T * scale(m.z), at = { x: m.x, y: this.floorAt(m.z) - 1.66 * T, T };
    const go = clamp(Math.abs(m.v) / 1.5, 0, 1), s = Math.sin(m.run * 2.2);
    let q = {};
    const has = this.holder === m && this.gb.st === 'ai';
    if (m.shoot) q = shotMove(Math.min(0.2 + (t - m.shoot.t), 1.7));
    else if (m.act?.kind === 'pass' && t - m.act.t < 0.4) q = { R: [0.2, -0.05], L: [0.35, -0.05], crouch: 0.15 };
    else if (m.act?.kind === 'stumble' && t - m.act.t < 1) q = { crouch: 0.45, R: [0.8, 0.2], L: [-0.85, -0.2], kneeL: 0.25 };
    else if (has) q = dribblePose(t, 'R');
    else if (m.team !== this.side) q = m === this.foes[0] && this.pending ? HANDS_UP : GUARD;
    else q = go > 0.2 ? { R: [-0.1, 0.45 + s * 0.12], L: [0.1, 0.45 - s * 0.12] } : { crouch: 0.12, R: [0.05, 0.35], L: [-0.05, 0.35] };
    if (go > 0.05 && !m.shoot) q = { ...q, kneeL: 0.6 * go * Math.max(0, s), kneeR: 0.6 * go * Math.max(0, -s) };
    return pose(q, at);
  }

  drawMan(g, m, t) {
    const T = this.T * scale(m.z), y = this.floorAt(m.z), p = this.poseOf(m, t);
    this.shadow(g, m.x, y, T);
    drawFigure(g, p, T, m.team ? { shirt: C.sun, ink: C.ink, band: C.night, num: m.num, skin: '#b97a50' } : { shirt: C.clay, num: m.num, band: C.line });
    if (this.holder === m && this.gb.st === 'ai') {
      const w = p[J.wrR];
      if (m.shoot) drawBall(g, w.x, w.y - 0.2 * T, 0.25 * T, 0);
      else { const f = dribbleHeight(t); drawBall(g, w.x + 0.05 * T, lerp(y - 0.2 * T, w.y + 0.2 * T, f), 0.25 * T, t * 5); }
    }
  }
  shadow(g, x, y, T) { g.fillStyle = 'rgba(8,18,46,.4)'; g.beginPath(); g.ellipse(x, y, T * 0.85, T * 0.11, 0, 0, 7); g.fill(); }

  drawMe(g, t) {
    const { T } = this, src = this.session.source;
    this.shadow(g, this.px, this.floor, T * (1 - clamp(this.fly / (5 * T), 0, 0.5)));
    for (const d of this.dust) { g.fillStyle = `rgba(255,246,230,${d.a * 0.6})`; g.beginPath(); g.arc(d.x, d.y, d.r * (1.6 - d.a), 0, 7); g.fill(); }
    if (!this.p) return;
    const v = this.view({ x: 0, y: 0 });
    if (src.canCut && !this.plain) { g.save(); g.translate(v.x, v.y); g.scale(this.k, this.k); src.drawPlayer(g); g.restore(); } else drawFigure(g, this.p.map((q) => this.view(q)), T, { shirt: C.clay, num: '你', band: C.line });
    const head = this.view(this.p[J.nose]);
    g.fillStyle = C.line; g.beginPath(); g.moveTo(head.x, head.y - 0.62 * T); g.lineTo(head.x - 0.17 * T, head.y - 0.9 * T); g.lineTo(head.x + 0.17 * T, head.y - 0.9 * T); g.fill();
    if (this.mine) { const b = this.held(t); drawBall(g, b.x, b.y, 0.25 * T, t * 4); }
  }

  draw(g, t) {
    const { W, H, T } = this, h = this.rim(), b = this.gb;
    this.arena ??= this.paint();
    g.drawImage(this.arena, 0, 0, W, H);
    this.flashes(g, t - this.slamAt);
    const men = [...this.mates, ...this.foes].sort((x, y) => x.z - y.z);
    const loose = ['pass', 'arc', 'net', 'loose', 'slam'].includes(b.st);
    for (const m of men) if (m.z < RIM_Z) this.drawMan(g, m, t);
    drawSideHoop(g, h.x, h.y, h.w, 'back', this.fx);
    if (loose && b.st !== 'pass') drawBall(g, b.x, b.y, 0.25 * T, t * 6);
    drawSideHoop(g, h.x, h.y, h.w, 'front', this.fx);
    for (const m of men) if (m.z >= RIM_Z && m.z < ME) this.drawMan(g, m, t);
    this.drawMe(g, t);
    for (const m of men) if (m.z >= ME) this.drawMan(g, m, t);
    if (b.st === 'pass') drawBall(g, b.x, b.y, 0.25 * T, t * 9);
    this.hud(g, t);
  }

  paint() {
    const { W, H, T } = this, cv = paintArena(Math.round(W), Math.round(H), false), g = cv.getContext('2d'), R = this.rim().x, a = this.floorAt(0) - T * 0.25;
    const top = H * 0.74;
    g.fillStyle = C.blue; g.fillRect(0, top, W, H - top);
    g.fillStyle = C.clay; g.beginPath(); g.moveTo(R - 3.6 * T, this.floorAt(0.12)); g.lineTo(R + 1.6 * T, this.floorAt(0.12)); g.lineTo(R + 2 * T, this.floorAt(0.86)); g.lineTo(R - 4 * T, this.floorAt(0.86)); g.closePath(); g.fill();
    g.strokeStyle = C.line; g.lineWidth = Math.max(3, W / 300); g.stroke();
    g.beginPath(); g.ellipse(R, this.floorAt(RIM_Z), ARC * T, (H - a) * 0.5, 0, Math.PI * 0.5, Math.PI * 1.5); g.stroke();
    g.beginPath(); g.moveTo(0, top); g.lineTo(W, top); g.stroke();
    return cv;
  }

  coach(t) {
    const near = this.rim().x - this.px < DUNK_FROM * this.T;
    if (!this.p) return '看不到你，回到畫面中間';
    if (this.state !== 'live') return null;
    if (this.side) {
      if (this.foes[0].shoot) return '他要投了，舉手封蓋！';
      return Math.abs(this.px - this.foes[0].x) < 2 * this.T ? '球離手時伸手一撥，把球抄走' : '往左右踏步跟住他';
    }
    if (this.mine) {
      if (near) return '跳起來灌籃！';
      if (t - this.pushedAt > 1.1) return '上下拍球來運球，或直接投籃';
      return this.guarded(t) ? '換一隻手運球就能過人' : '繼續運球，往右踏步進攻';
    }
    return this.gb.st === 'ai' ? '雙手舉到胸前要球' : null;
  }

  hud(g, t) {
    const { W, H } = this, w = 262, clock = CLOCK - (t - this.clockAt);
    plate(g, 14, 14, w / 2, 104, C.clay, 8); plate(g, 14 + w / 2, 14, w / 2, 104, C.sun, 8);
    ['我們', '對手'].forEach((n, i) => {
      const x = 14 + w * (0.25 + i * 0.5), fill = i ? C.ink : C.line;
      text(g, n, x, 33, 18, { fill, weight: 700 }); text(g, String(this.score[i]), x, 80, 68, { fill, font: NUM });
    });
    drawClock(g, W, this.session.left);
    if (this.live && this.state === 'live') {
      plate(g, W / 2 + 74, 14, 58, 64, clock < 4 ? C.clay : C.night, 8);
      text(g, String(Math.max(0, Math.ceil(clock))), W / 2 + 103, 49, 44, { font: NUM });
    }
    const n = this.note, big = Math.min(W * 0.075, 74);
    if (n && t - n.t < 1.5) {
      g.globalAlpha = clamp((1.5 - (t - n.t)) * 4, 0, 1);
      text(g, n.s, W * 0.4, H * 0.24, big * (1 + 0.35 * Math.exp(-(t - n.t) * 10)), { fill: n.fill, stroke: C.night, max: W * 0.66 });
      g.globalAlpha = 1;
    }
    const tip = this.live && this.session.phase === 'play' ? this.coach(t) : null;
    if (tip) {
      const s = Math.min(W * 0.036, 30);
      g.font = `900 ${s}px sans-serif`;
      const tw = g.measureText(tip).width + s * 1.6;
      plate(g, W * 0.4 - tw / 2, H * 0.34 - s * 0.85, tw, s * 1.7, 'rgba(12,35,80,.88)', 8);
      text(g, tip, W * 0.4, H * 0.34, s, { max: W * 0.7 });
    }
  }

  // ---- the demo player ----
  simPose(t) {
    const { T } = this, d = (this.rim().x - this.px) / T;
    if (this.sim) {
      const u = t - this.sim.t;
      if (u < this.sim.len) return { q: this.sim.q(u), dx: this.sim.dx };
      this.sim = null; this.rest = t + 0.4;
    }
    if (!this.live || t < (this.rest ?? 0)) return { q: {}, dx: 0 };
    if (this.side === 0 && this.state === 'live') {
      if (this.gb.st === 'ai') return { q: t - this.t0 > 1.4 ? CALL : {}, dx: 0 };
      if (this.mine) {
        if (d < 2.7 && this.me.shots >= this.me.dunks) { const k = Object.keys(DUNKS)[(this.me.dunks + 1) % 3]; this.sim = { t: t - 0.45, len: MOVE_TIME, q: MOVES[k], dx: 0.5 }; return { q: MOVES[k](0.45), dx: 0.5 }; }
        if (this.gotAt && t - this.gotAt > 0.5 && this.me.shots < this.me.dunks) { this.sim = { t: t - 0.4, len: 2.2, q: (u) => shotMove(u, 1), dx: 0 }; return { q: shotMove(0.4), dx: 0 }; }
        return { q: dribblePose(t, (t - (this.gotAt ?? t)) % 1.6 < 0.8 ? 'R' : 'L'), dx: 0.8 };
      }
    }
    if (this.side === 1 && this.state === 'live') {
      const f = this.foes[0], gap = (f.x + 1.1 * T - this.px) / T;
      if (!f.shoot && this.me.blocks > this.me.steals && t - this.t0 > 1.6 && Math.abs(this.px - f.x) < 1.8 * T && dribbleHeight(t + 0.1) < 0.6 && t - this.reachedAt > 1.2) { this.sim = { t, len: 0.5, q: reachPose, dx: clamp(gap, -1, 1) }; return { q: GUARD, dx: this.sim.dx }; }
      return { q: f.shoot && t - f.shoot.t > 0.5 ? HANDS_UP : GUARD, dx: clamp(gap, -1, 1) };
    }
    return { q: this.gb.board && this.gb.me ? CALL : {}, dx: 0 };
  }

  summary() { return { kind: 'three', cards: [{ name: '我們', score: this.score[0], me: this.me }, { name: '對手', score: this.score[1] }] }; }
}
const scale = (z) => lerp(0.84, 1.02, z);
/** An opponent's dribble: 1 in the hand, 0 on the floor. */
export const dribbleHeight = (t) => Math.abs(Math.cos(t * 1.7 * Math.PI));
