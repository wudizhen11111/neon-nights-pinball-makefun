'use strict';
/*
 * NEON NIGHTS — an original pinball game.
 * Runs offline in a desktop browser from its own files: no network, no
 * external assets. Canvas 2D, fixed-timestep physics, WebAudio beeps.
 *
 * Controls:
 *   Z / Left arrow  — left flipper        / (slash) / Right arrow — right flipper
 *   Mouse click left/right half of the table also flips.
 *   SPACE (hold)    — charge the plunger, release to launch
 *   R               — restart              P — pause              M — mute
 *
 * A `?scene=` URL parameter stages a still for screenshots (title, play,
 * ramp, gameover). It only sets a state the game can reach in normal play
 * and pauses physics; it changes nothing about how the game plays.
 */

const W = 540;
const H = 860;
const BALL_R = 9;
const GRAV = 1200;
const STEP = 1 / 120;
const DOME = { x: 270, y: 210, r: 250 }; // top arch the ball stays inside
const FLIP_LEN = 78;
const FLIP_REST = 25 * Math.PI / 180; // below horizontal, pointing inward
const FLIP_UP = -28 * Math.PI / 180; // above horizontal, pointing inward
const RAMP_GATE = { y: 250, x0: 55, x1: 135 };
const RAMP_P1 = { x: 270, y: -40 };
const RAMP_P2 = { x: 465, y: 155 };
const RAMP_TIME = 1.05;
const BALLS_PER_GAME = 3;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const DPR = Math.min(window.devicePixelRatio || 1, 2);
canvas.width = W * DPR;
canvas.height = H * DPR;
ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

/* ---------- tiny helpers ---------- */
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function dist2(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
/** Closest point on segment AB to P, as {x, y, t}. */
function closestOnSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = clamp(t, 0, 1);
  return { x: ax + dx * t, y: ay + dy * t, t };
}

/* ---------- audio (WebAudio beeps, no files) ---------- */
let audioCtx = null;
let muted = false;
function beep(freq0, freq1, dur, type, gain) {
  if (muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(freq1, 1), t + dur);
    g.gain.setValueAtTime(gain || 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  } catch (e) { /* audio is decoration; never break the game */ }
}
const sfx = {
  flipper() { beep(180, 320, 0.06, 'square', 0.05); },
  bumper() { beep(220, 520, 0.12, 'sine', 0.12); },
  sling() { beep(160, 90, 0.08, 'square', 0.09); },
  target() { beep(660, 660, 0.07, 'triangle', 0.1); },
  rollover() { beep(880, 990, 0.06, 'sine', 0.07); },
  ramp() { beep(523, 523, 0.09, 'triangle', 0.1); setTimeout(() => beep(659, 659, 0.09, 'triangle', 0.1), 90); setTimeout(() => beep(784, 784, 0.14, 'triangle', 0.1), 180); },
  jackpot() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, f, 0.12, 'triangle', 0.11), i * 100)); },
  drain() { beep(220, 55, 0.5, 'sawtooth', 0.1); },
  launch() { beep(140, 420, 0.18, 'sine', 0.09); },
  multi() { beep(440, 880, 0.2, 'triangle', 0.1); },
};

/* ---------- table definition ---------- */
// Static wall segments (the ball bounces off these).
const WALLS = [
  // left and right side walls (dome handles y < 210)
  { x1: 20, y1: 210, x2: 20, y2: 580, rest: 0.42 },
  { x1: 520, y1: 210, x2: 520, y2: 600, rest: 0.42 },
  // plunger lane divider
  { x1: 480, y1: 260, x2: 480, y2: 690, rest: 0.42 },
  // plunger lane floor (ball rests here before launch)
  { x1: 482, y1: 838, x2: 518, y2: 838, rest: 0.3 },
  // left lower guides: the orbit ball rides these onto the left flipper
  { x1: 20, y1: 580, x2: 110, y2: 690, rest: 0.42 },
  { x1: 110, y1: 690, x2: 160, y2: 750, rest: 0.42 },
  // right lower guides: the divider's ball rides these onto the right flipper
  { x1: 480, y1: 690, x2: 430, y2: 720, rest: 0.42 },
  { x1: 430, y1: 720, x2: 380, y2: 750, rest: 0.42 },
];
// Slingshot faces: segment + outward normal + triangle body (for drawing).
const SLINGS = [
  { x1: 125, y1: 600, x2: 205, y2: 645, nx: 0.49, ny: -0.87, body: [[125, 600], [205, 645], [130, 690]], flash: 0, cool: 0 },
  { x1: 415, y1: 600, x2: 335, y2: 645, nx: -0.49, ny: -0.87, body: [[415, 600], [335, 645], [410, 690]], flash: 0, cool: 0 },
];
const BUMPERS = [
  { x: 190, y: 295, r: 26, flash: 0 },
  { x: 350, y: 295, r: 26, flash: 0 },
  { x: 270, y: 195, r: 26, flash: 0 },
];
const TARGETS = [
  { x: 34, y: 372, h: 22, lit: false, flash: 0, cool: 0 },
  { x: 34, y: 410, h: 22, lit: false, flash: 0, cool: 0 },
  { x: 34, y: 448, h: 22, lit: false, flash: 0, cool: 0 },
];
const ROLLOVERS = [
  { x: 170, y: 148, lit: false },
  { x: 270, y: 138, lit: false },
  { x: 370, y: 148, lit: false },
];

