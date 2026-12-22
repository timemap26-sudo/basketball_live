import test from 'node:test';
import assert from 'node:assert/strict';
import { ShotDetector, calibrate, resolveShot, formScore } from '../js/logic/shot.js';
import { DunkDetector, judge, DUNKS, SLAM_DROP } from '../js/logic/dunk.js';
import { HoopTracker, GRID, SPAN } from '../js/logic/hoop.js';
import { Steady } from '../js/logic/steady.js';
import { armSeen, headSeen } from '../js/source.js';
import { Handler, Bounce, Swipe } from '../js/logic/handle.js';
import { MOVES, MOVE_TIME, SHOT_TIME, pose, shotMove, dribblePose, CALL, GUARD, HANDS_UP, reachPose } from '../js/logic/moves.js';

const place = { x: 500, y: 500, T: 150 };
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
const jitter = (p, px) => p.map((q) => ({ ...q, x: q.x + rnd() * px, y: q.y + rnd() * px }));

function shoot(det, t0, fps, power, lean = 0, noise = 0) {
  const out = [];
  for (let t = 0; t < SHOT_TIME; t += 1 / fps) {
    const e = det.update(jitter(pose(shotMove(t, power, lean), place), noise), t0 + t);
    if (e) out.push(e);
  }
  return out;
}

for (const fps of [15, 24, 30, 60]) {
  test(`one release per jump shot at ${fps} fps, with tracking noise`, () => {
    const d = new ShotDetector();
    for (let i = 0; i < 6; i++) {
      const ev = shoot(d, i * SHOT_TIME, fps, 1, 0, 3);
      assert.deepEqual(ev.map((e) => e.type), ['release', 'follow'], `shot ${i}`);
      assert.equal(ev[0].hand, 'R');
      assert.equal(ev[1].held, true);
    }
  });
}

test('power and direction decide the shot', () => {
  const d = new ShotDetector();
  let n = 0;
  const go = (p, l) => shoot(d, SHOT_TIME * n++, 30, p, l)[0];
  const ref = calibrate(go(1));
  assert.equal(resolveShot(go(1), ref, 'mid', 'hard').made, true);
  assert.equal(resolveShot(go(0.55), ref, 'mid', 'normal').reason, 'short');
  assert.equal(resolveShot(go(1.7), ref, 'near', 'normal').reason, 'long');
  assert.equal(resolveShot(go(1, 0.5), ref, 'mid', 'normal').reason, 'right');
  assert.equal(resolveShot(go(1, -0.7), ref, 'mid', 'normal').reason, 'left');
});

test('standing still, waving low, or raising a hand slowly is not a shot', () => {
  const d = new ShotDetector();
  for (let t = 0; t < 6; t += 1 / 30) {
    const slow = -1.1 * Math.min(1, t / 5);
    assert.equal(d.update(jitter(pose({ R: [0.1, slow] }, place), 2), t), null);
  }
});

test('form score names the missing habit', () => {
  const good = { elbow: 170, knee: 130, lean: 3 };
  assert.equal(formScore(good, true).score, 100);
  assert.equal(formScore({ ...good, knee: 178 }, true).tip, '膝蓋先蹲再出手');
  assert.equal(formScore(good, false).score, 75);
});

for (const kind of Object.keys(DUNKS)) for (const fps of [15, 24, 30, 60]) {
  test(`dunk "${kind}" is recognised at ${fps} fps`, () => {
    const d = new DunkDetector();
    const got = [];
    for (let i = 0; i < 4; i++) for (let t = 0; t < MOVE_TIME; t += 1 / fps) {
      const e = d.update(jitter(pose(MOVES[kind](t), place), 3), i * MOVE_TIME + t);
      if (e?.type === 'result') got.push(e.kind);
    }
    assert.deepEqual(got, Array(4).fill(kind));
  });
}

