import { clamp } from '../logic/geometry.js';
import { C, NUM, drawBall, text, plate } from '../draw.js';
import { play } from '../audio.js';
import { ArShoot } from './arshoot.js';

// Five spots round the arc, five balls on each rack. The last ball of a rack is gold and counts double: 30 in all.
export const SPOTS = ['左底角', '左側翼', '弧頂', '右側翼', '右底角'];
export const PER = 5, TOTAL = SPOTS.length * PER, RACK_TIME = 70;
const LOOK = [0.31, 0.26, 0.2, 0.26, 0.31]; // how far to the side the hoop hangs, as a share of the width

export class ThreePoint extends ArShoot {
  constructor({ level, names, turns }) {
    super({ distance: 'three', level, names, duel: false, turns });
    for (const c of this.cards) c.balls = [];
  }

  begin(turn) { super.begin(turn); this.out = 0; this.movedAt = -9; }
  get spot() { return Math.min(SPOTS.length - 1, Math.floor(this.out / PER)); }
  get gold() { return this.out % PER === PER - 1; }
  over() { return this.out >= TOTAL && !this.balls.some((b) => b.state === 'air'); }

  hoop() {
    const h = super.hoop();
    const x = this.W * (0.5 + LOOK[this.spot ?? 0] * this.side);
    this.sx = this.sx === undefined ? x : this.sx + (x - this.sx) * 0.08;
    return { ...h, x: this.sx };
  }

  release(e, i, t) {
    if (this.out >= TOTAL) return;
    const gold = this.gold;
    super.release(e, i, t);
    Object.assign(this.balls[this.balls.length - 1], { gold, pts: gold ? 2 : 1, n: this.out });
    this.out++;
    if (this.out % PER === 0 && this.out < TOTAL) { this.movedAt = t; play('beep'); }
  }

  arrive(b, h, t) { super.arrive(b, h, t); this.card(0).balls[b.n] = b.made ? b.pts : 0; }

  hud(g, t) {
    super.hud(g, t);
    const { W } = this, w = 244, x = W - 14 - w, two = this.cards.length === 2, y = two ? 156 : 14, c = this.card(0), at = this.spot;
    plate(g, x, y, w, 146, 'rgba(12,35,80,.9)', 8);
    text(g, this.out >= TOTAL ? '投完了' : SPOTS[at], x + 14, y + 24, 22, { align: 'left' });
    text(g, `剩 ${TOTAL - this.out} 球`, x + w - 14, y + 24, 18, { align: 'right', weight: 700 });
    // the arc, seen from above, with a dot for every spot
    const cx = x + w / 2, cy = y + 46;
    g.strokeStyle = C.line; g.lineWidth = 3; g.beginPath(); g.ellipse(cx, cy, 92, 46, 0, 0, Math.PI); g.stroke();
    SPOTS.forEach((_, i) => {
      const a = Math.PI * (1 - i / (SPOTS.length - 1)), px = cx + Math.cos(a) * 92, py = cy + Math.sin(a) * 46;
      const got = c.balls.slice(i * PER, i * PER + PER).reduce((n, v) => n + (v ?? 0), 0), done = this.out >= (i + 1) * PER;
      g.fillStyle = i === at && !done ? C.sun : done ? C.clay : C.blue; g.beginPath(); g.arc(px, py, 14, 0, 7); g.fill();
      if (done) text(g, String(got), px, py + 1, 21, { font: NUM });
    });
    for (let i = 0; i < PER; i++) {
      const n = at * PER + i, bx = x + 38 + i * 42, by = y + 122, v = c.balls[n];
      g.globalAlpha = n < this.out ? 0.35 : 1; drawBall(g, bx, by, 15, 0, i === PER - 1); g.globalAlpha = 1;
      if (v !== undefined) text(g, v ? '✓' : '×', bx, by + 1, 24, { fill: v ? C.sun : C.line, stroke: C.night });
    }
    const u = t - this.movedAt;
    if (u < 1.2 && this.out < TOTAL) {
      g.globalAlpha = clamp((1.2 - u) * 4, 0, 1);
      text(g, `換到${SPOTS[at]}`, W / 2, this.H * 0.62, Math.min(W * 0.07, 66), { fill: C.sun, stroke: C.night });
      g.globalAlpha = 1;
    }
  }

  summary() {
    const s = super.summary();
    return { kind: 'racks', cards: s.cards.map((c, i) => ({ ...c, racks: SPOTS.map((_, k) => this.cards[i].balls.slice(k * PER, k * PER + PER).reduce((n, v) => n + (v ?? 0), 0)) })) };
  }
}
