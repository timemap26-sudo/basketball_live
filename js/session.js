import { J, body, mid } from './logic/geometry.js';
import { Steady } from './logic/steady.js';
import { C, NUM, text, plate } from './draw.js';
import { play } from './audio.js';
import { Recorder } from './recorder.js';

/**
 * Runs one game: gate (is everyone in the picture?) → 3-2-1 → play → next turn or end.
 * A mode supplies: players on screen at once, needsBody, begin(turn), update(t, dt, players, fresh), draw(g, t), over(t).
 */
export class Session {
  constructor({ canvas, source, mode, config, onEnd, onPhase }) {
    Object.assign(this, { canvas, source, mode, config, onEnd, onPhase });
    this.g = canvas.getContext('2d', { alpha: false });
    this.turn = 0;
    this.people = [];
    this.steady = [new Steady(), new Steady()];
    this.frame = this.frame.bind(this);
    this.resize = this.resize.bind(this);
    mode.session = this;
  }

  start() {
    addEventListener('resize', this.resize);
    this.resize();
    if (this.config.record && Recorder.supported) {
      try { this.rec = new Recorder(); this.rec.start(this.canvas); } catch (e) { console.warn('recording off', e); this.rec = null; }
    }
    navigator.wakeLock?.request('screen').then((l) => { if (this.dead) l.release(); else this.lock = l; }).catch(() => {});
    this.last = performance.now() / 1000;
    this.enter('gate');
    this.raf = requestAnimationFrame(this.frame);
  }

  resize() {
    const W = this.canvas.clientWidth || innerWidth, H = this.canvas.clientHeight || innerHeight;
    if (W === this.W && H === this.H) return;
    this.W = W; this.H = H;
    this.k = Math.min(devicePixelRatio || 1, 1600 / Math.max(W, H));
    // MediaRecorder's H.264 encoder needs even sizes.
    this.canvas.width = Math.round(W * this.k / 2) * 2; this.canvas.height = Math.round(H * this.k / 2) * 2;
    this.source.layout(W, H);
    this.mode.layout?.(W, H);
  }

  enter(phase) {
    this.phase = phase;
    this.since = this.last;
    this.okSince = this.seenAt = null;
    if (phase === 'count') this.beeped = 0;
    if (phase === 'gate') this.mode.begin(this.turn);
    if (phase === 'play') { play('go'); this.playStart = this.last; this.mode.go?.(this.last); }
    this.onPhase?.(phase, this.turn);
  }

  skipGate() { if (this.phase === 'gate' || this.phase === 'swap') this.enter('count'); }

  /** Seconds left in this turn, or null when there is no clock. */
  get left() {
    if (!this.config.seconds) return null;
    return this.phase === 'play' ? Math.max(0, this.config.seconds - (this.last - this.playStart)) : this.config.seconds;
  }

  assign(t) {
    const n = this.mode.players, found = this.source.poses, out = Array(n).fill(null);
    if (n === 1) {
      let size = 0;
      for (const p of found) { const { T } = body(p); if (T > size) { size = T; out[0] = p; } }
    } else if (n === 2) {
      const cx = (p) => mid(p[J.shL], p[J.shR]).x;
      const s = [...found].sort((a, b) => cx(a) - cx(b));
      if (s.length >= 2) [out[0], out[1]] = [s[0], s[s.length - 1]];
      else if (s.length) out[cx(s[0]) < this.W / 2 ? 0 : 1] = s[0];
    }
    this.people = out.map((p, i) => this.steady[i].update(p, t));
  }

  inFrame(p) {
    if (!p) return false;
    const ok = (i, v) => p[i].v > v && p[i].x > 0 && p[i].x < this.W && p[i].y > 0 && p[i].y < this.H * 1.02;
    return [J.nose, J.shL, J.shR].every((i) => ok(i, 0.5)) && [J.hipL, J.hipR, ...(this.mode.needsFeet ? [J.anL, J.anR] : [])].every((i) => ok(i, 0.35));
  }

  /** Dunks need the picture to reach above the head, or raised arms and the jump leave it. */
  roomy(p) {
    if (!this.mode.needsFeet || !p) return true;
    return p[J.nose].y - (this.source.fit?.y ?? 0) > 1.15 * body(p).T;
  }

  frame() {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.frame);
    const t = performance.now() / 1000, dt = Math.min(0.1, t - this.last);
    this.last = t;
    const fresh = this.source.poll(t);
    if (fresh) this.assign(t);
    const g = this.g;
    g.setTransform(this.canvas.width / this.W, 0, 0, this.canvas.height / this.H, 0, 0);