/* ---------- game state ---------- */
function loadHi() {
  try { return parseInt(window.localStorage.getItem('neon-nights-hi') || '0', 10) || 0; }
  catch (e) { return 0; }
}
function saveHi(v) {
  try { window.localStorage.setItem('neon-nights-hi', String(v)); } catch (e) { /* offline-safe */ }
}

const G = {
  state: 'title', // title | playing | ballover | gameover
  paused: false,
  staged: false, // ?scene=... still: physics paused after staging
  score: 0,
  hi: loadHi(),
  ballsLeft: BALLS_PER_GAME,
  mult: 1,
  multT: 0,
  message: '',
  messageT: 0,
  ball: { x: 500, y: 822, vx: 0, vy: 0 },
  awaitingLaunch: false,
  plungerPower: 0,
  charging: false,
  ramp: null, // {t, p0:{x,y}} while the ball rides the ramp
  flipL: { pivot: { x: 169, y: 780 }, angle: FLIP_REST, prev: FLIP_REST, pressed: false },
  flipR: { pivot: { x: 371, y: 780 }, angle: -FLIP_REST, prev: -FLIP_REST, pressed: false },
  balloverT: 0,
  stuckT: 0,
  shake: 0,
  trail: [],
  particles: [],
  time: 0,
};

function flipTip(f) {
  return {
    x: f.pivot.x + Math.cos(f.angle) * FLIP_LEN,
    y: f.pivot.y + Math.sin(f.angle) * FLIP_LEN,
  };
}
function showMessage(text, dur) {
  G.message = text;
  G.messageT = dur || 1.4;
}
function addScore(n) {
  G.score += n * G.mult;
}
function burst(x, y, color, n) {
  for (let i = 0; i < (n || 8); i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 60 + Math.random() * 160;
    G.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.5 + Math.random() * 0.3, color });
  }
}

/* ---------- flow ---------- */
function newGame() {
  G.score = 0;
  G.ballsLeft = BALLS_PER_GAME;
  G.mult = 1;
  G.multT = 0;
  G.message = '';
  G.messageT = 0;
  G.ramp = null;
  G.particles = [];
  G.trail = [];
  for (const b of BUMPERS) b.flash = 0;
  for (const t of TARGETS) { t.lit = false; t.flash = 0; }
  for (const r of ROLLOVERS) r.lit = false;
  serveBall();
  G.state = 'playing';
}
function serveBall() {
  G.ball.x = 500;
  G.ball.y = 822;
  G.ball.vx = 0;
  G.ball.vy = 0;
  G.awaitingLaunch = true;
  G.plungerPower = 0;
  G.charging = false;
  G.ramp = null;
  G.stuckT = 0;
}
function loseBall() {
  sfx.drain();
  G.ballsLeft -= 1;
  G.ramp = null;
  if (G.ballsLeft > 0) {
    showMessage('BALL LOST', 1.2);
    G.state = 'ballover';
    G.balloverT = 1.2;
  } else {
    if (G.score > G.hi) { G.hi = G.score; saveHi(G.hi); }
    G.state = 'gameover';
    showMessage('', 0);
  }
}