test('dunks can follow each other without a break', () => {
  for (const kind of Object.keys(DUNKS).filter((k) => k !== 'reverse')) for (const fps of [20, 30]) {
    const d = new DunkDetector(), got = [];
    for (let i = 0; i < 8; i++) for (let t = 0; t < 2.1; t += 1 / fps) {
      const e = d.update(jitter(pose(MOVES[kind](t), place), 3), i * 2.1 + t);
      if (e?.type === 'result') got.push(e.kind);
    }
    assert.deepEqual(got, Array(8).fill(kind), `${kind} ${fps}`);
  }
});

test('the slam is called as the hand reaches the rim, within 50 ms', () => {
  for (const kind of ['one', 'two', 'tomahawk', 'reverse', 'spin']) for (const fps of [24, 30, 60]) {
    const y = (t) => pose(MOVES[kind](t), place)[16].y;
    let peak = Infinity, real = 0;
    for (let t = 0.7; t < 2 && !real; t += 0.001) { peak = Math.min(peak, y(t)); if (t > 1.1 && y(t) - peak >= SLAM_DROP * place.T) real = t; }
    const d = new DunkDetector();
    let called = 0;
    for (let t = 0; t < MOVE_TIME && !called; t += 1 / fps) if (d.update(pose(MOVES[kind](t), place), t)?.type === 'slam') called = t;
    assert.ok(Math.abs(called - real) <= 0.05, `${kind} ${fps} fps: called ${called.toFixed(3)}, hand at rim ${real.toFixed(3)}`);
  }
});

test('a windmill slams on the second time over the top, a single lap still counts', () => {
  const run = (move) => {
    const d = new DunkDetector(), ev = [];
    for (let t = 0; t < MOVE_TIME; t += 1 / 30) { const e = d.update(pose(move(t), place), t); if (e) ev.push({ ...e, t }); }
    return ev.filter((e) => e.type !== 'takeoff');
  };
  const [slam, res] = run(MOVES.windmill);
  assert.ok(slam.type === 'slam' && slam.t > 1.15, String(slam.t));
  assert.equal(res.kind, 'windmill');
  const lap = (t) => { const a = Math.PI / 2 - Math.min(1, Math.max(0, (t - 0.35) / 0.7)) * Math.PI * 1.9; return { R: [Math.cos(a) * 1.08, Math.sin(a) * 1.08] }; };
  assert.deepEqual(run(lap).map((e) => e.kind ?? e.type), ['slam', 'windmill']);
});

test('a jump with the hands down, or a shot follow-through, is not a dunk', () => {
  const d = new DunkDetector();
  for (let t = 0; t < 5; t += 1 / 30) {
    const lift = Math.max(0, Math.sin(t * 3)) * 0.4;
    assert.notEqual(d.update(pose({ lift }, place), t)?.type, 'result');
  }
});

test('judges: 30 to 50, harder dunks earn more', () => {
  const at = (kind) => judge({ kind, height: 0.4, power: 5 }).total;
  assert.ok(at('one') < at('tomahawk') && at('tomahawk') < at('legs'));
  assert.equal(judge({ kind: 'legs', height: 1, power: 9 }).total, 50);
});

// --- real hoop: paint a ball over a static scene that has an orange rim in it
function frame(ball, r = 0.265) {
  const px = new Uint8ClampedArray(GRID * GRID * 4);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const u = (x + 0.5) * SPAN / GRID - SPAN / 2, v = (y + 0.5) * SPAN / GRID - SPAN / 2;
    let c = [150, 155, 160];
    if (Math.abs(u) < 0.5 && Math.abs(v) < 0.05) c = [220, 90, 40];
    if (ball && Math.hypot(u - ball.u, v - ball.v) < r) c = [205, 105, 45];
    const i = (y * GRID + x) * 4, n = rnd() * 5;
    px[i] = c[0] + n; px[i + 1] = c[1] + n; px[i + 2] = c[2] + n; px[i + 3] = 255;
  }
  return px;
}
function run(path, fps = 30, sec = 4) {
  const h = new HoopTracker(), out = [];
  for (let t = 0; t < sec; t += 1 / fps) { const e = h.update(frame(t < 0.3 ? null : path(t - 0.3)), t); if (e) out.push(e.type); }
  return out;
}
const arc = (land) => (t) => { const u = -3 + (land + 3) * t, v = 1.5 - 7.5 * t + 6 * t * t; return { u, v }; };

