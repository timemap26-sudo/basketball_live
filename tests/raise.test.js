import test from 'node:test';
import assert from 'node:assert/strict';
import { RaiseDetector, handsUp } from '../js/logic/raise.js';
import { pose, shotMove, MOVES, MOVE_TIME, SHOT_TIME } from '../js/logic/moves.js';

const place = { x: 500, y: 520, T: 150 };
const DOWN = pose({ R: [0.02, 0.95], L: [-0.02, 0.95] }, place), UP = pose({ R: [0.1, -1.05], L: [-0.1, -1.05] }, place), ONE = pose({ R: [0.1, -1.05], L: [-0.02, 0.95] }, place);
/** Seconds until it says go, or null. */
function run(at, len, fps = 12, d = new RaiseDetector()) {
  for (let t = 0; t < len; t += 1 / fps) if (d.update(at(t), t) >= 1) return t;
  return null;
}
for (const fps of [5, 12, 30]) test(`both hands up for a second starts again, at ${fps} fps`, () => {
  const t = run((s) => [s < 2 ? DOWN : UP], 6, fps);
  assert.ok(t > 2.8 && t < 3.5, String(t));
});
test('a lost frame or two while the hands are up does not matter', () => {
  const t = run((s) => (s < 2 ? [DOWN] : Math.round(s * 12) % 6 === 0 ? [] : [UP]), 8);
  assert.ok(t !== null && t < 4.6, String(t));
});
test('hands still up from cheering do not count until they have been down', () => {
  assert.equal(run(() => [UP], 20), null);
  const t = run((s) => [s < 5 || s > 7 ? UP : DOWN], 12);
  assert.ok(t > 7.8 && t < 8.5, String(t));
});
test('one hand, nobody there, or standing still never starts a game', () => {
  assert.equal(run((s) => [s < 1 ? DOWN : ONE], 30), null);
  assert.equal(run(() => [], 30), null);
  assert.equal(run((s) => [Math.round(s * 12) % 5 ? DOWN : UP], 60), null);
});
test('practising shots and dunks in front of the results does not start a game', () => {
  assert.equal(run((s) => [pose(shotMove(s % (SHOT_TIME + 0.6)), place)], 30, 15), null);
  for (const k of Object.keys(MOVES)) assert.equal(run((s) => { const u = s % (MOVE_TIME + 0.5); return [u < MOVE_TIME ? pose(MOVES[k](u), place) : DOWN]; }, 30, 15), null, k);
});
test('either of two players can do it', () => assert.ok(run((s) => [DOWN, s < 1 ? DOWN : UP], 5) !== null));
test('hands out of the top of the picture count when the elbows are seen up', () => {
  const p = UP.map((q) => ({ ...q })); p[15].v = p[16].v = 0.1;
  assert.ok(handsUp(p));
  p[13].v = 0.1; assert.ok(!handsUp(p));
});