/* ---------- physics ---------- */
function collideSegment(b, s) {
  const c = closestOnSeg(b.x, b.y, s.x1, s.y1, s.x2, s.y2);
  const dx = b.x - c.x, dy = b.y - c.y;
  const d2 = dx * dx + dy * dy;
  if (d2 >= BALL_R * BALL_R || d2 === 0) return false;
  const d = Math.sqrt(d2);
  const nx = dx / d, ny = dy / d;
  b.x = c.x + nx * BALL_R;
  b.y = c.y + ny * BALL_R;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) {
    const e = s.rest === undefined ? 0.42 : s.rest;
    b.vx -= (1 + e) * vn * nx;
    b.vy -= (1 + e) * vn * ny;
  }
  return true;
}
function flipperStep(f, dt) {
  f.prev = f.angle;
  const target = f.pressed
    ? (f === G.flipL ? FLIP_UP : -FLIP_UP)
    : (f === G.flipL ? FLIP_REST : -FLIP_REST);
  const speed = f.pressed ? 26 : 13; // rad/s up, slower spring back
  const diff = target - f.angle;
  const step = clamp(diff, -speed * dt, speed * dt);
  f.angle += step;
}
function flipperCollide(b, f) {
  const tip = flipTip(f);
  const c = closestOnSeg(b.x, b.y, f.pivot.x, f.pivot.y, tip.x, tip.y);
  const dx = b.x - c.x, dy = b.y - c.y;
  const d2 = dx * dx + dy * dy;
  if (d2 >= BALL_R * BALL_R || d2 === 0) return;
  const d = Math.sqrt(d2);
  const nx = dx / d, ny = dy / d;
  b.x = c.x + nx * BALL_R;
  b.y = c.y + ny * BALL_R;
  // Surface velocity of the flipper at the contact point.
  const omega = (f.angle - f.prev) / STEP;
  const rx = c.x - f.pivot.x, ry = c.y - f.pivot.y;
  const cvx = omega * -ry, cvy = omega * rx;
  const rvx = b.vx - cvx, rvy = b.vy - cvy;
  const vn = rvx * nx + rvy * ny;
  if (vn < 0) {
    b.vx -= 1.25 * vn * nx;
    b.vy -= 1.25 * vn * ny;
    // A rising flipper adds a little extra lift so hits feel alive.
    if (f.pressed) { b.vy -= 60; }
  }
}
function physics(dt) {
  const b = G.ball;

  // Flippers move first; their motion is the frame's surface velocity.
  flipperStep(G.flipL, dt);
  flipperStep(G.flipR, dt);

  if (G.ramp) {
    // Ball rides the ramp bezier; physics is suspended meanwhile.
    G.ramp.t += dt / RAMP_TIME;
    const t = Math.min(G.ramp.t, 1);
    const p0 = G.ramp.p0;
    const u = 1 - t;
    b.x = u * u * p0.x + 2 * u * t * RAMP_P1.x + t * t * RAMP_P2.x;
    b.y = u * u * p0.y + 2 * u * t * RAMP_P1.y + t * t * RAMP_P2.y;
    b.vx = 0; b.vy = 0;
    G.trail.push({ x: b.x, y: b.y, life: 0.4 });
    if (G.ramp.t >= 1) {
      const tx = 2 * (RAMP_P2.x - RAMP_P1.x), ty = 2 * (RAMP_P2.y - RAMP_P1.y);
      const len = Math.hypot(tx, ty) || 1;
      b.vx = (tx / len) * 520;
      b.vy = (ty / len) * 520;
      G.ramp = null;
    }
    tickTimers(dt);
    return;
  }

  const prevY = b.y;
  b.vy += GRAV * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;

  // Top dome: the ball stays inside the arch while it is up there.
  if (b.y < DOME.y + 4) {
    const dx = b.x - DOME.x, dy = b.y - DOME.y;
    const d = Math.hypot(dx, dy);
    const maxD = DOME.r - BALL_R;
    if (d > maxD && d > 0) {
      const nx = dx / d, ny = dy / d;
      b.x = DOME.x + nx * maxD;
      b.y = DOME.y + ny * maxD;
      const vn = b.vx * nx + b.vy * ny;
      if (vn > 0) { b.vx -= 1.42 * vn * nx; b.vy -= 1.42 * vn * ny; }
    }
  }
  for (const s of WALLS) collideSegment(b, s);

  // Plunger lane: the ball rests on the spring until launched.
  if (G.awaitingLaunch) {
    b.x = 500;
    b.vx = 0;
    if (G.charging) {
      G.plungerPower = Math.min(1, G.plungerPower + dt * 1.4);
      b.y = 822 - G.plungerPower * 6;
      b.vy = 0;
    } else {
      b.y = 822;
      b.vy = 0;
    }
  }

  // Bumpers.
  for (const bp of BUMPERS) {
    bp.flash = Math.max(0, bp.flash - dt * 3);
    const dx = b.x - bp.x, dy = b.y - bp.y;
    const d = Math.hypot(dx, dy);
    const minD = BALL_R + bp.r;
    if (d < minD && d > 0) {
      const nx = dx / d, ny = dy / d;
      b.x = bp.x + nx * minD;
      b.y = bp.y + ny * minD;
      const vn = b.vx * nx + b.vy * ny;
      const tx = -ny, ty = nx;
      const vt = b.vx * tx + b.vy * ty;
      b.vx = nx * 430 + tx * vt * 0.4;
      b.vy = ny * 430 + ty * vt * 0.4;
      void vn;
      bp.flash = 1;
      addScore(100);
      burst(bp.x, bp.y, '#ff2e88', 10);
      sfx.bumper();
      G.shake = 3;
    }
  }

  // Slingshots.
  for (const s of SLINGS) {
    s.flash = Math.max(0, s.flash - dt * 3);
    s.cool = Math.max(0, s.cool - dt);
    const c = closestOnSeg(b.x, b.y, s.x1, s.y1, s.x2, s.y2);
    const dx = b.x - c.x, dy = b.y - c.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < BALL_R * BALL_R && d2 > 0 && s.cool === 0) {
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      b.x = c.x + nx * BALL_R;
      b.y = c.y + ny * BALL_R;
      const tx = -ny, ty = nx;
      const vt = b.vx * tx + b.vy * ty;
      b.vx = s.nx * 400 + tx * vt * 0.3;
      b.vy = s.ny * 400 + ty * vt * 0.3;
      s.flash = 1;
      s.cool = 0.12;
      addScore(50);
      sfx.sling();
    }
  }

  // Standup targets on the left wall.
  for (const t of TARGETS) {
    t.flash = Math.max(0, t.flash - dt * 3);
    t.cool = Math.max(0, t.cool - dt);
    if (t.cool === 0 && b.x - BALL_R < t.x + 8 && b.x + BALL_R > t.x - 2 &&
        b.y > t.y - 4 && b.y < t.y + t.h + 4) {
      t.lit = true;
      t.flash = 1;
      t.cool = 0.3;
      b.vx = Math.abs(b.vx) * 0.9 + 60;
      addScore(150);
      sfx.target();
      if (TARGETS.every((x) => x.lit)) {
        addScore(1000);
        showMessage('JACKPOT +1000', 1.6);
        sfx.jackpot();
        for (const x of TARGETS) x.lit = false;
      }
    }
  }

  // Rollover lanes at the top.
  for (const r of ROLLOVERS) {
    if (!r.lit && dist2(b.x, b.y, r.x, r.y) < 15 * 15) {
      r.lit = true;
      addScore(25);
      sfx.rollover();
      if (ROLLOVERS.every((x) => x.lit)) {
        addScore(500);
        G.mult = 2;
        G.multT = 12;
        showMessage('DOUBLE SCORING!', 1.6);
        sfx.multi();
        for (const x of ROLLOVERS) x.lit = false;
      }
    }
  }

  // Ramp gate: crossing upward through the mouth at upper left.
  if (!G.ramp && prevY > RAMP_GATE.y && b.y <= RAMP_GATE.y &&
      b.x > RAMP_GATE.x0 && b.x < RAMP_GATE.x1 && b.vy < -80) {
    G.ramp = { t: 0, p0: { x: b.x, y: b.y } };
    addScore(250);
    showMessage('RAMP +250', 1.2);
    sfx.ramp();
  }

  // Flippers.
  flipperCollide(b, G.flipL);
  flipperCollide(b, G.flipR);

  // Ball trail.
  G.trail.push({ x: b.x, y: b.y, life: 0.25 });
  if (G.trail.length > 24) G.trail.shift();

  // Stuck ball nudge: a ball that sits still somewhere odd gets a push.
  const speed = Math.hypot(b.vx, b.vy);
  if (speed < 12 && !G.awaitingLaunch && G.state === 'playing') {
    G.stuckT += dt;
    if (G.stuckT > 2.5) {
      b.vx += (Math.random() - 0.5) * 120;
      b.vy -= 120;
      G.stuckT = 0;
    }
  } else {
    G.stuckT = 0;
  }

  // Drain.
  if (b.y > 858 && b.x < 475) {
    loseBall();
    return;
  }
  // Safety net: a ball that somehow leaves the table is a lost ball.
  if (b.y > 900 || b.x < -40 || b.x > W + 40) {
    loseBall();
    return;
  }

  tickTimers(dt);
}
function tickTimers(dt) {
  if (G.messageT > 0) G.messageT -= dt;
  if (G.multT > 0) {
    G.multT -= dt;
    if (G.multT <= 0) G.mult = 1;
  }
  for (const p of G.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 300 * dt;
    p.life -= dt;
  }
  G.particles = G.particles.filter((p) => p.life > 0);
  for (const t of G.trail) t.life -= dt;
  G.trail = G.trail.filter((t) => t.life > 0);
  G.shake = Math.max(0, G.shake - dt * 14);
}