test('real hoop: through the rim counts once', () => {
  for (const land of [-0.2, 0, 0.2]) for (const fps of [24, 30, 60]) assert.deepEqual(run(arc(land), fps), ['made'], `${land} ${fps}`);
});
test('real hoop: wide, and off the rim, are misses', () => {
  assert.deepEqual(run(arc(1.1)), ['miss']);
  const rimOut = (t) => (t < 0.93 ? arc(-0.45)(t) : { u: -0.55 - (t - 0.93) * 2.2, v: -0.3 - 2 * (t - 0.93) + 6 * (t - 0.93) ** 2 });
  assert.deepEqual(run(rimOut), ['miss']);
});
test('real hoop: dribbling under the basket is ignored', () => {
  assert.deepEqual(run((t) => ({ u: 0.3, v: 1.4 + Math.abs(Math.sin(t * 6)) })), []);
});

// --- dribbling and calling for the ball
for (const fps of [15, 24, 30, 60]) for (const hand of ['R', 'L']) {
  test(`every ${hand} dribble is counted once at ${fps} fps`, () => {
    const h = new Handler(), got = [];
    for (let t = 0; t < 6; t += 1 / fps) { const e = h.update(jitter(pose(dribblePose(t, hand), place), 3), t); if (e) got.push(e); }
    assert.ok(got.length >= 9 && got.length <= 11, `${got.length}`); // 6 s at 1.7 a second
    assert.ok(got.every((e) => e.hand === hand && !e.cross));
  });
}
test('changing hands is a crossover, once per change', () => {
  const h = new Handler(), got = [];
  for (let t = 0; t < 7; t += 1 / 30) { const e = h.update(jitter(pose(dribblePose(t, t % 4 < 2 ? 'R' : 'L'), place), 2), t); if (e) got.push(e); }
  assert.equal(got.filter((e) => e.cross).length, 3);
});
test('two hands up calls for the ball; standing and dribbling do not', () => {
  const calls = (q, sec = 1.5) => { const h = new Handler(); let n = 0; for (let t = 0; t < sec; t += 1 / 30) { h.update(jitter(pose(q(t), place), 3), t); n += h.calling; } return n; };
  assert.ok(calls(() => CALL) > 30);
  assert.ok(calls(() => HANDS_UP) > 30);
  for (const q of [() => ({}), (t) => dribblePose(t), (t) => dribblePose(t, 'L')]) assert.equal(calls(q), 0);
});
test('standing still is not a dribble', () => {
  const h = new Handler();
  for (let t = 0; t < 5; t += 1 / 30) assert.equal(h.update(jitter(pose({}, place), 4), t), null);
});
test('a bounce goes hand, floor, hand', () => {
  const b = new Bounce(), hand = () => ({ x: 10, y: 100 });
  let floors = 0, low = 0;
  b.push('R', 0);
  for (let t = 0; t < 0.38; t += 0.01) low = Math.max(low, b.at(t, hand, 200, () => floors++).y);
  assert.equal(floors, 1);
  assert.ok(low > 195 && low <= 200);
  assert.deepEqual(b.at(0.5, hand, 200), { x: 10, y: 100 });
  assert.equal(b.at(2, hand, 200), null);
});
test('lowering the hands after a catch is not a crossover, the next hand change is', () => {
  for (const lag of [0, 0.1, 0.25, 0.4]) {
    const h = new Handler(), got = [];
    const y = (t) => -0.12 + 0.8 * Math.max(0, Math.min(1, t / 0.3));
    for (let t = 0; t < 2; t += 1 / 30) { const e = h.update(jitter(pose({ R: [0.15, y(t - 0.5)], L: [-0.15, y(t - 0.5 - lag)] }, place), 2), t); if (e) got.push(e); }
    assert.ok(got.every((e) => !e.cross), `lag ${lag}`);
    for (let t = 2; t < 5; t += 1 / 30) { const e = h.update(jitter(pose(dribblePose(t, t < 3.5 ? 'R' : 'L'), place), 2), t); if (e) got.push(e); }
    assert.equal(got.filter((e) => e.cross).length, 1, `lag ${lag}`);
  }
});

