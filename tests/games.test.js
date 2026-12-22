import test from 'node:test';
import assert from 'node:assert/strict';
import { ThreeMode } from '../js/modes/three.js';
import { OneMode } from '../js/modes/one.js';
import { ThreePoint } from '../js/modes/racks.js';
import { pose, shotMove } from '../js/logic/moves.js';

// Whole games without a screen: a scripted player, random team-mates and opponents, uneven camera frames.
const W = 1180, H = 820;
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
function game(seed, { camFps = 30, prep, script, seconds = 60, Mode = ThreeMode } = {}) {
  const old = Math.random, rand = rng(seed); Math.random = rand;
  try {
    const m = new Mode({ level: 'normal' }), said = [];
    m.session = { source: { live: false, cost: 0 }, phase: 'play', left: 60 };
    const say = m.say.bind(m); m.say = (s, ...a) => { said.push(s); say(s, ...a); };
    prep?.(m);
    m.layout(W, H); m.begin(0);
    let t = 5, cam = rand() / camFps, people = [];
    const T = 150, step = (live) => {
      const dt = 1 / 60; t += dt; cam += dt;
      const fresh = cam >= 1 / camFps;
      if (fresh) { cam %= 1 / camFps; const { q, dx } = (script ?? ((x) => m.simPose(x)))(t, m); people = [pose(q, { x: W / 2 + dx * T, y: H * 0.95 - T * 1.7, T })]; }
      m.update(t, dt, people, fresh, live);
      const at = Mode === OneMode ? [m.x, m.z, m.up, m.ball.x ?? 0, m.ball.y ?? 0, m.ball.z ?? 0, m.opp.x, m.opp.z] : [m.px, m.fly, m.gb.x ?? 0, m.gb.y ?? 0, ...[...m.mates, ...m.foes].flatMap((k) => [k.x, k.z])];
      assert.ok(at.every(Number.isFinite), `seed ${seed}: bad position at ${t.toFixed(2)}`);
      assert.ok(Mode === OneMode ? Math.abs(m.x) <= 5 && m.z > 1 && m.z < 10 : m.px >= 0 && m.px <= W, `seed ${seed}: off court`);
    };
    for (let i = 0; i < 90; i++) step(false);
    m.go(t);
    let stuck = t, sign = '';
    for (let i = 0; i < seconds * 60 && !m.over(); i++) {
      step(true);
      const now = `${(m.gb ?? m.ball).st}${m.side}${m.state}`; if (now !== sign) { sign = now; stuck = t; }
      assert.ok(t - stuck < 16, `seed ${seed}: stuck in ${now}`);
    }
    return { m, said };
  } finally { Math.random = old; }
}

