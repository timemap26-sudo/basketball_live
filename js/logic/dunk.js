import { J, ARM, angle, body, dist, median, clamp } from './geometry.js';

export const DUNKS = {
  one: { name: '單手灌籃', how: '單手把球舉高，用力往下扣', base: 6.6 },
  two: { name: '雙手暴扣', how: '雙手一起舉高，一起往下拉', base: 7.0 },
  tomahawk: { name: '戰斧灌籃', how: '球拉到頭後面，手肘抬高再劈下去', base: 8.0 },
  reverse: { name: '背扣', how: '背對鏡頭起跳，把球往下扣', base: 8.3 },
  windmill: { name: '大風車', how: '手臂伸直畫一個大圈，再扣下去', base: 8.8 },
  spin: { name: '360 轉身', how: '起跳轉一整圈，面向鏡頭扣下', base: 9.0 },
  legs: { name: '胯下換手', how: '抬起膝蓋，球從腿下繞過再扣', base: 9.3 },
};

/**
 * ready → air (left the floor, or a hand went up) → slam → ready.
 * update() returns null, {type:'takeoff'}, {type:'slam', hand}, or
 * {type:'result', kind, height, power}, which follows the slam by GRACE seconds
 * so that a windmill or a spin that finishes with the slam is still counted.
 */
const GRACE = 0.26;
const LEAD = 0.045;
const UP_FOR = 0.03;
const SMASH = 2.4;             // torso lengths a second, about 1.2 m/s: slower than this is not a dunk yet
export const SLAM_DROP = 0.42; // torso lengths below the top of the reach: where the rim is drawn
export class DunkDetector {
  constructor() { this.reset(); }

  reset() {
    this.state = 'wait';
    this.hist = [];
    this.T = 0;
    this.hand = 'R';
    this.air = null;
    this.upSince = null;
  }

  update(p, t) {
    if (p.cut) this.reset();
    const b = body(p);
    this.T = this.T ? this.T + (b.T - this.T) * 0.08 : b.T;
    const T = this.T;
    const last = this.hist[this.hist.length - 1];
    if (last && t - last.t > 0.6) { this.hist = []; this.state = 'wait'; }
    this.hist.push({ t, p: p.map((q) => q && { x: q.x, y: q.y }), hipY: b.hip.y, shY: b.sh.y });
    while (this.hist[0].t < t - 3) this.hist.shift();

    const ground = median(this.hist.map((h) => h.hipY));
    this.ground = ground;
    const rise = (ground - b.hip.y) / T;
    const topY = Math.min(p[J.wrL].y, p[J.wrR].y);
    const handsDown = topY > p[J.nose].y + 0.35 * T;

    if (this.state === 'wait') {
      if (handsDown && rise < 0.12) this.state = 'ready';
      return null;
    }
    if (this.state === 'ready') {
      // A hand over the head has to stay there for a moment; one odd frame of tracking is not a dunk.
      this.upSince = topY < p[J.nose].y - 0.1 * T ? this.upSince ?? t : null;
      const up = this.upSince !== null && t - this.upSince >= UP_FOR;
      // Jumping is quick, and the hands come up with it. Walking away from the camera only looks like rising.
      const ago = this.hist.find((h) => h.t >= t - 0.13), quick = (ago.hipY - b.hip.y) / Math.max(t - ago.t, 0.03) / T > 1;
      if ((rise > 0.17 && quick && topY < b.sh.y + 0.3 * T) || up) {
        this.upSince = null;
        this.state = 'air';
        this.air = { t, rise, peakL: Infinity, peakR: Infinity };
        this.track(p, t, rise);
        return { type: 'takeoff' };
      }
      return null;
    }
    if (this.state === 'air') {
      this.track(p, t, rise);
      const slam = this.windUp(p, t, T, this.slamming(p, t, T));
      if (slam) {
        this.state = 'slam';
        this.air.slam = { t, facing: facing(p, T), ...slam };
        this.hand = slam.hand;
        return { type: 'slam', hand: slam.hand, speed: slam.speed };
      }
      const aloft = t - this.air.t;
      if ((aloft > 2.4 && topY > p[J.nose].y) || aloft > 6 || (aloft > 0.7 && handsDown && rise < 0.1)) this.state = 'wait';
      return null;
    }
    if (this.state === 'slam') {
      this.air.rise = Math.max(this.air.rise, rise);
      const since = t - this.air.slam.t;
      if (since < GRACE || (since < 0.7 && this.circling(T))) return null;
      this.state = 'wait';
      return { type: 'result', kind: this.classify(T), height: clamp(this.air.rise, 0, 1.6), power: this.air.slam.speed };
    }
    return null;
  }

  /** Peaks are kept relative to the shoulders: a body coming down from a jump is not a hand coming down. */
  track(p, t, rise) {
    this.air.rise = Math.max(this.air.rise, rise);
    const sh = body(p).sh.y;
    for (const k of ['L', 'R']) {
      const y = p[ARM[k].wr].y - sh;
      if (y < this.air['peak' + k]) { this.air['peak' + k] = y; this.air['nose' + k] = p[J.nose].y - sh; }
    }
  }

  /** The hand being thrown down past the shoulders at speed. Dips, and just falling, do not count. */
  slamming(p, t, T) {
    let best = null;
    const sh = body(p).sh.y;
    for (const k of ['R', 'L']) {
      const y = p[ARM[k].wr].y - sh, peak = this.air['peak' + k];
      if (peak > this.air['nose' + k] - 0.05 * T || y - peak < 0.12 * T) continue;
      const n = this.hist.length;
      let i = n - 2;
      while (i > 0 && t - this.hist[i - 1].t <= 0.07) i--;
      const old = this.hist[Math.max(0, i)];
      const speed = (y - (old.p[ARM[k].wr].y - old.shY)) / Math.max(t - old.t, 0.016) / T, drop = (y - peak) / T;
      // The camera shows the hand where it was a moment ago, so look LEAD seconds ahead.
      const hard = speed > SMASH && drop + speed * LEAD >= SLAM_DROP, soft = speed > 1.2 && drop > 0.65;
      if ((hard || soft) && (!best || peak < best.peak)) best = { hand: k, speed, peak };
    }
    return best;
  }