// --- the moment of a dunk is the hand being thrown down, seen against the body
const dunkEvents = (q, sec, fps = 30, noise = 2) => { const d = new DunkDetector(), got = []; for (let t = 0; t < sec; t += 1 / fps) { const e = d.update(jitter(pose(q(t), place), noise), t); if (e) got.push({ ...e, t }); } return got; };
const ramp = (t, a, b, u, v) => u + (v - u) * Math.max(0, Math.min(1, (t - a) / (b - a)));
const hop = (t, a, b, h) => (t > a && t < b ? h * 4 * (t - a) * (b - t) / (b - a) ** 2 : 0);
for (const fps of [20, 30, 60]) {
  test(`landing with the arm still up is not the dunk, throwing the hand down is, at ${fps} fps`, () => {
    // Up at 0.9 s, back on the floor at 1.5 s with the arm still high, hand thrown down at 1.9 s.
    const q = (t) => ({ lift: hop(t, 0.8, 1.5, 0.8), R: [0.12, t < 1.9 ? ramp(t, 0.7, 1, 0.42, -1.1) : ramp(t, 1.9, 2.08, -1.1, 0.2)] });
    const slams = dunkEvents(q, 3, fps).filter((e) => e.type === 'slam');
    assert.equal(slams.length, 1);
    assert.ok(slams[0].t > 1.9 && slams[0].t < 2.02, String(slams[0].t));
  });
  test(`a dip of the ball in the air waits for the real one, at ${fps} fps`, () => {
    const y = (t) => (t < 1.1 ? ramp(t, 0.7, 1, 0.42, -1.1) : t < 1.4 ? ramp(t, 1.1, 1.4, -1.1, -0.7) : t < 1.6 ? ramp(t, 1.4, 1.6, -0.7, -1.1) : ramp(t, 1.75, 1.93, -1.1, 0.2));
    const slams = dunkEvents((t) => ({ lift: hop(t, 0.8, 1.9, 0.8), R: [0.12, y(t)] }), 3, fps).filter((e) => e.type === 'slam');
    assert.equal(slams.length, 1);
    assert.ok(slams[0].t > 1.75 && slams[0].t < 1.87, String(slams[0].t));
  });
  test(`one reach is one steal attempt; guarding, stepping and blocking are none, at ${fps} fps`, () => {
    const count = (q, dx = () => 0) => { const s = new Swipe(); let n = 0; for (let t = 0; t < 3; t += 1 / fps) n += !!s.update(jitter(pose(q(t), { ...place, x: place.x + dx(t) * place.T }), 2), t); return n; };
    assert.equal(count((t) => reachPose(Math.max(0, t - 1))), 1);
    assert.equal(count(() => GUARD, (t) => Math.sin(t * 4)), 0);
    assert.equal(count((t) => ({ R: [ramp(t, 1, 1.15, 0.62, 0.12), ramp(t, 1, 1.15, 0.05, -1.08)], L: [ramp(t, 1, 1.15, -0.62, -0.12), ramp(t, 1, 1.15, 0.05, -1.08)] })), 0);
  });
}
test('a head that leaves the picture, or the mask, is noticed', () => {
  const full = () => 1, T = 100;
  const inPic = (x, y) => (x < 0 || y < 0 || x >= 1 || y >= 1 ? 0 : 1);
  assert.equal(headSeen(full, { x: 300, y: 200 }, T, 640, 480), 1);
  assert.ok(headSeen(inPic, { x: 300, y: 5 }, T, 640, 480) < 0.6);
  assert.equal(headSeen(() => 0.1, { x: 300, y: 200 }, T, 640, 480), 0);
});

