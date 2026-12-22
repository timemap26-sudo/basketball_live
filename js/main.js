import { CameraSource, SimSource } from './source.js';
import { Session } from './session.js';
import { ArShoot } from './modes/arshoot.js';
import { DunkMode } from './modes/dunk.js';
import { RealHoop } from './modes/realhoop.js';
import { DUNKS } from './logic/dunk.js';
import { DISTANCES, LEVELS } from './logic/shot.js';
import { MOVES, MOVE_TIME, pose } from './logic/moves.js';
import { J, mid, clamp, smooth } from './logic/geometry.js';
import { rgbToHsv } from './logic/hoop.js';
import { C, drawFigure, drawBall, drawHoop } from './draw.js';
import { unlock, sound } from './audio.js';
import { saveVideo, Recorder } from './recorder.js';
import { load, save } from './store.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const data = load();
const set = data.settings = {
  hoop: 'ar', distance: 'mix', level: 'easy', time: 60, record: true, facing: 'user', realFacing: 'environment',
  pk: 'duel', dunk: 'free', names: ['玩家一', '玩家二'], rim: { x: 0.5, y: 0.35, w: 0.14 }, color: null, sound: true, ...data.settings,
};
sound.on = set.sound;

let open = null, session = null, file = null, ticket = 0, calib = null;

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  scrollTo(0, 0);
}
function oops(title, body) { $('oops').querySelector('h3').textContent = title; $('oops').querySelector('p').textContent = body; $('oops').showModal(); }

// ---------- setup ----------
const OPT = {
  hoop: ['籃框', [['ar', '虛擬籃框', '在家空手投'], ['real', '真實籃框', '球場上自動計分']]],
  pk: ['比什麼', [['duel', '同框搶分', '兩人站兩邊一起投'], ['turns', '輪流投', '同樣時間比高分'], ['real', '真實籃框', '輪流投真的球'], ['dunk', '灌籃大賽', '每人三次，評審打分']]],
  distance: ['距離', [['mix', '輪替', '每 15 秒換'], ...Object.entries(DISTANCES).map(([k, d]) => [k, d.name, `${d.pts} 分`])]],
  level: ['判定', Object.entries(LEVELS).map(([k, l]) => [k, l.name])],
  time: ['時間', [[60, '1 分鐘'], [120, '2 分鐘'], [300, '5 分鐘'], [0, '不限時']]],
  facing: ['鏡頭', [['user', '前鏡頭', '看得到自己'], ['environment', '後鏡頭', '別人幫你拍']]],
  realFacing: ['鏡頭', [['environment', '後鏡頭'], ['user', '前鏡頭']]],
  record: ['錄影', [[true, '錄下來'], [false, '不用']]],
};
function fields() {
  const rec = Recorder.supported ? ['record'] : [];
  if (open === 'dunk') return ['facing', ...rec];
  const kind = open === 'pk' ? set.pk : set.hoop;
  const head = [open === 'pk' ? 'pk' : 'hoop'];
  if (kind === 'real') return [...head, 'time', 'realFacing', ...rec];
  if (kind === 'dunk') return [...head, 'facing', ...rec];
  return [...head, 'distance', 'level', 'time', 'facing', ...rec];
}
function renderSetup() {
  $('setupTitle').textContent = { shoot: '投籃練習', pk: '和人 PK', dunk: '各種灌籃' }[open];
  let html = '';
  if (open === 'pk') html += `<fieldset><legend>誰和誰比</legend><div class="names">${set.names.map((n, i) => `<input id="name${i}" maxlength="8" aria-label="第 ${i + 1} 位名字" value="${esc(n)}">`).join('')}</div></fieldset>`;
  if (open === 'dunk') {
    const all = [['free', { name: '自由發揮', how: '怎麼灌都行，自動辨識招式' }], ...Object.entries(DUNKS)];
    html += `<div class="dunks">${all.map(([k, d]) => `<button data-dunk="${k}" aria-pressed="${set.dunk === k}"><canvas data-move="${k}"></canvas><b>${d.name}</b><small>${d.how}</small></button>`).join('')}</div>`;
  }
  html += fields().map((f) => `<fieldset><legend>${OPT[f][0]}</legend><div class="opts">${OPT[f][1].map(([v, n, s]) => {
    if (f === 'time' && v === 0 && open === 'pk') return '';
    return `<button data-set="${f}" data-value='${JSON.stringify(v)}' aria-pressed="${set[f] === v}">${n}${s ? `<small>${s}</small>` : ''}</button>`;
  }).join('')}</div></fieldset>`).join('');
  $('setupBody').innerHTML = html;
  const real = (open === 'pk' ? set.pk : set.hoop) === 'real' && open !== 'dunk';
  $('demo').hidden = real;
}
$('setupBody').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.dunk) set.dunk = b.dataset.dunk; else set[b.dataset.set] = JSON.parse(b.dataset.value);
  save(data);
  const key = b.dataset.dunk ? `[data-dunk="${set.dunk}"]` : `[data-set="${b.dataset.set}"][data-value='${b.dataset.value}']`;
  if (b.dataset.dunk) for (const x of document.querySelectorAll('[data-dunk]')) x.setAttribute('aria-pressed', x === b); else renderSetup();
  document.querySelector(key)?.focus({ preventScroll: true });
});
$('setupBody').addEventListener('input', (e) => {
  const i = { name0: 0, name1: 1 }[e.target.id];
  if (i !== undefined) { set.names[i] = e.target.value.trim() || ['玩家一', '玩家二'][i]; save(data); }
});
for (const b of document.querySelectorAll('[data-open]')) b.onclick = () => {
  open = b.dataset.open;
  if (open === 'pk' && !set.time) set.time = 60;
  renderSetup(); show('setup');
};
for (const b of document.querySelectorAll('[data-home]')) b.onclick = home;
function home() {
  const made = data.log.reduce((a, s) => a + s.made, 0), bits = [];
  if (made) bits.push(`累計投進 ${made} 球`);
  if (data.bestStreak) bits.push(`最多連進 ${data.bestStreak} 球`);
  if (data.bestDunk) bits.push(`灌籃最高 ${data.bestDunk} 分`);
  $('records').textContent = bits.join('，');
  clearVideo(); show('home');
}

