let ac = null, noise = null;
export const sound = { on: true };

/** Must run inside a tap: iPadOS keeps audio locked until then. */
export function unlock() {
  try {
    ac ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state !== 'running') ac.resume();
    if (!noise) {
      noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
  } catch { ac = null; }
}

function tone(f0, f1, len, vol, type = 'sine', at = 0) {
  const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + len);
}
function hiss(freq, q, len, vol, { at = 0, rise = 0.01, type = 'bandpass' } = {}) {
  const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), t = ac.currentTime + at;
  s.buffer = noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(0.0008, t); g.gain.exponentialRampToValueAtTime(vol, t + rise); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
  s.connect(f).connect(g).connect(ac.destination); s.start(t, Math.random()); s.stop(t + len);
}
const FX = {
  swish: () => { hiss(3800, 0.8, 0.32, 0.5, { rise: 0.05 }); hiss(6500, 1, 0.22, 0.25, { at: 0.05 }); },
  rim: () => { tone(410, 380, 0.4, 0.35, 'triangle'); tone(1130, 1080, 0.22, 0.14); },
  step: () => tone(95, 55, 0.07, 0.35),
  bounce: () => tone(150, 60, 0.16, 0.6),
  throw: () => hiss(900, 0.7, 0.18, 0.16),
  beep: () => tone(660, 655, 0.14, 0.3, 'square'),
  go: () => tone(990, 985, 0.42, 0.3, 'square'),
  buzzer: () => { tone(220, 216, 0.95, 0.35, 'sawtooth'); tone(277, 272, 0.95, 0.25, 'sawtooth'); },
  slam: () => { tone(120, 38, 0.38, 0.9); tone(330, 280, 0.5, 0.3, 'triangle', 0.02); hiss(700, 0.5, 0.25, 0.5); },
  steal: () => { hiss(1800, 0.9, 0.12, 0.6); tone(240, 120, 0.12, 0.5); },
  cheer: () => { hiss(1100, 0.5, 1.9, 0.34, { rise: 0.25 }); hiss(2200, 0.7, 1.5, 0.16, { rise: 0.35 }); },
};
export function play(name) {
  if (!ac || !sound.on || ac.state !== 'running') return;
  try { FX[name]?.(); } catch { /* a missing sound must never stop a game */ }
}