// --- standing still must stay still, whatever the tracker does for a frame or two
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
const STILL = { crouch: 0, R: [0.02, 0.95], L: [-0.02, 0.95] };
/** Someone standing there, seen by a tracker that now and then throws an arm, or the whole body, somewhere else. */
function haunted(rand, t, state, T) {
  if (t > state.until) { state.kind = null; if (rand() < 0.03) { state.kind = ['arm', 'arms', 'body', 'small', 'guess'][(rand() * 5) | 0]; state.until = t + rand() * 0.075; } }
  let q = STILL, at = { ...place, T };
  if (state.kind === 'arm') q = { ...STILL, R: [rand() * 0.6 - 0.3, -1.1] };
  if (state.kind === 'arms') q = { R: [0.1, -1.1], L: [-0.1, -1.1] };
  if (state.kind === 'body') at = { ...at, x: at.x + T * 2, y: at.y - T * 1.2 };
  if (state.kind === 'small') at = { ...at, T: T * 0.5 };
  const p = jitter(pose(q, at), 4);
  if (state.kind === 'guess') for (const i of [13, 14, 15, 16]) { p[i].v = 0.1; p[i].y -= rand() * 2.4 * T; }
  return p;
}
for (const fps of [10, 15, 24, 30, 60]) {
  test(`twenty minutes of standing still is no dunk, no jump, no shot, at ${fps} fps`, (t2) => {
    const real = Math.random; t2.after(() => { Math.random = real; });
    for (let seed = 1; seed <= 20; seed++) {
      const rand = Math.random = rng(seed * 97), s = new Steady(), d = new DunkDetector(), shot = new ShotDetector(), state = { until: 0 };
      const got = [];
      for (let t = 0; t < 60; t += 1 / fps) { const p = s.update(haunted(rand, t, state, place.T), t); const e = d.update(p, t), f = shot.update(p, t); if (e) got.push(e.type); if (f?.type === 'release') got.push('shot'); }
      assert.deepEqual(got, [], `seed ${seed}`);
    }
  });
  test(`every dunk still counts once through the filter, at ${fps} fps`, () => {
    for (const kind of Object.keys(MOVES)) {
      if (fps < 15 && kind !== 'one' && kind !== 'two') continue;
      const s = new Steady(), d = new DunkDetector(), got = [];
      for (let t = 0; t < 2 * (MOVE_TIME + 0.4); t += 1 / fps) { const u = t % (MOVE_TIME + 0.4), e = d.update(s.update(jitter(pose(u < MOVE_TIME ? MOVES[kind](u) : {}, place), 2), t), t); if (e?.type === 'result') got.push(e.kind); }
      assert.equal(got.length, 2, `${kind}: ${got}`);
      if (fps >= 24) assert.deepEqual(got, [kind, kind]);
    }
  });
}
test('walking to and from the camera is not a jump', () => {
  for (const fps of [15, 30]) {
    const s = new Steady(), d = new DunkDetector(), got = [];
    for (let t = 0; t < 40; t += 1 / fps) { const T = place.T * (1 + 0.35 * Math.sin(t * 1.3)); const e = d.update(s.update(jitter(pose({ ...STILL, R: [0.05, 0.1] }, { x: place.x + 60 * Math.sin(t), y: place.y + (T - place.T) * 0.9, T }), 3), t), t); if (e) got.push(e.type); }
    assert.deepEqual(got, []);
  }
});
test('someone else stepping in is a fresh start, not a dunk', () => {
  const s = new Steady(), d = new DunkDetector(), got = []; let cuts = 0;
  for (let t = 0; t < 12; t += 1 / 30) { const other = Math.floor(t / 2) % 2; const p = s.update(jitter(pose(other ? { R: [0.1, -1.0] } : STILL, { x: place.x + other * 500, y: place.y - other * 60, T: place.T * (other ? 0.6 : 1) }), 2), t); cuts += !!p.cut; const e = d.update(p, t); if (e) got.push(e.type); }
  assert.equal(cuts, 5); assert.ok(!got.includes('slam'), String(got));
});

