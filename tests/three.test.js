import test from 'node:test';
import assert from 'node:assert/strict';
import { ThreeMode } from '../js/modes/three.js';
import { pose } from '../js/logic/moves.js';

// Whole games without a screen: a scripted player, random team-mates and opponents, uneven camera frames.
const W = 1180, H = 820;
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
function game(seed, { camFps = 30, prep, script, seconds = 60 } = {}) {
  const old = Math.random, rand = rng(seed); Math.random = rand;
  try {
    const m = new ThreeMode({ level: 'normal' }), said = [];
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
      assert.ok([m.px, m.fly, m.gb.x ?? 0, m.gb.y ?? 0, ...[...m.mates, ...m.foes].flatMap((k) => [k.x, k.z])].every(Number.isFinite), `seed ${seed}: bad position at ${t.toFixed(2)}`);
      assert.ok(m.px >= 0 && m.px <= W, `seed ${seed}: off court`);
    };
    for (let i = 0; i < 90; i++) step(false);
    m.go(t);
    let stuck = t, sign = '';
    for (let i = 0; i < seconds * 60 && !m.over(); i++) {
      step(true);
      const now = `${m.gb.st}${m.side}${m.state}`; if (now !== sign) { sign = now; stuck = t; }
      assert.ok(t - stuck < 14, `seed ${seed}: stuck in ${now}`);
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