for (const camFps of [15, 24, 30]) test(`40 full games run without getting stuck, camera at ${camFps} fps`, () => {
  let dunks = 0, made = 0, beat = 0, passes = 0;
  for (let s = 1; s <= 40; s++) { const { m, said } = game(s * 7919, { camFps }); dunks += m.me.dunks; made += m.me.made; beat += m.me.beat; passes += said.filter((x) => x === '傳給你！').length; }
  assert.ok(passes >= 80 && dunks >= 40 && made >= 20 && beat >= 20, JSON.stringify({ passes, dunks, made, beat }));
});
test('a missed shot can be rebounded with both hands up', () => {
  let boards = 0;
  for (let s = 1; s <= 20; s++) boards += game(s * 101, { prep: (m) => { const aim = m.aim.bind(m); m.shoot = function (shot, t) { this.me.shots++; this.gb = { st: 'arc', t, ...aim(this.view(this.hand(shot.hand)), 0.55), made: false, pts: 1, team: 0, me: true, why: 'x' }; this.holder = null; this.state = 'shot'; }; } }).m.me.boards;
  assert.ok(boards >= 5, `${boards}`);
});
test('without asking, the ball never comes; the team plays on', () => {
  let points = 0;
  for (let s = 1; s <= 15; s++) { const { m, said } = game(s * 13, { script: () => ({ q: {}, dx: 0 }) }); assert.ok(!said.includes('傳給你！')); points += m.score[0] + m.score[1]; }
  assert.ok(points > 15, `${points}`);
});
test('keeping the arms up all game does not block shots', () => {
  for (let s = 1; s <= 10; s++) assert.equal(game(s * 17, { script: () => ({ q: { R: [0.12, -1.08], L: [-0.12, -1.08] }, dx: 0 }) }).m.me.blocks, 0);
});
test('3 on 3: a reach at the right moment steals the ball', () => {
  let steals = 0; for (let s = 1; s <= 10; s++) steals += game(s * 23).m.me.steals;
  assert.ok(steals >= 5, `${steals}`);
});
for (const camFps of [15, 24, 30]) test(`one on one: 40 full games, camera at ${camFps} fps`, () => {
  const sum = { dunks: 0, made: 0, beat: 0, steals: 0, blocks: 0 };
  for (let s = 1; s <= 40; s++) { const { m } = game(s * 6007, { camFps, Mode: OneMode }); for (const k in sum) sum[k] += m.me[k]; }
  assert.ok(sum.dunks >= 40 && sum.made >= 20 && sum.beat >= 40 && sum.steals >= 15 && sum.blocks >= 15, JSON.stringify(sum));
});
test('one on one: a player who only stands there loses, and arms held up all game block nothing', () => {
  let us = 0, them = 0;
  for (let s = 1; s <= 15; s++) { const { m } = game(s * 31, { Mode: OneMode, script: () => ({ q: {}, dx: 0 }) }); us += m.score[0]; them += m.score[1]; }
  assert.equal(us, 0); assert.ok(them > 15, `${them}`);
  for (let s = 1; s <= 8; s++) assert.equal(game(s * 37, { Mode: OneMode, script: () => ({ q: { R: [0.12, -1.08], L: [-0.12, -1.08] }, dx: 0 }) }).m.me.blocks, 0);
});
const stroke = { hand: 'R', x: 400, y: 200, speed: 6, lean: 0, elbow: 170, knee: 120 };
function contest(names = ['a'], turns = false) { const m = new ThreePoint({ level: 'normal', names, turns }); m.session = { source: {}, left: 70, phase: 'play' }; m.layout(W, H); m.begin(0); m.go(0); return m; }
test('three-point contest: 25 balls from five spots, gold ones count double, 30 at most', () => {
  const m = contest(); let t = 0, spots = [];
  const run = (n) => { for (let k = 0; k < n; k++) { const x = m.cx, z = m.cz; t += 1 / 60; m.update(t, 1 / 60, [], false, true); assert.ok(Math.hypot(m.cx - x, m.cz - z) < 0.2, 'runs, never jumps'); assert.ok(Math.hypot(m.cx, m.cz) > 6.75, 'stays behind the line'); } };
  for (let i = 0; i < 27; i++) {
    assert.equal(m.over(), i >= 25);
    if (i < 25) {
      spots.push(m.spot);
      const rim = m.at(0, 3.05, 0);
      assert.ok(Math.abs(rim.x - W / 2) < 1 && rim.y > H * 0.2 && rim.y < H * 0.6, 'the rim is straight ahead');
      for (let n = 0; n < 5; n++) { const q = m.slot(m.spot, n), s = m.at(q.x, q.y, q.z); assert.ok(s.x > 0 && s.x < W / 2 && s.y < H, `ball ${n} of the rack is in view`); }
    }
    m.release({ ...stroke, speed: i ? 7.2 : 6 }, t); run(150);
  }
  const [c] = m.summary().cards;
  assert.deepEqual([c.shots, c.made, c.score], [25, 25, 30]);
  assert.deepEqual(c.racks, [6, 6, 6, 6, 6]);
  assert.deepEqual(spots, Array.from({ length: 25 }, (_, i) => Math.floor(i / 5)));
});
test('three-point contest: a shot on the run is not taken, and does not use up a ball', () => {
  const m = contest(); let t = 0;
  for (let i = 0; i < 5; i++) { m.release(stroke, t); if (i < 4) for (let k = 0; k < 90; k++) m.update(t += 1 / 60, 1 / 60, [], false, true); }
  for (let k = 0; k < 50; k++) m.update(t += 1 / 60, 1 / 60, [], false, true);
  assert.ok(m.running && m.place > 0 && m.place < 1);
  m.release(stroke, t);
  assert.equal(m.out, 5);
});
test('three-point contest: a real stroke empties the racks inside 70 seconds, two players keep their own score', () => {
  const m = contest(['a', 'b'], true);
  for (const turn of [0, 1]) {
    m.begin(turn); m.go(0); let t = 100 * turn; const t0 = t;
    while (!m.over() && t - t0 < 70) { t += 1 / 30; m.update(t, 1 / 30, [pose(shotMove((t - t0) % 2.3 + 0.2), { x: 500, y: 520, T: 150 })], true, true); }
    assert.equal(m.out, 25);
  }
  assert.deepEqual(m.summary().cards.map((c) => c.shots), [25, 25]);
});