    if (this.phase === 'gate') {
      const seen = !this.mode.needsBody || this.people.every((p) => this.inFrame(p));
      this.seenAt = seen ? this.seenAt ?? t : null;
      // In a small room there may be nowhere further back to go: ask for a while, then play anyway.
      this.tight = seen && !this.people.every((p) => this.roomy(p)) && t - this.seenAt < 8;
      const ok = seen && !this.tight;
      this.okSince = ok ? this.okSince ?? t : null;
      if (ok && t - this.okSince > 1 && t - this.since > 1.2) this.enter('count');
    } else if (this.phase === 'count') {
      const n = Math.floor(t - this.since) + 1;
      if (n > this.beeped && n <= 3) { this.beeped = n; play('beep'); }
      if (t - this.since >= 3) this.enter('play');
    } else if (this.phase === 'swap') {
      if (t - this.since > 6) this.enter('gate');
    } else if (this.phase === 'play') {
      if (this.left === 0 || this.mode.over?.(t)) this.endTurn();
    }
    this.mode.update(t, dt, this.people, fresh, this.phase === 'play');
    this.mode.draw(g, t, dt);
    this.overlay(g, t);
    if (this.phase === 'end' && t - this.since > 1.6 && !this.reported) { this.reported = true; this.finish(); }
  }

  endTurn() {
    play('buzzer');
    if (this.turn + 1 < (this.config.names?.length ?? 1) && this.config.turns) { this.turn++; this.enter('swap'); } else this.enter('end');
  }

  overlay(g, t) {
    if (!this.source.live && this.source.poses.length) { plate(g, this.W / 2 - 92, this.H - 46, 184, 36, C.night, 8); text(g, '示範，不是你的動作', this.W / 2, this.H - 27, 18); }
    const { W, H } = this, u = Math.min(W, H), veil = () => { g.fillStyle = 'rgba(12,35,80,.55)'; g.fillRect(0, 0, W, H); };
    if (this.phase === 'gate') {
      const two = this.mode.players === 2;
      if (this.mode.needsBody) {
        for (let i = 0; i < this.mode.players; i++) {
          const x = two ? W * (i ? 0.78 : 0.22) : W * this.mode.standAt, ok = this.inFrame(this.people[i]);
          const h = H * 0.74, w = Math.min(h * 0.5, W * 0.4);
          g.strokeStyle = ok ? C.sun : C.line; g.lineWidth = 6; g.setLineDash(ok ? [] : [22, 16]);
          g.beginPath(); g.roundRect(x - w / 2, H * 0.97 - h, w, h, 28); g.stroke(); g.setLineDash([]);
        }
        const msg = two ? '兩個人各站一邊，全身入鏡' : this.mode.needsFeet ? '往後站，從頭到腳都要入鏡' : '往後站，讓頭到膝蓋都入鏡';
        this.banner(g, this.okSince ? '很好，準備開始' : this.tight ? '再退後一點，手舉高也要入鏡' : msg);
      } else this.banner(g, '把 iPad 固定好，準備開始');
    } else if (this.phase === 'count') {
      const f = (t - this.since) % 1, n = 3 - Math.floor(t - this.since);
      if (n > 0) text(g, String(n), W / 2, H * 0.5, u * (0.62 - f * 0.12), { font: NUM, fill: C.sun, stroke: C.night });
    } else if (this.phase === 'swap') {
      veil();
      text(g, `換 ${this.config.names[this.turn]} 上場`, W / 2, H * 0.45, u * 0.1, { max: W * 0.86 });
      text(g, String(Math.ceil(6 - (t - this.since))), W / 2, H * 0.64, u * 0.18, { font: NUM, fill: C.sun });
    } else if (this.phase === 'end') {
      veil();
      text(g, this.left === 0 ? '時間到' : '比賽結束', W / 2, H / 2, u * 0.17);
    }
  }

  banner(g, s) {
    const { W, H } = this, size = Math.min(W * 0.045, 34), y = Math.max(H * 0.14, 122);
    g.font = `900 ${size}px ${NUM}`;
    const w = Math.min(W * 0.94, g.measureText(s).width + size * 2);
    plate(g, (W - w) / 2, y - size, w, size * 2, C.night, 8);
    text(g, s, W / 2, y, size, { max: w - size });
  }

  async finish() {
    const file = await this.rec?.stop().catch(() => null);
    this.rec = null;
    this.stop(true);
    this.onEnd?.(this.mode.summary(), file ?? null); // the camera now belongs to whoever listens
  }

  /** The player pressed 結束: keep what has been played so far. */
  quit() { if (!this.reported) { this.reported = true; this.finish(); } }

  stop(keepSource = false) {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    removeEventListener('resize', this.resize);
    this.lock?.release().catch(() => {});
    this.rec?.stop().catch(() => {});
    if (!keepSource) this.source.close();
  }
}

/** Clock at the top centre. */
export function drawClock(g, W, left) {
  if (left === null) return;
  const s = Math.ceil(left), txt = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const h = 64, w = 132;
  plate(g, W / 2 - w / 2, 14, w, h, C.night, 8);
  text(g, txt, W / 2, 14 + h / 2 + 3, 54, { font: NUM, fill: left <= 10 ? C.sun : C.line });
}

/** Big score block, readable from three metres away. */
export function drawScore(g, x, name, score, sub, color, align = 'left') {
  const w = 196, h = 132, x0 = align === 'left' ? x : x - w;
  plate(g, x0, 14, w, h, color, 8);
  text(g, name, x0 + 14, 33, 18, { align: 'left', weight: 700, max: w - 28 });
  text(g, String(score), x0 + 14, 96, 78, { align: 'left', font: NUM });
  text(g, sub, x0 + w - 14, 126, 20, { align: 'right', weight: 700 });
}
