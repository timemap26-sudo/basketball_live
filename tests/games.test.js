import test from 'node:test';
import assert from 'node:assert/strict';
import { ThreeMode } from '../js/modes/three.js';
import { OneMode } from '../js/modes/one.js';
import { ThreePoint } from '../js/modes/racks.js';
import { pose } from '../js/logic/moves.js';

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
test('three-point contest: 25 balls, gold ones count double, 30 at most', () => {
  const m = new ThreePoint({ level: 'normal', names: ['a'], turns: false });
  m.session = { source: {}, left: 70 }; m.layout(W, H); m.begin(0); m.go(0);
  const shot = { hand: 'R', x: 400, y: 200, speed: 6, lean: 0, elbow: 170, knee: 120 };
  m.arms[0].det.T = 150;
  let t = 0; const spots = [];
  for (let i = 0; i < 27; i++) {
    spots.push(m.spot);
    assert.equal(m.over(), false || (i >= 25));
    m.release({ ...shot, speed: i ? 6 * 1.2 : 6 }, 0, t); for (let k = 0; k < 150; k++) { t += 1 / 60; m.update(t, 1 / 60, [], false, true); }
  }
  const [c] = m.summary().cards;
  assert.deepEqual([c.shots, c.made, c.score], [25, 25, 30]);
  assert.deepEqual(c.racks, [6, 6, 6, 6, 6]);
  assert.deepEqual(spots.slice(0, 25), Array.from({ length: 25 }, (_, i) => Math.floor(i / 5)));
});