test('an arm is drawn on only when there is none in the picture', () => {
  const W = 1280, H = 720, T = 200, s = { x: 700, y: 60 };
  const limb = (deg) => (x, y) => { const a = deg * Math.PI / 180, dx = x * W - s.x, dy = y * H - s.y, u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a); return y >= 0 && y < 1 && u > 0 && u < T && Math.abs(v) < 0.08 * T ? 1 : 0; };
  for (const deg of [60, 40, 0, -8]) assert.ok(armSeen(limb(deg), s, 1, T, W, H) >= 2, `arm at ${deg} degrees`);
  for (const deg of [-60, -80, -90]) assert.ok(armSeen(limb(deg), s, 1, T, W, H) < 2, `arm at ${deg} degrees is out of the top`);
});

/** The camera's top edge: what is above it the tracker guesses to be just inside, and the source marks the arm as gone. */
function cropped(p, top, T) {
  const sh = (p[11].y + p[12].y) / 2;
  if (p[0].y - 0.35 * T > top) return p;
  for (const [s, e, w, i] of [[11, 13, 15, 19], [12, 14, 16, 20]]) if (p[w].y < top) {
    const y = Math.min(p[w].y, sh - 0.95 * T), out = Math.sign(p[s].x - (p[11].x + p[12].x) / 2);
    for (const k of [w, i]) { p[k].x = p[s].x; p[k].y = top + rnd() * 0.15 * T; p[k].up = { x: p[s].x + out * 0.06 * T, y }; }
    p[e].up = { x: p[s].x + out * 0.18 * T, y: Math.min(p[e].y, sh - 0.45 * T) }; p[e].y = Math.max(p[e].y, top);
  }
  return p;
}
for (const fps of [15, 24, 30, 60]) test(`a dunk that jumps out of the top of the picture still counts, once, at ${fps} fps`, () => {
  for (const kind of ['one', 'two', 'tomahawk']) for (const above of [0.55, 0.3, 0]) {
    const s = new Steady(), d = new DunkDetector(), got = [], still = pose({}, place), top = still[0].y - above * place.T;
    for (let t = 0; t < 3 * (MOVE_TIME + 0.4); t += 1 / fps) { const u = t % (MOVE_TIME + 0.4), p = cropped(jitter(pose(u < MOVE_TIME ? MOVES[kind](u) : {}, place), 2), top, place.T); const e = d.update(s.update(p, t), t); if (e?.type === 'result') got.push(e.kind); }
    assert.equal(got.length, 3, `${kind}, ${above} above the nose: ${got}`);
  }
});
test('standing still too close to the camera is no dunk, even when the arms seem to come and go', () => {
  for (const fps of [15, 30, 60]) for (let seed = 1; seed <= 10; seed++) {
    const rand = rng(seed * 31), s = new Steady(), d = new DunkDetector(), got = [];
    for (let t = 0; t < 60; t += 1 / fps) { const p = jitter(pose(STILL, place), 4); if (rand() < 0.2) for (const k of [13, 14, 15, 16, 19, 20]) p[k].up = { x: p[k].x, y: p[11].y - place.T }; const e = d.update(s.update(p, t), t); if (e) got.push(e.type); }
    assert.deepEqual(got, []);
  }
});