// ---------- game ----------
function plan() {
  const names = open === 'pk' ? set.names : ['你'];
  const kind = open === 'dunk' ? 'dunk' : open === 'pk' ? set.pk : set.hoop;
  const ar = { distance: set.distance, level: set.level, names };
  if (kind === 'dunk') return { mode: () => new DunkMode({ target: open === 'dunk' && set.dunk !== 'free' ? set.dunk : null, names, contest: open === 'pk' }), players: 1, cutout: true, facing: set.facing, seconds: 0, turns: open === 'pk', names };
  if (kind === 'real') return { real: true, mode: () => new RealHoop({ rim: set.rim, color: set.color, names, turns: open === 'pk' }), players: 0, facing: set.realFacing, seconds: set.time, turns: open === 'pk', names };
  if (kind === 'duel') return { mode: () => new ArShoot({ ...ar, duel: true }), players: 2, facing: set.facing, seconds: set.time, turns: false, names };
  return { mode: () => new ArShoot({ ...ar, turns: kind === 'turns' }), players: 1, facing: set.facing, seconds: set.time, turns: kind === 'turns', names };
}

let lastDemo = false;
async function begin(demo) {
  unlock();
  lastDemo = demo;
  const p = plan(), me = ++ticket, source = demo ? new SimSource() : new CameraSource();
  clearVideo();
  show('play');
  for (const id of ['skip', 'manual', 'calib', 'ring', 'mute']) $(id).hidden = true;
  $('quit').hidden = false;
  try {
    await source.open(p.facing);
    if (me !== ticket) return source.close();
    if (!demo && p.players) {
      $('loading').hidden = false;
      await source.configure({ ...p, progress: (f) => { $('loading').querySelector('i').style.width = `${f * 100}%`; } });
    } else await source.configure(p);
    if (me !== ticket) return source.close();
    $('loading').hidden = true;
    if (p.real && !await calibrateRim(source, me)) return source.close();
  } catch (e) {
    source.close();
    if (me !== ticket) return;
    $('loading').hidden = true;
    show('setup');
    return explain(e);
  }
  const mode = p.mode();
  if (demo) source.next = mode.simMove?.bind(mode);
  $('mute').hidden = false;
  $('mute').textContent = sound.on ? '關聲音' : '開聲音';
  session = new Session({
    canvas: $('stage'), source, mode, config: { seconds: p.seconds, record: set.record && !demo, turns: p.turns, names: p.names },
    onPhase: (ph) => { $('skip').hidden = ph !== 'gate' && ph !== 'swap'; $('manual').hidden = !(p.real && ph === 'play'); },
    onEnd: (sum, video) => { session = null; if (me === ticket) finish(sum, video, demo); },
  });
  session.start();
}
function explain(e) {
  console.error(e);
  if (e.name === 'NotAllowedError' || e.name === 'SecurityError') return oops('鏡頭沒有開啟', '請允許這個網站使用相機：\n點網址列左邊的圖示，選「網站設定」，把「相機」改成「允許」，再按一次開始。');
  if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return oops('找不到鏡頭', '這台裝置沒有可用的鏡頭，可以先看示範。');
  if (e.name === 'NotReadableError' || e.name === 'AbortError') return oops('鏡頭正被使用', '請關掉其他正在用相機的 app，再按一次開始。');
  if (e.name === 'NoCameraApi') return oops('這個頁面不能用鏡頭', '請用 Safari 開啟 https 開頭的網址。');
  return oops('沒有準備好', `動作辨識載入失敗，請確認網路後再試一次。\n（${e.message}）`);
}
$('start').onclick = () => begin(false);
$('demo').onclick = () => begin(true);
$('again').onclick = () => begin(lastDemo);
$('skip').onclick = () => session?.skipGate();
$('mute').onclick = () => { unlock(); sound.on = set.sound = !sound.on; save(data); $('mute').textContent = sound.on ? '關聲音' : '開聲音'; };
$('quit').onclick = () => {
  if (session && session.phase !== 'gate' && (session.turn || session.phase !== 'count')) return session.quit();
  ticket++;
  session?.stop(); session = null;
  calib?.(false);
  $('loading').hidden = true;
  show('setup');
};
$('plus').onclick = () => session?.mode.count(true);
$('miss').onclick = () => session?.mode.count(false);
$('undo').onclick = () => session?.mode.undo();
// Leaving the app stops the camera on iPadOS, so finish the game with what was scored.
document.addEventListener('visibilitychange', () => { if (document.hidden && session?.source.live) session.phase === 'play' ? session.quit() : $('quit').click(); });