  frames() { return this.hist.filter((h) => h.t >= this.air.t - 0.75); }

  /**
   * The first downswing of a windmill is still the wind-up: hold the slam until the arm comes over
   * the top again. If it stops instead, that downswing was the slam after all.
   */
  windUp(p, t, T, slam) {
    const { air } = this;
    if (!air.lap) {
      if (!slam || air.again || !this.circling(T)) return slam;
      air.lap = { t, slam, low: false };
      return null;
    }
    const a = ARM[air.lap.slam.hand], y = p[a.wr].y, old = this.hist.find((h) => h.t >= t - 0.1) ?? this.hist[0];
    const speed = dist(p[a.wr], old.p[a.wr]) / Math.max(t - old.t, 0.016) / T;
    if (y > p[a.sh].y + 0.3 * T) air.lap.low = true;
    if (air.lap.low && y < p[J.nose].y) {
      air.lap = null; air.again = true; air.peakL = air.peakR = Infinity;
      this.track(p, t, 0);
      return null;
    }
    return t - air.lap.t > 0.5 || (speed < 1.2 && t - air.lap.t > 0.1) ? air.lap.slam : null;
  }

  /** Part-way round a windmill. */
  circling(T) {
    const a = Math.max(...['L', 'R'].map((k) => Math.abs(turned(this.frames(), k, T))));
    return a > 170 && a < 290;
  }

  classify(T) {
    const { air } = this;
    const frames = this.frames();
    const before = frames.filter((h) => h.t <= air.slam.t);

    let under = 0;
    for (const { p } of before) {
      const hipY = (p[J.hipL].y + p[J.hipR].y) / 2;
      const hit = [J.knL, J.knR].some((k) => p[k].y < hipY + 0.5 * T
        && [J.wrL, J.wrR].some((w) => p[w].y > hipY + 0.05 * T && dist(p[w], p[k]) < 0.6 * T));
      if (hit) under++;
    }
    if (under >= 2) return 'legs';

    const face = frames.map((h) => facing(h.p, T));
    if (air.slam.facing < -0.2) {
      return face[face.length - 1] > 0.3 && face[0] > 0.3 && air.slam.facing > -0.35 ? 'spin' : 'reverse';
    }
    const away = face.findIndex((f) => f < -0.25);
    if (away > 0 && face.slice(0, away).some((f) => f > 0.25) && face.slice(away).some((f) => f > 0.2)) return 'spin';

    if (Math.max(Math.abs(turned(frames, 'L', T)), Math.abs(turned(frames, 'R', T))) >= 290) return 'windmill';

    // The ball has to rest behind the head. A plain dunk only passes that point on the way up.
    let cocked = 0;
    const a = ARM[air.slam.hand];
    for (let i = 1; i < before.length; i++) {
      const { p, t } = before[i], dt = t - before[i - 1].t;
      if (p[a.el].y < p[a.sh].y - 0.08 * T && angle(p[a.sh], p[a.el], p[a.wr]) < 88
        && dist(p[a.wr], p[J.nose]) < 0.65 * T && p[a.wr].y < p[a.sh].y - 0.1 * T
        && dist(p[a.wr], before[i - 1].p[a.wr]) / T < 2 * dt) cocked += dt;
    }
    if (cocked >= 0.06) return 'tomahawk';

    const top = before.reduce((a, h) => (h.p[ARM[air.slam.hand].wr].y < a.p[ARM[air.slam.hand].wr].y ? h : a), before[0]).p;
    const lim = top[J.nose].y;
    if (top[J.wrL].y < lim && top[J.wrR].y < lim && dist(top[J.wrL], top[J.wrR]) < 1.1 * T) return 'two';
    return 'one';
  }
}

/** Shoulder order on screen: about +0.7 facing the camera, negative with the back to it. */
const facing = (p, T) => (p[J.shR].x - p[J.shL].x) / T;

/** Net degrees an extended arm swept around its shoulder. */
function turned(frames, k, T) {
  let sum = 0, best = 0, prev = null, bent = 0;
  for (const { p, t } of frames) {
    const s = p[ARM[k].sh], w = p[ARM[k].wr];
    if (dist(s, w) < 0.64 * T) { bent ||= t; if (t - bent > 0.08) { prev = null; sum = 0; } continue; }
    bent = 0;
    const a = Math.atan2(w.y - s.y, w.x - s.x) * 180 / Math.PI;
    if (prev !== null) {
      let d = a - prev;
      if (d > 180) d -= 360; else if (d < -180) d += 360;
      sum += d;
      if (Math.abs(sum) > Math.abs(best)) best = sum;
    }
    prev = a;
  }
  return best;
}

/** Five judges, 6 to 10 each. The same dunk always earns the same cards. */
export function judge({ kind, height, power }) {
  const q = DUNKS[kind].base + clamp(height / 0.6, 0, 1) * 0.9 + clamp((power - 2) / 6, 0, 1) * 0.6 - 0.4;
  const cards = [-0.5, -0.2, 0, 0.2, 0.45].map((o) => clamp(Math.round(q + o), 6, 10));
  return { cards, total: cards.reduce((a, b) => a + b, 0) };
}