/* ---------- main loop ---------- */
let last = performance.now();
let acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.1) dt = 0.1;
  G.time += dt;
  if (!G.paused && !G.staged) {
    if (G.state === 'playing') {
      acc += dt;
      let n = 0;
      while (acc >= STEP && n < 8) {
        physics(STEP);
        acc -= STEP;
        n += 1;
        if (G.state !== 'playing') { acc = 0; break; }
      }
      if (n === 8) acc = 0;
    } else if (G.state === 'ballover') {
      G.balloverT -= dt;
      tickTimers(dt);
      if (G.balloverT <= 0) {
        serveBall();
        G.state = 'playing';
      }
    } else {
      tickTimers(dt);
    }
  }
  draw();
}
requestAnimationFrame(frame);

/* ---------- drawing ---------- */
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function neonStroke(color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
}
function draw() {
  ctx.save();
  if (G.shake > 0.2) {
    ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);
  }
  // Backdrop.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b1030');
  bg.addColorStop(0.55, '#12082e');
  bg.addColorStop(1, '#0a0618');
  ctx.fillStyle = bg;
  ctx.fillRect(-10, -10, W + 20, H + 20);
  // Faint starfield dots.
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  for (let i = 0; i < 40; i++) {
    const sx = (i * 137.5) % W, sy = (i * 89.3) % H;
    ctx.fillRect(sx, sy, 1.6, 1.6);
  }
  // Playfield panel.
  ctx.fillStyle = '#131a3a';
  rr(8, 8, W - 16, H - 16, 26);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,229,255,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Ramp track (raised lane, drawn under the ball).
  ctx.beginPath();
  ctx.moveTo(95, 250);
  ctx.quadraticCurveTo(RAMP_P1.x, RAMP_P1.y, RAMP_P2.x, RAMP_P2.y);
  ctx.strokeStyle = 'rgba(0,229,255,0.16)';
  ctx.lineWidth = 26;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(95, 250);
  ctx.quadraticCurveTo(RAMP_P1.x, RAMP_P1.y, RAMP_P2.x, RAMP_P2.y);
  ctx.strokeStyle = 'rgba(0,229,255,0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#00e5ff';
  ctx.font = 'bold 13px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('RAMP', 120, 210);

  // Dome + walls.
  ctx.beginPath();
  ctx.arc(DOME.x, DOME.y, DOME.r, Math.PI, 0);
  neonStroke('#00e5ff', 3);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.beginPath();
  for (const s of WALLS) {
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
  }
  ctx.strokeStyle = '#3d5afe';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Rollover lanes.
  for (const r of ROLLOVERS) {
    ctx.beginPath();
    ctx.arc(r.x, r.y, 11, 0, Math.PI * 2);
    ctx.fillStyle = r.lit ? '#ffe600' : 'rgba(255,230,0,0.18)';
    ctx.shadowColor = '#ffe600';
    ctx.shadowBlur = r.lit ? 16 : 0;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.fillStyle = '#ffe600';
  ctx.font = 'bold 11px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('LANES', 270, 118);

  // Bumpers.
  for (const bp of BUMPERS) {
    ctx.beginPath();
    ctx.arc(bp.x, bp.y, bp.r, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(bp.x - 8, bp.y - 8, 4, bp.x, bp.y, bp.r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.35, bp.flash > 0.3 ? '#ff8ab8' : '#ff2e88');
    g.addColorStop(1, '#8f0f4d');
    ctx.fillStyle = g;
    ctx.shadowColor = '#ff2e88';
    ctx.shadowBlur = bp.flash > 0.3 ? 26 : 12;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#ffd7ea';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px Arial, sans-serif';
    ctx.fillText('100', bp.x, bp.y + 4);
  }

  // Standup targets.
  for (const t of TARGETS) {
    rr(t.x - 4, t.y, 12, t.h, 4);
    ctx.fillStyle = t.lit ? '#00e676' : 'rgba(0,230,118,0.25)';
    ctx.shadowColor = '#00e676';
    ctx.shadowBlur = t.lit || t.flash > 0.3 ? 14 : 0;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#00e676';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.fillStyle = '#00e676';
  ctx.font = 'bold 11px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('150', 50, 384);
  ctx.fillText('150', 50, 422);
  ctx.fillText('150', 50, 460);

  // Slingshots.
  for (const s of SLINGS) {
    ctx.beginPath();
    ctx.moveTo(s.body[0][0], s.body[0][1]);
    ctx.lineTo(s.body[1][0], s.body[1][1]);
    ctx.lineTo(s.body[2][0], s.body[2][1]);
    ctx.closePath();
    ctx.fillStyle = s.flash > 0.3 ? '#ffab00' : 'rgba(255,171,0,0.55)';
    ctx.shadowColor = '#ffab00';
    ctx.shadowBlur = s.flash > 0.3 ? 18 : 6;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#ffd54f';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Plunger + spring.
  ctx.fillStyle = '#5c6bc0';
  rr(492, 700, 16, 132, 6);
  ctx.fill();
  ctx.fillStyle = '#c5cae9';
  ctx.font = 'bold 11px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('LAUNCH', 500, 690);
  if (G.awaitingLaunch && G.state === 'playing') {
    const p = G.plungerPower;
    ctx.fillStyle = p > 0.66 ? '#ff1744' : p > 0.33 ? '#ffab00' : '#00e676';
    rr(486, 836 - p * 90, 28, 6 + p * 90, 3);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.fillText(G.charging ? 'RELEASE!' : 'HOLD SPACE', 500, 668);
  }

  // Ball trail.
  for (const t of G.trail) {
    ctx.beginPath();
    ctx.arc(t.x, t.y, BALL_R * (t.life / 0.25) * 0.7, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(0,229,255,${(t.life / 0.25) * 0.35})`;
    ctx.fill();
  }
  // Particles.
  for (const p of G.particles) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = p.color;
    ctx.globalAlpha = clamp(p.life * 2, 0, 1);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Flippers.
  for (const f of [G.flipL, G.flipR]) {
    const tip = flipTip(f);
    ctx.beginPath();
    ctx.moveTo(f.pivot.x, f.pivot.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.strokeStyle = '#ffea00';
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.shadowColor = '#ffea00';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(f.pivot.x, f.pivot.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#ff1744';
    ctx.fill();
  }

  // Ball.
  const b = G.ball;
  if (G.state !== 'title') {
    const g = ctx.createRadialGradient(b.x - 3, b.y - 3, 1, b.x, b.y, BALL_R);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.5, '#b3e5fc');
    g.addColorStop(1, '#0288d1');
    ctx.beginPath();
    ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.shadowColor = '#4fc3f7';
    ctx.shadowBlur = 14;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // HUD.
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px Arial, sans-serif';
  ctx.shadowColor = '#00e5ff';
  ctx.shadowBlur = 10;
  ctx.fillText(String(G.score).padStart(6, '0'), 270, 58);
  ctx.shadowBlur = 0;
  ctx.font = 'bold 13px Arial, sans-serif';
  ctx.fillStyle = '#90a4ae';
  ctx.fillText('HI ' + String(Math.max(G.hi, G.score)).padStart(6, '0'), 270, 78);
  ctx.fillStyle = G.mult > 1 ? '#ffe600' : '#546e7a';
  ctx.font = 'bold 13px Arial, sans-serif';
  ctx.fillText(G.mult > 1 ? 'x2 SCORING ' + Math.ceil(G.multT) + 's' : 'x1', 440, 58);
  // Balls left.
  for (let i = 0; i < BALLS_PER_GAME; i++) {
    ctx.beginPath();
    ctx.arc(52 + i * 22, 52, 7, 0, Math.PI * 2);
    ctx.fillStyle = i < G.ballsLeft ? '#4fc3f7' : 'rgba(79,195,247,0.18)';
    ctx.fill();
  }
  ctx.fillStyle = '#90a4ae';
  ctx.font = 'bold 11px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('BALLS', 30, 76);

  // Center message.
  if (G.messageT > 0 && G.message) {
    ctx.globalAlpha = clamp(G.messageT, 0, 1);
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.fillStyle = '#ffe600';
    ctx.shadowColor = '#ff6d00';
    ctx.shadowBlur = 18;
    ctx.textAlign = 'center';
    ctx.fillText(G.message, 270, 470);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  // Title overlay.
  if (G.state === 'title') {
    ctx.fillStyle = 'rgba(5,8,24,0.72)';
    ctx.fillRect(8, 8, W - 16, H - 16);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#00e5ff';
    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 24;
    ctx.font = 'bold 64px Arial, sans-serif';
    ctx.fillText('NEON', 270, 300);
    ctx.fillStyle = '#ff2e88';
    ctx.shadowColor = '#ff2e88';
    ctx.fillText('NIGHTS', 270, 372);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText('P I N B A L L', 270, 420);
    ctx.font = '15px Arial, sans-serif';
    ctx.fillStyle = '#b0bec5';
    ctx.fillText('Bumpers 100  ·  Ramp 250  ·  Targets 150', 270, 470);
    ctx.fillText('Light all 3 lanes for double scoring', 270, 496);
    ctx.fillText('3 balls — chase the high score', 270, 522);
    ctx.fillStyle = '#ffe600';
    ctx.font = 'bold 20px Arial, sans-serif';
    if (Math.floor(G.time * 2) % 2 === 0) ctx.fillText('PRESS SPACE TO START', 270, 590);
    ctx.fillStyle = '#90a4ae';
    ctx.font = '14px Arial, sans-serif';
    ctx.fillText('Z / ← left flipper      / / → right flipper', 270, 640);
    ctx.fillText('Hold SPACE to launch  ·  R restart  ·  M mute', 270, 666);
    if (G.hi > 0) {
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px Arial, sans-serif';
      ctx.fillText('HIGH SCORE  ' + G.hi, 270, 716);
    }
  }

  // Game over overlay.
  if (G.state === 'gameover') {
    ctx.fillStyle = 'rgba(5,8,24,0.72)';
    ctx.fillRect(8, 8, W - 16, H - 16);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff2e88';
    ctx.shadowColor = '#ff2e88';
    ctx.shadowBlur = 22;
    ctx.font = 'bold 52px Arial, sans-serif';
    ctx.fillText('GAME OVER', 270, 330);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.fillText('SCORE  ' + G.score, 270, 400);
    ctx.fillStyle = '#ffe600';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillText('HIGH SCORE  ' + Math.max(G.hi, G.score), 270, 446);
    ctx.fillStyle = '#b0bec5';
    ctx.font = '15px Arial, sans-serif';
    ctx.fillText('Press R or SPACE to play again', 270, 510);
  }

  // Pause veil.
  if (G.paused && G.state === 'playing') {
    ctx.fillStyle = 'rgba(5,8,24,0.6)';
    ctx.fillRect(8, 8, W - 16, H - 16);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PAUSED', 270, 440);
  }
  ctx.restore();
}

/* ---------- input ---------- */
function pressFlipper(side, down) {
  const f = side === 'left' ? G.flipL : G.flipR;
  if (down && !f.pressed) sfx.flipper();
  f.pressed = down;
}
function startOrLaunch() {
  if (G.state === 'title' || G.state === 'gameover') {
    newGame();
  }
}
window.addEventListener('keydown', (e) => {
  if (e.repeat) {
    if (e.code === 'Space') e.preventDefault();
    return;
  }
  switch (e.code) {
    case 'KeyZ':
    case 'ArrowLeft':
      pressFlipper('left', true);
      e.preventDefault();
      break;
    case 'Slash':
    case 'ArrowRight':
      pressFlipper('right', true);
      e.preventDefault();
      break;
    case 'Space':
      e.preventDefault();
      if (G.state === 'title' || G.state === 'gameover') { startOrLaunch(); break; }
      if (G.awaitingLaunch && G.state === 'playing') { G.charging = true; }
      break;
    case 'ArrowDown':
      if (G.awaitingLaunch && G.state === 'playing') { G.charging = true; }
      break;
    case 'KeyR':
      newGame();
      break;
    case 'KeyP':
      if (G.state === 'playing') G.paused = !G.paused;
      break;
    case 'KeyM':
      muted = !muted;
      break;
    default:
      break;
  }
});
window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'KeyZ':
    case 'ArrowLeft':
      pressFlipper('left', false);
      break;
    case 'Slash':
    case 'ArrowRight':
      pressFlipper('right', false);
      break;
    case 'Space':
    case 'ArrowDown': {
      if (G.charging && G.awaitingLaunch && G.state === 'playing') {
        const power = Math.max(G.plungerPower, 0.08);
        G.ball.vy = -(700 + 900 * power);
        G.ball.vx = 0;
        G.awaitingLaunch = false;
        G.charging = false;
        G.plungerPower = 0;
        sfx.launch();
      }
      G.charging = false;
      break;
    }
    default:
      break;
  }
});
canvas.addEventListener('pointerdown', (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  if (G.state === 'title' || G.state === 'gameover') { startOrLaunch(); return; }
  if (x < 0.5) pressFlipper('left', true); else pressFlipper('right', true);
});
window.addEventListener('pointerup', () => {
  pressFlipper('left', false);
  pressFlipper('right', false);
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

/* ---------- staged scenes for screenshots (real game states, physics paused) ---------- */
function applyScene(name) {
  G.staged = true;
  if (name === 'play') {
    newGame();
    G.score = 1250;
    G.ball.x = 262; G.ball.y = 430; G.ball.vx = -160; G.ball.vy = -320;
    G.awaitingLaunch = false;
    ROLLOVERS[0].lit = true;
    BUMPERS[0].flash = 1;
    G.trail = [{ x: 300, y: 560, life: 0.2 }, { x: 285, y: 500, life: 0.18 }, { x: 272, y: 460, life: 0.15 }];
  } else if (name === 'ramp') {
    newGame();
    G.score = 3400;
    G.awaitingLaunch = false;
    G.ramp = { t: 0.45, p0: { x: 95, y: 250 } };
    const t = 0.45, u = 1 - t;
    G.ball.x = u * u * 95 + 2 * u * t * RAMP_P1.x + t * t * RAMP_P2.x;
    G.ball.y = u * u * 250 + 2 * u * t * RAMP_P1.y + t * t * RAMP_P2.y;
    showMessage('RAMP +250', 99);
    G.messageT = 99;
    G.trail = [];
  } else if (name === 'gameover') {
    newGame();
    G.score = 12850;
    G.hi = Math.max(G.hi, 12850);
    G.ballsLeft = 0;
    G.state = 'gameover';
  }
  // 'title' (or anything else) keeps the title screen.
}
const scene = new URLSearchParams(window.location.search).get('scene');
if (scene) applyScene(scene);

/* ---------- debug hook for automated play-testing only ---------- */
window.PINBALL = {
  state() {
    return {
      state: G.state,
      score: G.score,
      hi: G.hi,
      ballsLeft: G.ballsLeft,
      mult: G.mult,
      ball: { x: Math.round(G.ball.x), y: Math.round(G.ball.y), vx: Math.round(G.ball.vx), vy: Math.round(G.ball.vy) },
      awaitingLaunch: G.awaitingLaunch,
      ramp: G.ramp !== null,
      paused: G.paused,
      flipL: Math.round(G.flipL.angle * 100) / 100,
      flipR: Math.round(G.flipR.angle * 100) / 100,
    };
  },
  start() { startOrLaunch(); },
  charge(power) {
    if (!G.awaitingLaunch) return false;
    G.charging = true;
    G.plungerPower = power;
    return true;
  },
  release() {
    if (!G.awaitingLaunch) return false;
    const power = Math.max(G.plungerPower, 0.08);
    G.ball.vy = -(700 + 900 * power);
    G.ball.vx = 0;
    G.awaitingLaunch = false;
    G.charging = false;
    G.plungerPower = 0;
    return true;
  },
  flip(side, down) { pressFlipper(side, down); },
  drain() {
    G.ball.x = 270; G.ball.y = 840; G.ball.vx = 0; G.ball.vy = 50;
    G.awaitingLaunch = false;
    G.ramp = null;
  },
};