// ---------- marking the real rim ----------
function calibrateRim(source, me) {
  const cv = $('stage'), g = cv.getContext('2d', { alpha: false }), ring = $('ring'), size = $('ringSize');
  const READY = '把黃圈拖到籃框上，調到一樣寬';
  let picking = false, raf = 0;
  $('calibMsg').textContent = READY;
  $('calib').hidden = ring.hidden = false;
  size.value = set.rim.w * 100;
  const place = () => {
    const c = source.toStage(set.rim.x, set.rim.y);
    ring.style.left = `${c.x}px`; ring.style.top = `${c.y}px`; ring.style.width = `${set.rim.w * source.fit.w + 88}px`;
  };
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    source.layout(W, H); source.drawScene(g); place();
  };
  loop();
  let grab = null;
  ring.onpointerdown = (e) => {
    if (picking) return pick(e);
    const c = source.toStage(set.rim.x, set.rim.y);
    grab = { x: c.x - e.clientX, y: c.y - e.clientY }; ring.setPointerCapture(e.pointerId);
  };
  ring.onpointermove = (e) => {
    if (!grab) return;
    const v = source.toVideo(e.clientX + grab.x, e.clientY + grab.y);
    set.rim.x = clamp(v.x, 0.02, 0.98); set.rim.y = clamp(v.y, 0.02, 0.98);
  };
  ring.onpointerup = ring.onpointercancel = () => { grab = null; };
  size.oninput = () => { set.rim.w = size.value / 100; };
  const pick = (e) => {
    const v = source.toVideo(e.clientX, e.clientY), s = document.createElement('canvas'); s.width = s.height = 12;
    const sg = s.getContext('2d'), vid = source.video;
    sg.drawImage(vid, v.x * vid.videoWidth - 6, v.y * vid.videoHeight - 6, 12, 12, 0, 0, 12, 12);
    const px = sg.getImageData(0, 0, 12, 12).data, sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += px[i + k] / 144;
    set.color = rgbToHsv(...sum); picking = false;
    $('calibMsg').textContent = '記住球的顏色了。' + READY;
    $('pickBall').style.background = `rgb(${sum.map(Math.round)})`;
  };
  cv.onpointerdown = (e) => { if (picking) pick(e); };
  $('pickBall').style.background = '';
  $('pickBall').onclick = () => { picking = true; $('calibMsg').textContent = '請人把球拿到鏡頭前，點一下畫面上的球'; };
  return new Promise((ok) => {
    calib = (yes) => {
      cancelAnimationFrame(raf); calib = null; cv.onpointerdown = null;
      $('calib').hidden = ring.hidden = true; save(data); ok(yes && me === ticket);
    };
    $('calibOk').onclick = () => { unlock(); calib(true); };
  });
}

