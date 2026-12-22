import { HoopTracker, GRID, SPAN } from '../logic/hoop.js';
import { C, NUM, text } from '../draw.js';
import { drawClock, drawScore } from '../session.js';
import { play } from '../audio.js';

/** A real ball at a real rim: the camera counts. rim is {x, y, w} as fractions of the video. */
export class RealHoop {
  constructor({ rim, color, names, turns }) {
    Object.assign(this, { rim, names, turns });
    this.players = 0;
    this.needsBody = false;
    this.tracker = new HoopTracker(color ?? undefined);
    this.crop = Object.assign(document.createElement('canvas'), { width: GRID, height: GRID });
    this.cg = this.crop.getContext('2d', { willReadFrequently: true });
    this.cards = (turns ? names : [names[0]]).map((name) => ({ name, score: 0, made: 0, shots: 0, streak: 0, best: 0, log: [] }));
    this.trail = [];
  }
  begin(turn) { this.turn = turn; this.note = null; }
  go() { this.tracker.reset(); }
  get card() { return this.cards[this.turns ? this.turn : 0]; }

  /** Crop square in video pixels. */
  box() {
    const v = this.session.source.video, s = this.rim.w * v.videoWidth * SPAN;
    return { x: this.rim.x * v.videoWidth - s / 2, y: this.rim.y * v.videoHeight - s / 2, s };
  }

  update(t, dt, people, fresh, live) {
    if (!fresh || !live || !this.session.source.live) return;
    const b = this.box();
    this.cg.fillStyle = '#808080'; this.cg.fillRect(0, 0, GRID, GRID);
    this.cg.drawImage(this.session.source.video, b.x, b.y, b.s, b.s, 0, 0, GRID, GRID);
    const e = this.tracker.update(this.cg.getImageData(0, 0, GRID, GRID).data, t);
    if (this.tracker.ball) this.trail.push({ ...this.tracker.ball, t });
    this.trail = this.trail.filter((q) => t - q.t < 0.7);
    if (e) this.count(e.type === 'made', t);
  }

  count(made, t = performance.now() / 1000) {
    const c = this.card;
    c.log.push({ made, streak: c.streak, best: c.best });
    c.shots++;
    if (made) { c.made++; c.score++; c.streak++; c.best = Math.max(c.best, c.streak); play('swish'); if (c.streak >= 3) play('cheer'); } else c.streak = 0;
    this.note = { t, made, s: made ? (c.streak >= 3 ? `連進 ${c.streak} 球` : '進！') : '沒進' };
  }
  undo() {
    const c = this.card, l = c.log.pop();
    if (!l) return;
    c.shots--; if (l.made) { c.made--; c.score--; }
    c.streak = l.streak; c.best = l.best; this.note = null;
  }

  draw(g, t) {
    const s = this.session, src = s.source, { W, H } = s;
    src.drawScene(g);
    if (src.live) {
      const f = src.fit, c = src.toStage(this.rim.x, this.rim.y), w = this.rim.w * f.w;
      const hot = this.note && t - this.note.t < 1;
      g.strokeStyle = hot && this.note.made ? C.sun : C.line; g.lineWidth = hot ? 9 : 4;
      g.beginPath(); g.ellipse(c.x, c.y, w / 2, w * 0.15, 0, 0, 7); g.stroke();
      const dir = src.mirror ? -1 : 1;
      for (const q of this.trail) {
        g.globalAlpha = 1 - (t - q.t) / 0.7; g.fillStyle = C.sun;
        g.beginPath(); g.arc(c.x + q.u * w * dir, c.y + q.v * w, w * 0.11, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
    }
    drawClock(g, W, s.left);
    this.cards.forEach((c, i) => drawScore(g, i ? W - 14 : 14, c.name, c.score, `${c.made}/${c.shots}`, i ? C.blue : C.clay, i ? 'right' : 'left'));
    if (this.note && t - this.note.t < 1.4) text(g, this.note.s, W / 2, H * 0.62, Math.min(W, H) * 0.15, { fill: this.note.made ? C.sun : C.line, stroke: C.night, font: NUM });
  }

  summary() { return { kind: 'real', cards: this.cards.map(({ log, ...c }) => c) }; }
}