// ---------- results ----------
function clearVideo() {
  const v = $('resVideo').querySelector('video');
  if (v.src) { URL.revokeObjectURL(v.src); v.removeAttribute('src'); v.load(); }
  $('resVideo').hidden = true; file = null;
}
function finish(sum, video, demo) {
  const pk = sum.cards.length === 2, [a, b] = sum.cards;
  $('resTitle').textContent = (demo ? '示範：' : '') + (pk ? (a.score === b.score ? '平手，再來一場' : `${(a.score > b.score ? a : b).name} 贏了`) : sum.kind === 'dunk' ? '灌籃成績' : '投籃成績');
  const pct = (c) => (c.shots ? `${Math.round(c.made / c.shots * 100)}%` : '－');
  const dl = (rows) => `<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  $('resBody').innerHTML = `<div class="pair">${sum.cards.map((c) => {
    const head = pk ? `<h3>${esc(c.name)}</h3>` : '';
    if (sum.kind === 'dunk') {
      const big = pk ? `${c.score}<small>分</small>` : `${c.best}<small>最高分，滿分 50</small>`;
      return `<div class="card">${head}<div class="big">${big}</div>${c.dunks.length ? `<p>${c.dunks.slice(-8).map((d) => `${DUNKS[d.kind].name} ${d.total}`).join('、')}</p>` : '<p>這次還沒有灌進。手舉過頭之後要用力往下扣。</p>'}</div>`;
    }
    const third = sum.kind === 'shoot' ? ['姿勢', c.form === null ? '－' : c.form] : ['沒進', c.shots - c.made];
    const tip = sum.kind === 'shoot' && c.habit ? `<p>最常失手的原因：${c.habit}</p>` : c.shots ? '' : '<p>這次沒有偵測到出手。</p>';
    return `<div class="card">${head}<div class="big">${sum.kind === 'real' ? c.made : c.score}<small>${sum.kind === 'real' ? '球' : '分'}</small></div>${dl([['命中率', pct(c)], ['最多連進', c.best], third])}${tip}</div>`;
  }).join('')}</div>`;
  if (!demo) {
    if (sum.kind === 'dunk') data.bestDunk = Math.max(data.bestDunk, ...sum.cards.map((c) => c.best));
    else {
      data.bestStreak = Math.max(data.bestStreak, ...sum.cards.map((c) => c.best));
      data.log.push({ at: Date.now(), kind: sum.kind, made: sum.cards.reduce((n, c) => n + c.made, 0), shots: sum.cards.reduce((n, c) => n + c.shots, 0) });
      // Keep the total when old sessions are folded together.
      if (data.log.length > 200) { const [x, y, ...rest] = data.log; data.log = [{ ...y, made: x.made + y.made, shots: x.shots + y.shots }, ...rest]; }
    }
    save(data);
  }
  if (video?.size) { file = video; const v = $('resVideo').querySelector('video'); v.src = URL.createObjectURL(video); v.onloadedmetadata = () => { v.currentTime = 0.1; }; $('resVideo').hidden = false; }
  show('result');
}
$('saveVideo').onclick = () => file && saveVideo(file);

// ---------- puppets on the menu ----------
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const ballAt = (p, T) => {
  const near = Math.hypot(p[J.wrL].x - p[J.wrR].x, p[J.wrL].y - p[J.wrR].y) < 0.7 * T;
  return near ? mid(p[J.wrL], p[J.wrR]) : p[J.wrL].y < p[J.wrR].y - 0.6 * T ? p[J.wrL] : p[J.wrR];
};
function sizeUp(cv) {
  const k = Math.min(devicePixelRatio || 1, 2), W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * k) || cv.height !== Math.round(H * k)) { cv.width = Math.round(W * k); cv.height = Math.round(H * k); }
  const g = cv.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H);
  return [g, W, H];
}
const SLAM = { one: 1.2, two: 1.2, tomahawk: 1.28, reverse: 1.25, windmill: 1.3, spin: 1.3, legs: 1.4 };
const KINDS = Object.keys(DUNKS);
function hero(t) {
  const [g, W, H] = sizeUp($('hero'));
  const tall = W <= 860 || H > W, cx = tall ? W * 0.5 : W * 0.76, floor = tall ? H * 0.43 : H * 0.9;
  const T = tall ? Math.min(H * 0.064, W * 0.13) : Math.min(H * 0.135, W * 0.1), rw = T * 1.55;
  // A painted half court seen from the baseline: clay, blue key, cream lines.
  g.strokeStyle = C.line; g.lineWidth = Math.max(4, T * 0.07);
  g.fillStyle = C.clayDeep; g.fillRect(0, 0, W, floor - T * 0.9);
  g.fillStyle = C.blue; g.beginPath(); g.moveTo(cx - T * 1.9, floor - T * 0.9); g.lineTo(cx + T * 1.9, floor - T * 0.9); g.lineTo(cx + T * 3.4, H); g.lineTo(cx - T * 3.4, H); g.closePath(); g.fill(); g.stroke();
  if (tall) { g.fillStyle = C.clay; g.fillRect(0, floor + T * 0.7, W, H); g.beginPath(); g.moveTo(0, floor + T * 0.7); g.lineTo(W, floor + T * 0.7); g.stroke(); }
  g.beginPath(); g.moveTo(0, floor - T * 0.9); g.lineTo(W, floor - T * 0.9); g.stroke();
  g.fillStyle = C.night; g.fillRect(cx - T * 0.14, floor - T * 4.9, T * 0.28, T * 4);
  const len = 4.2, n = Math.floor(t / len), kind = KINDS[(n + 4) % KINDS.length], u = calm.matches ? 1.12 : t % len;
  const q = MOVES[kind](Math.min(u, MOVE_TIME)), hy = floor - T * 4.35, s = SLAM[kind];
  const rise = 1.15 * smooth((u - 0.6) / 0.4) * (1 - smooth((u - s - 0.35) / 0.35));
  const p = pose({ ...q, lift: Math.max(q.lift, rise) }, { x: cx, y: floor - T * 1.66, T });
  const after = u - s, wob = after > 0 ? Math.exp(-after * 3) : 0;
  const fx = { dip: Math.sin(after * 34) * 0.12 * wob, sway: Math.sin(after * 12) * wob * 1.2, flash: wob };
  drawHoop(g, cx, hy, rw, 'back', fx);
  if (after > 0 && after < 1.6) {
    let y = hy + after * T * 3 + after * after * T * 9; const fl = floor - T * 0.25;
    if (y > fl) y = fl - Math.abs(Math.sin((after - 0.55) * 5)) * T * Math.exp(-after);
    drawBall(g, cx, y, rw * 0.27, after * 4);
  }
  drawHoop(g, cx, hy, rw, 'front', fx);
  drawFigure(g, p, T, { shirt: C.sun, num: '1' });
  if (after <= 0 || after >= 1.9) { const b = ballAt(p, T); drawBall(g, b.x, b.y - T * 0.1, rw * 0.27, t * 2); }
}
function lessons(t) {
  document.querySelectorAll('#setupBody canvas').forEach((cv, i) => {
    const [g, W, H] = sizeUp(cv), T = W * 0.21;
    const free = cv.dataset.move === 'free', kind = free ? KINDS[Math.floor(t / 4) % KINDS.length] : cv.dataset.move;
    const u = calm.matches ? 1.0 : ((free ? t % 4 : t + i * 0.4) * 0.65) % MOVE_TIME;
    const p = pose(MOVES[kind](u), { x: W / 2, y: H * 0.63, T });
    drawFigure(g, p, T, { shirt: free ? C.night : i % 2 ? C.clay : C.blue, num: free ? '?' : String(i) });
    const b = ballAt(p, T); drawBall(g, b.x, b.y, T * 0.24, 0);
  });
}
(function menuLoop(ms) {
  requestAnimationFrame(menuLoop);
  if (!$('home').hidden) hero(ms / 1000); else if (!$('setup').hidden && open === 'dunk') lessons(ms / 1000);
})(0);

home();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
