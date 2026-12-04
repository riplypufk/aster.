/* =====================================================================
   АСТЕРОИДЫ И КОМЕТЫ — клиентская логика
   Структура файла:
     1. Вспомогательные функции
     2. Шум (для рисования «камня»)
     3. Эффекты: звёзды-искры с параллаксом, зерно, загрузка, часы, печатная машинка, счётчики
     4. Навигация и нижняя строка состояния
     5. Графика на canvas: 3D-астероиды, анатомия кометы, фото, орбиты
     6. Запуск
   ===================================================================== */
'use strict';

// HELPERS

const $  = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const fmt = (n, d = 0) =>
  n.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fitCanvas(cv) {
  const r = cv.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

const resizeHandlers = [];
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => resizeHandlers.forEach(fn => fn()), 120);
});

function loopWhenVisible(el, draw, fps = 60) {
  let visible = false, raf = 0, last = 0;
  let elapsed = 0;
  const interval = 1000 / fps;

  function frame(now) {
    if (!visible) return;
    raf = requestAnimationFrame(frame);
    if (last === 0) {
      last = now;
      draw(elapsed, 0);
      return;
    }
    if (now - last < interval - 2) return;
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    elapsed += dt;
    draw(elapsed, dt);
  }
  const redraw = () => draw(elapsed, 0);

  if (reduceMotion || !('IntersectionObserver' in window)) {
    redraw();
  } else {
    new IntersectionObserver(entries => {
      visible = entries[entries.length - 1].isIntersecting;
      if (visible) {
        cancelAnimationFrame(raf);
        last = 0;
        raf = requestAnimationFrame(frame);
      } else {
        cancelAnimationFrame(raf);
      }
    }).observe(el);
  }
  return { redraw };
}

function fillSpec(dl, rows) {
  dl.textContent = '';
  const refs = [];
  rows.forEach(([k, v]) => {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = v;
    row.append(dt, dd); dl.append(row);
    refs.push(dd);
  });
  return refs;
}

// RELIEF NOISE
function makeNoise(seed) {
  const rnd = mulberry32(seed);
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const P = new Uint8Array(512);
  for (let i = 0; i < 512; i++) P[i] = perm[i & 255];
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) vals[i] = rnd() * 2 - 1;

  const fade = t => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a + (b - a) * t;

  function n3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const X = xi & 255, Y = yi & 255, Z = zi & 255;
    const v = (a, b, c) => vals[P[P[P[X + a] + Y + b] + Z + c]];
    const u = fade(xf), w = fade(yf), s = fade(zf);
    return lerp(
      lerp(lerp(v(0, 0, 0), v(1, 0, 0), u), lerp(v(0, 1, 0), v(1, 1, 0), u), w),
      lerp(lerp(v(0, 0, 1), v(1, 0, 1), u), lerp(v(0, 1, 1), v(1, 1, 1), u), w),
      s);
  }
  return (x, y, z) =>
    n3(x, y, z) * 0.58 +
    n3(x * 2.15, y * 2.15, z * 2.15) * 0.28 +
    n3(x * 4.4, y * 4.4, z * 4.4) * 0.14;
}

// DITHER
function makeBayer(n) {
  let m = [[0]];
  while (m.length < n) {
    const s = m.length, out = [];
    for (let y = 0; y < s * 2; y++) {
      out.push([]);
      for (let x = 0; x < s * 2; x++) {
        const q = (y < s ? 0 : 1) * 2 + (x < s ? 0 : 1);
        out[y][x] = m[y % s][x % s] * 4 + [0, 2, 3, 1][q];
      }
    }
    m = out;
  }
  const flat = m.flat(), total = n * n;
  return { n, thr: flat.map(v => (v + 0.5) / total) };
}
const BAYER8 = makeBayer(8);
const BAYER4 = makeBayer(4);

// EFFECTS

function initStarfield() {
  const cv = $('#starfield');
  if (!cv) return;
  let ctx, w = 0, h = 0;
  const rnd = mulberry32(2026);
  
  // stars
  const totalStars = 115;
  const stars = Array.from({ length: totalStars }, (_, idx) => {
    const layer = rnd(); // parallax depth 0..1
    const isBlue = rnd() > 0.45;
    return {
      x: rnd(),
      y: rnd(),
      rx: 2.2 + Math.pow(layer, 1.5) * 4.2,
      ry: (2.2 + Math.pow(layer, 1.5) * 4.2) * (1.28 + rnd() * 0.5),
      parallax: 0.04 + layer * 0.16,
      baseAlpha: 0.35 + layer * 0.5,
      phase: (idx / totalStars) * TAU + rnd() * 0.4,
      freq: 0.45 + rnd() * 0.35,
      color: isBlue ? [165, 210, 255] : [244, 249, 255]
    };
  });

  function drawSpark(x, y, rx, ry) {
    const cx = rx * 0.001;
    const cy = ry * 0.001;
    ctx.beginPath();
    ctx.moveTo(x, y - ry);
    ctx.quadraticCurveTo(x + cx, y - cy, x + rx, y);
    ctx.quadraticCurveTo(x + cx, y + cy, x, y + ry);
    ctx.quadraticCurveTo(x - cx, y + cy, x - rx, y);
    ctx.quadraticCurveTo(x - cx, y - cy, x, y - ry);
    ctx.closePath();
    ctx.fill();
  }

  function resize() {
    ({ ctx, w, h } = fitCanvas(cv));
  }

  function render(now) {
    if (!w) resize();
    ctx.clearRect(0, 0, w, h);
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const t = now * 0.001;

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const sx = s.x * w;
      let sy = (s.y * h - scrollY * s.parallax) % h;
      if (sy < 0) sy += h;

      const wave = reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * s.freq + s.phase);
      const pulse = Math.pow(wave, 2.2);
      const a = clamp(s.baseAlpha * (0.68 + 0.36 * pulse), 0.12, 0.96);
      const scale = 0.88 + 0.16 * pulse;
      const [cr, cg, cb] = s.color;

      if (s.rx > 3.6) {
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${(a * 0.18).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.rx * 0.65, 0, TAU);
        ctx.fill();
      }

      ctx.fillStyle = `rgba(${cr},${cg},${cb},${a.toFixed(3)})`;
      drawSpark(sx, sy, s.rx * scale, s.ry * scale);
    }

    if (!reduceMotion) requestAnimationFrame(render);
  }

  resize();
  resizeHandlers.push(() => {
    resize();
    if (reduceMotion) render(0);
  });

  if (reduceMotion) {
    render(0);
    window.addEventListener('scroll', () => render(0), { passive: true });
  } else {
    requestAnimationFrame(render);
  }
}

function initGrain() {
  const el = $('#grain');
  if (!el) return;
  const S = 192, N = 5, urls = [];
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let k = 0; k < N; k++) {
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.pow(Math.random(), 2.4) * 255;
      img.data[i] = v * 0.8;
      img.data[i + 1] = v * 0.9;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    urls.push(`url(${c.toDataURL()})`);
  }
  let i = 0;
  const set = () => {
    el.style.backgroundImage = urls[i++ % N];
    el.style.backgroundPosition = `${(Math.random() * S) | 0}px ${(Math.random() * S) | 0}px`;
  };
  set();
  if (!reduceMotion) setInterval(set, 100);
}

function initBoot(onDone) {
  const boot = $('#boot'), log = $('#bootLog'), fill = $('#bootFill');
  if (!boot) { onDone(); return; }

  const lines = [
    'ASTER. TERMINAL  v1.0',
    'УЧЕБНЫЙ ПРОЕКТ · КЛИЕНТСКАЯ ЧАСТЬ',
    '',
    '> проверка памяти ............... OK',
    '> каталог астероидов ............ OK',
    '> каталог комет ................. OK',
    '> калибровка телескопа .......... OK',
    '> . .       добро     . . .   .   .   . ',
    '> .    . .    .     .     .    .',
    '> . .            . . .   .   .   . ',
    '> .    .    .     .  пожаловать   .    .',
    '> . .            . .    .   .   ',
    '> .    .  в   .     .     .    .',
    '> . .               .      . ',
    '> .     .    .     .      .',
    '> . .       aster.      . .   .   .   . ',
    '> .        .          .    .',
    '> запуск интерфейса ...'
  ];
  let i = 0, done = false, timer = 0;

  function finish() {
    if (done) return;
    done = true;
    clearInterval(timer);
    fill.style.width = '100%';
    boot.classList.add('is-done');
    document.body.classList.remove('booting');
    setTimeout(() => boot.remove(), 250);
    window.removeEventListener('keydown', finish);
    window.removeEventListener('pointerdown', finish);
    onDone();
  }

  window.addEventListener('keydown', finish);
  window.addEventListener('pointerdown', finish);

  if (reduceMotion) { finish(); return; }

  timer = setInterval(() => {
    log.textContent += (i ? '\n' : '') + lines[i];
    i++;
    fill.style.width = Math.round((i / lines.length) * 100) + '%';
    if (i >= lines.length) { clearInterval(timer); setTimeout(finish, 200); }
  }, 45);
}

function initClock() {
  const el = $('#clock');
  if (!el) return;
  const tick = () => {
    const d = new Date();
    el.textContent = d.toLocaleTimeString('ru-RU', { hour12: false });
    el.dateTime = d.toISOString();
  };
  tick();
  setInterval(tick, 1000);
}

function initTypewriter() {
  const items = $$('[data-type]');
  if (!items.length) return;

  function typeInto(el) {
    const text = el.textContent.trim().replace(/\s+/g, ' ');
    if (reduceMotion) { el.textContent = text; return; }
    el.textContent = '';
    el.classList.add('is-typing');
    const ghost = document.createElement('span');
    ghost.className = 'type-ghost'; ghost.textContent = text;
    const live = document.createElement('span');
    live.className = 'type-live';
    el.append(ghost, live);

    let n = 0;
    const step = Math.max(1, Math.ceil(text.length / 90));
    (function tick() {
      n = Math.min(text.length, n + step);
      live.textContent = text.slice(0, n);
      if (n < text.length) setTimeout(tick, 18);
      else { el.classList.remove('is-typing'); el.textContent = text; }
    })();
  }

  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries, obs) => {
    entries.forEach(e => {
      if (e.isIntersecting) { obs.unobserve(e.target); typeInto(e.target); }
    });
  }, { threshold: 0.4 });
  items.forEach(el => io.observe(el));
}

function initCounters() {
  const nums = $$('[data-count]');
  nums.forEach(el => {
    const target = parseFloat(el.dataset.count);
    const dec = parseInt(el.dataset.decimals || '0', 10);
    const prefix = el.dataset.prefix || '';

    function run() {
      if (reduceMotion) { el.textContent = prefix + fmt(target, dec); return; }
      const t0 = performance.now(), dur = 1300;
      (function step(now) {
        const p = clamp((now - t0) / dur, 0, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        const val = Math.round(target * eased * Math.pow(10, dec)) / Math.pow(10, dec);
        el.textContent = prefix + fmt(p < 1 ? val : target, dec);
        if (p < 1) requestAnimationFrame(step);
      })(t0);
    }
    if (!('IntersectionObserver' in window)) { run(); return; }
    new IntersectionObserver((es, obs) => {
      if (es[0].isIntersecting) { obs.disconnect(); run(); }
    }, { threshold: 0.6 }).observe(el);
  });
}

// NAV
let activeSection = 'home';

function initNav() {
  const sections = $$('.section[id]');
  const links = $$('.nav a');
  const sbSec = $('#sbSec'), sbName = $('#sbName'), sbProg = $('#sbProg');

  function setActive(id) {
    activeSection = id;
    links.forEach(a => a.classList.toggle('is-active', a.getAttribute('href') === '#' + id));
    const idx = sections.findIndex(s => s.id === id);
    if (idx >= 0) {
      sbSec.textContent = `${idx + 1}/${sections.length}`;
      sbName.textContent = sections[idx].dataset.title || id.toUpperCase();
    }
  }

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => { if (e.isIntersecting) setActive(e.target.id); });
    }, { rootMargin: '-45% 0px -50% 0px' });
    sections.forEach(s => io.observe(s));
  }
  setActive('home');

  let queued = false;
  function updateProgress() {
    queued = false;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const p = max > 0 ? clamp(window.scrollY / max, 0, 1) : 0;
    const total = 20, filled = Math.round(p * total);
    sbProg.textContent = `[${'#'.repeat(filled)}${'.'.repeat(total - filled)}] ${Math.round(p * 100)}%`;
  }
  window.addEventListener('scroll', () => {
    if (!queued) { queued = true; requestAnimationFrame(updateProgress); }
  }, { passive: true });
  updateProgress();

  window.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.body.classList.contains('booting')) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    const link = links.find(a => a.dataset.key === e.key);
    if (link) {
      e.preventDefault();
      const target = $(link.getAttribute('href'));
      if (target) target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  });
}

// CANVAS GRAPHICS
function createRock(canvas, opts) {
  const o = Object.assign({
    seed: 7,
    shape: 'potato',
    ax: 1.0,
    ay: 0.85,
    az: 0.9,
    deform: 0.24,
    cell: 6,
    mode: 'dot',
    tilt: 0.35,
    speed: 0.3,
    scale: 0.44
  }, opts);

  let noise = makeNoise(o.seed);
  let ctx, w = 0, h = 0;

  function resize() { ({ ctx, w, h } = fitCanvas(canvas)); }
  function setParams(p) {
    Object.assign(o, p);
    if (p.seed !== undefined) noise = makeNoise(o.seed);
  }

  const L0 = (() => {
    const v = [-0.55, -0.45, 0.7];
    const m = Math.hypot(...v);
    return v.map(c => c / m);
  })();

  function radiusAt(ux, uy, uz) {
    const ox = o.seed * 3.17;
    const n1 = noise(ux * 1.45 + ox, uy * 1.45, uz * 1.45);
    const n2 = noise(ux * 3.2 + ox, uy * 3.2, uz * 3.2);

    let r = 1.0 / Math.hypot(ux / o.ax, uy / o.ay, uz / o.az);

    if (o.shape === 'sphere') {
      const crater = Math.max(0, n2 - 0.18);
      r *= 1.0 + n1 * 0.05 - crater * 0.14;
    } else if (o.shape === 'vesta') {
      const southBasin = Math.max(0, uy - 0.35);
      r *= 1.0 + n1 * 0.14 + n2 * 0.06 - southBasin * southBasin * 0.55;
    } else if (o.shape === 'potato') {
      const bend = Math.sin(ux * 2.4) * 0.18 * uy;
      const pinch = Math.exp(-ux * ux * 5.5) * 0.14;
      r *= 1.0 + n1 * o.deform + n2 * 0.08 + bend - pinch;
    } else if (o.shape === 'top') {
      const eqRidge = Math.exp(-uy * uy * 14.0) * 0.16;
      const diamond = 1.0 - 0.18 * Math.abs(uy);
      r *= diamond + eqRidge + n1 * 0.11 + n2 * 0.06;
    } else if (o.shape === 'bilobed') {
      const neck = Math.exp(-Math.pow((ux - 0.08) * 3.6, 2)) * 0.34;
      const lobeAsym = ux > 0 ? 0.92 : 1.06;
      r *= lobeAsym - neck + n1 * o.deform + n2 * 0.08;
    }
    return r;
  }

  function draw(t) {
    if (!w) resize();
    const ang = t * o.speed;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const ct = Math.cos(o.tilt), st = Math.sin(o.tilt);

    const toObj = (x, y, z) => {
      const y1 = y * ct + z * st;
      const z1 = -y * st + z * ct;
      return [x * ca - z1 * sa, y1, x * sa + z1 * ca];
    };
    const Lo = toObj(...L0);

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgb(218, 234, 255)';

    const baseR = Math.min(w, h) * o.scale;
    const cell = o.cell;
    const eps = 0.045;
    const ox = o.seed * 3.17;

    ctx.beginPath();
    for (let iy = 0, cy = 0; cy < h; iy++, cy += cell) {
      for (let ix = 0, cx = 0; cx < w; ix++, cx += cell) {
        const sx = (cx + cell / 2 - w / 2) / baseR;
        const sy = (cy + cell / 2 - h / 2) / baseR;
        const r2d = Math.hypot(sx, sy);
        if (r2d > 1.35) continue;

        let hitZ = null;
        const zMax = Math.sqrt(Math.max(0, 1.35 * 1.35 - r2d * r2d));
        const steps = 16;
        let prevF = -1;
        let prevZ = zMax;

        for (let s = 0; s <= steps; s++) {
          const sz = zMax * (1 - (2 * s) / steps);
          const [lx, ly, lz] = toObj(sx, sy, sz);
          const d = Math.hypot(lx, ly, lz) || 1e-5;
          const surfR = radiusAt(lx / d, ly / d, lz / d);
          const f = surfR - d;
          if (f >= 0) {
            hitZ = prevF < 0 ? prevZ + (sz - prevZ) * (-prevF / (f - prevF)) : sz;
            break;
          }
          prevF = f;
          prevZ = sz;
        }

        if (hitZ === null) continue;

        const [x, y, z] = toObj(sx, sy, hitZ);
        const d = Math.hypot(x, y, z) || 1;
        const ux = x / d, uy = y / d, uz = z / d;

        const sdf = (px, py, pz) => {
          const pd = Math.hypot(px, py, pz) || 1e-5;
          const micro = noise(px * 4.5 + ox, py * 4.5, pz * 4.5) * 0.035;
          return pd - (radiusAt(px / pd, py / pd, pz / pd) + micro);
        };

        const f0 = sdf(x, y, z);
        let nx = (sdf(x + eps, y, z) - f0) / eps;
        let ny = (sdf(x, y + eps, z) - f0) / eps;
        let nz = (sdf(x, y, z + eps) - f0) / eps;
        const nm = Math.hypot(nx, ny, nz) || 1;
        nx /= nm; ny /= nm; nz /= nm;

        const detail = noise(ux * 3.5 + ox, uy * 3.5, uz * 3.5);
        let b = nx * Lo[0] + ny * Lo[1] + nz * Lo[2];
        b = Math.max(0, b) * (0.85 + 0.25 * detail) + 0.04;
        b = clamp(b * 1.22, 0, 1);

        if (o.mode === 'pixel') {
          const thr = BAYER4.thr[(iy % 4) * 4 + (ix % 4)];
          if (b > thr) ctx.rect(cx, cy, cell - 1, cell - 1);
        } else {
          const r = cell * 0.56 * Math.sqrt(b);
          if (r > 0.55) {
            ctx.moveTo(cx + cell / 2 + r, cy + cell / 2);
            ctx.arc(cx + cell / 2, cy + cell / 2, r, 0, TAU);
          }
        }
      }
    }
    ctx.fill();
    return ((ang * 180 / Math.PI) % 360 + 360) % 360;
  }

  return { draw, resize, setParams };
}

// rotating asteroid
function initHero() {
  const cv = $('#heroCanvas');
  if (!cv) return;
  const rock = createRock(cv, {
    seed: 11,
    shape: 'potato',
    ax: 1.15,
    ay: 0.76,
    az: 0.84,
    deform: 0.24,
    cell: 6,
    speed: 0.32,
    mode: 'dot'
  });
  const out = $('#heroAngle');
  let lastTxt = '';
  const loop = loopWhenVisible(cv, t => {
    const a = rock.draw(reduceMotion ? 1.8 : t);
    const txt = a.toFixed(1).padStart(5, '0') + '°';
    if (out && txt !== lastTxt) { out.textContent = txt; lastTxt = txt; }
  }, 30);
  resizeHandlers.push(() => { rock.resize(); loop.redraw(); });
}

// asteroids info
const ASTEROIDS = [
  {
    tab: 'ЦЕРЕРА', name: '1 Церера',
    seed: 3, shape: 'sphere', ax: 0.98, ay: 0.94, az: 0.98, deform: 0.06, tilt: 0.25,
    spec: [['ТИП', 'карликовая планета, главный пояс'], ['РАЗМЕР', '≈ 940 км'], ['ОТКРЫТА', '1801 · Дж. Пьяцци'],
           ['ОРБИТА', '2,77 а. е. · период 4,6 года'], ['МИССИЯ', 'Dawn (на орбите с 2015 года)']],
    text: 'Крупнейшее тело главного пояса: на неё приходится около 40 % всей его массы. Под поверхностью много водяного льда, а в кратере Оккатор обнаружены яркие пятна солей.'
  },
  {
    tab: 'ВЕСТА', name: '4 Веста',
    seed: 5, shape: 'vesta', ax: 1.04, ay: 0.84, az: 0.98, deform: 0.16, tilt: 0.38,
    spec: [['ТИП', 'крупный астероид, главный пояс'], ['РАЗМЕР', '≈ 525 км'], ['ОТКРЫТА', '1807 · Г. Ольберс'],
           ['ОРБИТА', '2,36 а. е. · период 3,6 года'], ['МИССИЯ', 'Dawn (орбита 2011–2012)']],
    text: 'Одно из самых массивных тел пояса и одно из немногих, иногда видимых невооружённым глазом. На южном полюсе — огромная ударная впадина. Обломки Весты регулярно падают на Землю метеоритами.'
  },
  {
    tab: 'ЭРОС', name: '433 Эрос',
    seed: 9, shape: 'potato', ax: 1.24, ay: 0.52, az: 0.58, deform: 0.22, tilt: 0.28,
    spec: [['ТИП', 'околоземный астероид (S)'], ['РАЗМЕР', '≈ 34 × 11 × 11 км'], ['ОТКРЫТ', '1898 · Г. Витт и О. Шарлуа'],
           ['ОРБИТА', '1,46 а. е. · период 1,8 года'], ['МИССИЯ', 'NEAR Shoemaker (орбита 2000, посадка 2001)']],
    text: 'Первый открытый околоземный астероид. Имеет характерную вытянутую изогнутую форму. Зонд NEAR Shoemaker стал первым аппаратом, вышедшим на орбиту вокруг астероида и совершившим на него посадку.'
  },
  {
    tab: 'БЕННУ', name: '101955 Бенну',
    seed: 13, shape: 'top', ax: 0.96, ay: 0.92, az: 0.96, deform: 0.12, tilt: 0.42,
    spec: [['ТИП', 'околоземный астероид (углеродный)'], ['РАЗМЕР', '≈ 490 м'], ['ОТКРЫТ', '1999 · проект LINEAR'],
           ['ОРБИТА', '1,13 а. е. · период 1,2 года'], ['МИССИЯ', 'OSIRIS-REx (образец взят в 2020, доставлен в 2023)']],
    text: 'Рыхлая куча обломков в форме волчка с выраженным экваториальным гребнем. Образцы, доставленные на Землю, помогают изучать вещество ранней Солнечной системы.'
  },
  {
    tab: 'АПОФИС', name: '99942 Апофис',
    seed: 17, shape: 'bilobed', ax: 1.18, ay: 0.66, az: 0.72, deform: 0.2, tilt: 0.32,
    spec: [['ТИП', 'околоземный астероид (S)'], ['РАЗМЕР', '≈ 340 м'], ['ОТКРЫТ', '2004 · Р. Такер, Д. Толен, Ф. Бернарди'],
           ['ОРБИТА', '0,92 а. е. · период 0,9 года'], ['СОБЫТИЕ', '13 апреля 2029 — сближение с Землёй']],
    text: 'Вытянутое двудольное тело. В апреле 2029 года пройдёт примерно в 32 000 км от поверхности Земли — ближе орбит геостационарных спутников. Расчёты NASA исключают его столкновение с Землёй минимум на сто лет вперёд.'
  }
];

function initDossier() {
  const tabsBox = $('#dossierTabs'), cv = $('#dossierCanvas');
  if (!tabsBox || !cv) return;
  const nameEl = $('#dName'), specEl = $('#dSpec'), textEl = $('#dText'), idx = $('#dossierIdx');
  const rock = createRock(cv, { cell: 5, speed: 0.28, mode: 'dot' });
  let current = 0;
  const loop = loopWhenVisible(cv, t => rock.draw(t), 30);
  resizeHandlers.push(() => { rock.resize(); loop.redraw(); });

  const buttons = ASTEROIDS.map((a, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'tab'); b.textContent = a.tab;
    b.addEventListener('click', () => select(i));
    tabsBox.append(b);
    return b;
  });

  function select(i) {
    current = (i + ASTEROIDS.length) % ASTEROIDS.length;
    const a = ASTEROIDS[current];
    buttons.forEach((b, k) => { b.setAttribute('aria-selected', String(k === current)); b.tabIndex = k === current ? 0 : -1; });
    nameEl.textContent = a.name;
    fillSpec(specEl, a.spec);
    textEl.textContent = a.text;
    idx.textContent = `${String(current + 1).padStart(2, '0')}/${String(ASTEROIDS.length).padStart(2, '0')}`;
    rock.setParams({
      seed: a.seed,
      shape: a.shape,
      ax: a.ax,
      ay: a.ay,
      az: a.az,
      deform: a.deform,
      tilt: a.tilt
    });
    loop.redraw();
  }

  tabsBox.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      select(current + (e.key === 'ArrowRight' ? 1 : -1));
      buttons[current].focus();
    }
  });
  select(0);
}

// comet parts scheme
const COMET_PARTS = [
  { id: 'nucleus', name: 'ЯДРО',
    text: 'Твёрдое тело из льда, пыли и каменистых частиц — «грязный снежок». Обычно от сотен метров до десятков километров. Очень тёмное: отражает лишь несколько процентов света.' },
  { id: 'coma', name: 'КОМА',
    text: 'Газо-пылевая оболочка вокруг ядра. Появляется, когда Солнце нагревает комету, и лёд превращается в газ (сублимация). Может достигать десятков и сотен тысяч километров.' },
  { id: 'dust', name: 'ПЫЛЕВОЙ ХВОСТ',
    text: 'Пылинки выталкивает давление солнечного света. Хвост широкий, слегка изогнутый и светится отражённым солнечным светом. Его длина может достигать миллионов километров.' },
  { id: 'ion', name: 'ИОННЫЙ ХВОСТ',
    text: 'Газ в коме ионизируется ультрафиолетом, и его подхватывает солнечный ветер. Хвост прямой и узкий, он светится сам и всегда направлен точно от Солнца.' }
];

function initComet() {
  const cv = $('#cometCanvas'), partsBox = $('#cometParts');
  if (!cv || !partsBox) return;
  const nameEl = $('#cpName'), textEl = $('#cpText');
  let ctx, w = 0, h = 0, sel = 'nucleus';

  const rnd = mulberry32(5);
  const mk = (n, f) => Array.from({ length: n }, () => f());
  const dust = mk(520, () => ({ u: rnd(), v: rnd() * 2 - 1, s: rnd() }));
  const ion  = mk(340, () => ({ u: rnd(), v: rnd() * 2 - 1, s: rnd() }));
  const coma = mk(300, () => ({ a: rnd() * TAU, r: Math.sqrt(rnd()), s: rnd() }));

  const g = {};
  function geometry() {
    g.nx = w * 0.2; g.ny = h * 0.56;
    g.L = Math.max(160, w * 0.74);
    g.comaR = Math.min(w, h) * 0.17;
  }
  const dustY = u => g.ny + g.L * 0.2 * u * u;
  const ionY  = u => g.ny - g.L * 0.09 * u;

  function resize() { ({ ctx, w, h } = fitCanvas(cv)); geometry(); }

  function bracket(x, y, r) {
    ctx.beginPath();
    const s = r, k = r * 0.45;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
      ctx.moveTo(x + sx * s, y + sy * (s - k)); ctx.lineTo(x + sx * s, y + sy * s); ctx.lineTo(x + sx * (s - k), y + sy * s);
    });
    ctx.stroke();
  }

  function label(text, x, y, active, align = 'left') {
    ctx.font = '700 11px "Courier New", Courier, monospace';
    ctx.textAlign = align;
    ctx.fillStyle = active ? 'rgb(238, 246, 255)' : 'rgba(198, 216, 238, .48)';
    ctx.fillText((active ? '> ' : '') + text, x, y);
  }

  function draw(t) {
    if (!w) resize();
    ctx.clearRect(0, 0, w, h);
    const { nx, ny, L, comaR } = g;
    const sq = (x, y, s) => ctx.fillRect(Math.round(x), Math.round(y), s, s);

    // кома
    coma.forEach(p => {
      const r = p.r * comaR * (0.9 + 0.1 * Math.sin(t * 2 + p.s * 20));
      ctx.fillStyle = `rgba(198, 216, 238, ${0.12 + 0.55 * (1 - p.r)})`;
      sq(nx + Math.cos(p.a) * r, ny + Math.sin(p.a) * r, 2);
    });

    // пылевой хвост
    dust.forEach(p => {
      const u = (p.u + t * 0.035 * (0.6 + p.s)) % 1;
      const x = nx + L * u * 0.96;
      const y = dustY(u) + p.v * (6 + L * 0.095 * u);
      ctx.fillStyle = `rgba(218, 234, 255, ${(1 - u) * 0.8})`;
      sq(x, y, u < 0.35 ? 3 : 2);
    });

    // ионный хвост
    ion.forEach(p => {
      const u = (p.u + t * 0.09 * (0.7 + p.s * 0.6)) % 1;
      const x = nx + L * u;
      const y = ionY(u) + p.v * (2 + L * 0.011 * u);
      ctx.fillStyle = `rgba(125, 180, 255, ${(1 - u) * 0.95})`;
      sq(x, y, 2);
    });

    // ядро
    for (let yy = -11; yy <= 11; yy += 3) {
      for (let xx = -13; xx <= 13; xx += 3) {
        const lobe = xx < 0 ? Math.hypot(xx + 4, yy) / 8.5 : Math.hypot(xx - 4, yy) / 7.5;
        if (lobe > 1.0) continue;
        const b = 1 - lobe * 0.85 - (xx + yy) * 0.012;
        const thr = BAYER4.thr[(((yy + 12) / 3 | 0) % 4) * 4 + (((xx + 14) / 3 | 0) % 4)];
        if (b > thr * 0.85) { ctx.fillStyle = '#eef6ff'; sq(nx + xx, ny + yy, 3); }
      }
    }

    // подсветка выбранной части
    ctx.strokeStyle = 'rgb(125, 180, 255)'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
    if (sel === 'nucleus') { ctx.setLineDash([]); bracket(nx, ny, 21); }
    if (sel === 'coma')    { ctx.beginPath(); ctx.arc(nx, ny, comaR + 6, 0, TAU); ctx.stroke(); }
    if (sel === 'dust')    { ctx.beginPath(); ctx.ellipse(nx + L * 0.5, dustY(0.5), L * 0.42, L * 0.1, 0.17, 0, TAU); ctx.stroke(); }
    if (sel === 'ion')     { ctx.beginPath(); ctx.ellipse(nx + L * 0.5, ionY(0.5), L * 0.46, 15, -0.09, 0, TAU); ctx.stroke(); }
    ctx.setLineDash([]);

    // подписи
    label('ЯДРО', nx - 12, ny + comaR + 22, sel === 'nucleus');
    label('КОМА', nx - comaR, ny - comaR - 12, sel === 'coma');
    label('ПЫЛЕВОЙ ХВОСТ', nx + L * 0.55, dustY(0.55) + L * 0.07 + 26, sel === 'dust');
    label('ИОННЫЙ ХВОСТ', nx + L * 0.5, ionY(0.5) - 32, sel === 'ion');

    ctx.fillStyle = 'rgba(198, 216, 238, .6)';
    ctx.font = '11px "Courier New", Courier, monospace';
    ctx.textAlign = 'left';  ctx.fillText('< СОЛНЦЕ', 12, 22);
    ctx.textAlign = 'right'; ctx.fillText('СОЛНЕЧНЫЙ ВЕТЕР >', w - 12, h - 14);
  }

  const loop = loopWhenVisible(cv, draw, 30);
  resizeHandlers.push(() => { resize(); loop.redraw(); });

  const buttons = COMET_PARTS.map(p => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'tab'); b.textContent = p.name;
    b.addEventListener('click', () => select(p.id));
    partsBox.append(b);
    return b;
  });

  function select(id) {
    sel = id;
    const p = COMET_PARTS.find(x => x.id === id);
    buttons.forEach((b, i) => b.setAttribute('aria-selected', String(COMET_PARTS[i].id === id)));
    nameEl.textContent = p.name;
    textEl.textContent = p.text;
    loop.redraw();
  }

  function hit(x, y) {
    const { nx, ny, L, comaR } = g;
    const d = Math.hypot(x - nx, y - ny);
    if (d < 18) return 'nucleus';
    if (d < comaR) return 'coma';
    const u = (x - nx) / L;
    if (u > 0 && u < 1) {
      const dd = Math.abs(y - dustY(u)), di = Math.abs(y - ionY(u));
      const tolD = 12 + L * 0.095 * u, tolI = 10 + L * 0.011 * u;
      if (dd < tolD || di < tolI) return dd / tolD < di / tolI ? 'dust' : 'ion';
    }
    return null;
  }
  cv.addEventListener('pointermove', e => {
    const r = cv.getBoundingClientRect();
    const id = hit(e.clientX - r.left, e.clientY - r.top);
    if (id && id !== sel) select(id);
  });
  cv.addEventListener('click', e => {
    const r = cv.getBoundingClientRect();
    const id = hit(e.clientX - r.left, e.clientY - r.top);
    if (id) select(id);
  });
  select('nucleus');
}

// 67
function initPhoto() {
  const cv = $('#photoCanvas'), btn = $('#photoToggle'), cap = $('#photoCap');
  if (!cv) return;
  const SRC = 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/cd/Comet_67P_on_19_September_2014_NavCam_mosaic_%28cropped%29.jpg/500px-Comet_67P_on_19_September_2014_NavCam_mosaic_%28cropped%29.jpg';
  let mode = 'dither', lum = null, cols = 0, rows = 0, cell = 4;
  let ctx, w, h, started = false;

  function render() {
    if (!lum) return;
    ({ ctx, w, h } = fitCanvas(cv));
    cell = w < 420 ? 3 : 4;
    ctx.fillStyle = '#04070e'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgb(218, 234, 255)';
    const ox = (w - cols * cell) / 2, oy = (h - rows * cell) / 2;
    ctx.beginPath();
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const v = lum[y * cols + x];
        if (mode === 'dither') {
          if (v > BAYER8.thr[(y % 8) * 8 + (x % 8)]) ctx.rect(ox + x * cell, oy + y * cell, cell, cell);
        } else {
          const r = cell * 0.62 * Math.sqrt(v);
          if (r > 0.5) { ctx.moveTo(ox + x * cell + cell / 2 + r, oy + y * cell + cell / 2); ctx.arc(ox + x * cell + cell / 2, oy + y * cell + cell / 2, r, 0, TAU); }
        }
      }
    }
    ctx.fill();
  }

  function prepare(img) {
    const rect = cv.getBoundingClientRect();
    cell = rect.width < 420 ? 3 : 4;
    cols = Math.floor(rect.width / cell);
    rows = Math.floor(rect.height / cell);
    const off = document.createElement('canvas');
    off.width = cols; off.height = rows;
    const o = off.getContext('2d');
    o.fillStyle = '#000';
    o.fillRect(0, 0, cols, rows);
    // Вписываем ядро кометы внутрь рамки с запасом (~78% от области), чтобы оно не упиралось в края
    const k = Math.min(cols / img.naturalWidth, rows / img.naturalHeight) * 0.78;
    const dw = img.naturalWidth * k, dh = img.naturalHeight * k;
    o.drawImage(img, (cols - dw) / 2, (rows - dh) / 2, dw, dh);
    const data = o.getImageData(0, 0, cols, rows).data;
    lum = new Float32Array(cols * rows);
    for (let i = 0; i < lum.length; i++) {
      const l = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
      lum[i] = clamp(Math.pow(clamp((l - 0.04) * 1.35, 0, 1), 0.9), 0, 1);
    }
  }

  function fallback() {
    const rock = createRock(cv, {
      seed: 21,
      shape: 'bilobed',
      ax: 1.12,
      ay: 0.58,
      az: 0.64,
      deform: 0.2,
      cell: 5,
      speed: 0.2,
      mode: 'pixel',
      tilt: 0.3,
      scale: 0.33
    });
    const loop = loopWhenVisible(cv, t => rock.draw(t), 24);
    resizeHandlers.push(() => { rock.resize(); loop.redraw(); });
    if (cap) cap.textContent = 'Фотографию загрузить не удалось (нужен доступ в интернет) — показана двудольная модель ядра кометы. Оригинал: ESA/Rosetta/NAVCAM, CC BY-SA IGO 3.0.';
    if (btn) btn.hidden = true;
  }

  function load() {
    if (started) return;
    started = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try { prepare(img); render(); resizeHandlers.push(() => { prepare(img); render(); }); }
      catch (err) { fallback(); }
    };
    img.onerror = fallback;
    img.src = SRC;
  }

  if (btn) {
    btn.addEventListener('click', () => {
      mode = mode === 'dither' ? 'dots' : 'dither';
      btn.textContent = mode === 'dither' ? 'РЕЖИМ: DITHER' : 'РЕЖИМ: ТОЧКИ';
      btn.setAttribute('aria-pressed', String(mode === 'dots'));
      render();
    });
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver((es, obs) => {
      if (es[0].isIntersecting) { obs.disconnect(); load(); }
    }, { rootMargin: '400px' }).observe(cv);
  } else load();
}

// interactive orbit model
const BODIES = [
  { id: 'mercury', n: 'МЕРКУРИЙ', k: 'planet',   a: 0.387,  e: 0.2056, w: 0.84, tp: 2026.18, s: 3,
    note: 'Ближайшая к Солнцу планета. Один оборот занимает всего 88 суток.' },
  { id: 'venus',   n: 'ВЕНЕРА',   k: 'planet',   a: 0.723,  e: 0.0068, w: 2.30, tp: 2026.40, s: 4,
    note: 'Её орбита почти идеально круговая.' },
  { id: 'earth',   n: 'ЗЕМЛЯ',    k: 'planet',   a: 1.000,  e: 0.0167, w: 1.80, tp: 2026.01, s: 4,
    note: 'Объекты с перигелием менее 1,3 а. е. относят к околоземным.' },
  { id: 'mars',    n: 'МАРС',     k: 'planet',   a: 1.524,  e: 0.0934, w: 5.00, tp: 2026.60, s: 4,
    note: 'За орбитой Марса начинается главный пояс астероидов.' },
  { id: 'jupiter', n: 'ЮПИТЕР',   k: 'planet',   a: 5.203,  e: 0.0489, w: 0.26, tp: 2023.20, s: 7,
    note: 'Притяжение Юпитера не позволило веществу пояса собраться в планету и меняет орбиты комет.' },
  { id: 'ceres',   n: 'ЦЕРЕРА',   k: 'asteroid', a: 2.767,  e: 0.0758, w: 1.20, tp: 2026.00, s: 4,
    note: 'Крупнейшее тело главного пояса, карликовая планета.' },
  { id: 'eros',    n: 'ЭРОС',     k: 'asteroid', a: 1.458,  e: 0.2229, w: 3.90, tp: 2025.90, s: 4,
    note: 'Околоземный астероид; афелий выходит за орбиту Марса.' },
  { id: 'halley',  n: 'ГАЛЛЕЯ',   k: 'comet',    a: 17.834, e: 0.9671, w: 1.95, tp: 1986.11, s: 4, retro: true,
    note: 'Самая известная короткопериодическая комета. Движется против направления обращения планет (ретроградно). Перигелий — в 2061 году.' },
  { id: '67p',     n: '67P/Ч—Г',  k: 'comet',    a: 3.463,  e: 0.6405, w: 2.60, tp: 2021.84, s: 4,
    note: 'Комета Чурюмова — Герасименко: перигелий между орбитами Земли и Марса, афелий около орбиты Юпитера. Цель миссии Rosetta.' }
];
const KIND_RU = { planet: 'ПЛАНЕТА', asteroid: 'АСТЕРОИД', comet: 'КОМЕТА' };

function initOrbits() {
  const cv = $('#orbitCanvas');
  if (!cv) return;
  const listEl = $('#objList'), nameEl = $('#oName'), specEl = $('#oSpec');
  const playBtn = $('#simPlay'), speedBox = $('#simSpeed'), dateEl = $('#simDate');
  const AU_MAX = 35;
  const state = { t: 2026.91, speed: 0.25, playing: !reduceMotion, sel: 'halley' };
  let ctx, w = 0, h = 0, cx = 0, cy = 0, R = 0;

  const rnd = mulberry32(42);
  const belt = Array.from({ length: 460 }, () => ({
    a: 2.15 + 1.1 * Math.pow(rnd(), 0.9), e: rnd() * 0.22, w: rnd() * TAU, tp: rnd() * 6, s: rnd()
  }));

  function solve(b, t) {
    const P = Math.pow(b.a, 1.5);
    let M = TAU * ((t - b.tp) / P);
    M = ((M + Math.PI) % TAU + TAU) % TAU - Math.PI;
    let E = M + (b.e * Math.sin(M)) / (1 - Math.sin(M + b.e) + Math.sin(M));
    if (!Number.isFinite(E)) E = M;
    for (let i = 0; i < 12; i++) {
      const f = E - b.e * Math.sin(E) - M;
      const fp = 1 - b.e * Math.cos(E);
      const dE = f / Math.max(fp, 1e-4);
      E -= clamp(dE, -0.8, 0.8);
      if (Math.abs(f) < 1e-7) break;
    }
    return E;
  }

  function posAU(b, E) {
    const x = b.a * (Math.cos(E) - b.e);
    let y = b.a * Math.sqrt(1 - b.e * b.e) * Math.sin(E);
    if (b.retro) y = -y;
    const c = Math.cos(b.w), s = Math.sin(b.w);
    return { X: x * c - y * s, Y: x * s + y * c, r: b.a * (1 - b.e * Math.cos(E)) };
  }

  function toScreen(p) {
    const k = p.r > 0 ? (R * Math.sqrt(p.r / AU_MAX)) / p.r : 0;
    return { x: cx + p.X * k, y: cy - p.Y * k };
  }

  function buildPaths() {
    BODIES.forEach(b => {
      const pts = [];
      for (let i = 0; i <= 240; i++) {
        const sp = toScreen(posAU(b, (i / 240) * TAU));
        pts.push(sp.x, sp.y);
      }
      b.path = pts;
    });
  }

  function resize() {
    ({ ctx, w, h } = fitCanvas(cv));
    cx = w / 2; cy = h / 2; R = Math.min(w, h) / 2 - 26;
    buildPaths();
  }

  function periodText(b) {
    const P = Math.pow(b.a, 1.5);
    return P < 1 ? `${Math.round(P * 365.25)} сут` : `${fmt(P, P < 10 ? 2 : 1)} г.`;
  }

  let liveEl = null, lastLive = '';
  function select(id) {
    state.sel = id;
    const b = BODIES.find(x => x.id === id);
    $$('button', listEl).forEach(btn => btn.setAttribute('aria-selected', String(btn.dataset.id === id)));
    nameEl.textContent = b.n;
    const refs = fillSpec(specEl, [
      ['ТИП', KIND_RU[b.k]],
      ['ПОЛУОСЬ', `${fmt(b.a, 3)} а. е.`],
      ['ЭКСЦЕНТР.', fmt(b.e, 3)],
      ['ПЕРИОД', periodText(b)],
      ['ПЕРИГЕЛИЙ', `${fmt(b.a * (1 - b.e), 2)} а. е.`],
      ['АФЕЛИЙ', `${fmt(b.a * (1 + b.e), 2)} а. е.`],
      ['СЕЙЧАС', '—']
    ]);
    liveEl = refs[refs.length - 1];
    lastLive = '';
    let note = $('#oNote');
    if (!note) { note = document.createElement('p'); note.id = 'oNote'; note.className = 'dossier__text'; specEl.after(note); }
    note.textContent = b.note;
    redraw();
  }

  BODIES.forEach(b => {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.setAttribute('role', 'option'); btn.dataset.id = b.id; btn.textContent = b.n;
    btn.addEventListener('click', () => select(b.id));
    listEl.append(btn);
  });

  [0.05, 0.25, 1, 5].forEach(v => {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.textContent = fmt(v, v < 1 ? 2 : 0);
    btn.setAttribute('aria-pressed', String(v === state.speed));
    btn.addEventListener('click', () => {
      state.speed = v;
      $$('button', speedBox).forEach(x => x.setAttribute('aria-pressed', String(x === btn)));
    });
    speedBox.append(btn);
  });

  function setPlaying(p) {
    state.playing = p;
    playBtn.textContent = p ? '|| ПАУЗА' : '> ПУСК';
    playBtn.setAttribute('aria-pressed', String(!p));
  }
  playBtn.addEventListener('click', () => setPlaying(!state.playing));
  setPlaying(state.playing);

  window.addEventListener('keydown', e => {
    if (e.code !== 'Space' || activeSection !== 'orbits') return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'button' || tag === 'input' || tag === 'a') return;
    e.preventDefault();
    setPlaying(!state.playing);
  });

  const ink = a => `rgba(198, 216, 238, ${a})`;
  const blueInk = a => `rgba(125, 180, 255, ${a})`;

  function draw(t, dt) {
    if (!w) resize();
    if (state.playing && dt > 0) state.t += dt * state.speed;

    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1;

    // кольца масштаба
    ctx.font = '10px "Courier New", Courier, monospace';
    ctx.textAlign = 'left';
    ctx.setLineDash([2, 5]);
    [1, 5, 10, 20, 35].forEach(au => {
      const rr = R * Math.sqrt(au / AU_MAX);
      ctx.strokeStyle = blueInk(0.16);
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, TAU); ctx.stroke();
      ctx.fillStyle = ink(0.42);
      ctx.fillText(`${au} а. е.`, cx + rr * 0.7071 + 4, cy - rr * 0.7071 - 3);
    });
    ctx.setLineDash([]);
    ctx.strokeStyle = blueInk(0.1);
    ctx.beginPath(); ctx.moveTo(cx, 4); ctx.lineTo(cx, h - 4); ctx.moveTo(4, cy); ctx.lineTo(w - 4, cy); ctx.stroke();

    // орбиты
    BODIES.forEach(b => {
      const on = b.id === state.sel;
      ctx.setLineDash(on ? [] : [3, 4]);
      ctx.strokeStyle = on ? blueInk(0.95) : ink(0.28);
      ctx.lineWidth = on ? 1.5 : 1;
      ctx.beginPath();
      for (let i = 0; i < b.path.length; i += 2) {
        if (i === 0) ctx.moveTo(b.path[0], b.path[1]); else ctx.lineTo(b.path[i], b.path[i + 1]);
      }
      ctx.stroke();
    });
    ctx.setLineDash([]); ctx.lineWidth = 1;

    // главный пояс
    ctx.fillStyle = ink(0.5);
    belt.forEach(p => {
      const E = solve(p, state.t);
      const s = toScreen(posAU(p, E));
      ctx.fillRect(Math.round(s.x), Math.round(s.y), p.s > 0.8 ? 2 : 1, p.s > 0.8 ? 2 : 1);
    });

    // Солнце
    ctx.save();
    ctx.shadowColor = 'rgba(168, 212, 255, .9)'; ctx.shadowBlur = 16;
    ctx.fillStyle = '#eef6ff';
    ctx.fillRect(cx - 4, cy - 4, 8, 8);
    ctx.restore();
    ctx.strokeStyle = blueInk(0.75); ctx.setLineDash([2, 2]);
    ctx.strokeRect(cx - 9, cy - 9, 18, 18); ctx.setLineDash([]);

    // тела
    BODIES.forEach(b => {
      const E = solve(b, state.t);
      const p = posAU(b, E), s = toScreen(p);
      b.sx = s.x; b.sy = s.y; b.cr = p.r;
      const on = b.id === state.sel;
      ctx.fillStyle = '#eef6ff'; ctx.strokeStyle = '#eef6ff';

      if (b.k === 'planet') {
        const z = b.s;
        ctx.fillRect(Math.round(s.x - z / 2), Math.round(s.y - z / 2), z, z);
      } else if (b.k === 'asteroid') {
        ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(Math.PI / 4);
        ctx.strokeRect(-3, -3, 6, 6); ctx.restore();
      } else {
        const dx = s.x - cx, dy = s.y - cy, d = Math.hypot(dx, dy) || 1;
        const len = p.r < 5 ? 14 + 70 * (1 - p.r / 5) : 0;
        if (len > 0) {
          for (let i = 1; i <= 14; i++) {
            const f = i / 14;
            ctx.fillStyle = blueInk(0.95 * (1 - f));
            ctx.fillRect(Math.round(s.x + (dx / d) * len * f), Math.round(s.y + (dy / d) * len * f), 2, 2);
          }
        }
        ctx.fillStyle = '#eef6ff';
        ctx.beginPath(); ctx.arc(s.x, s.y, 3, 0, TAU); ctx.fill();
      }

      if (on) {
        ctx.strokeStyle = '#7db4ff'; ctx.lineWidth = 1.5;
        ctx.strokeRect(Math.round(s.x) - 9, Math.round(s.y) - 9, 18, 18);
        ctx.lineWidth = 1;
      }

      if (on || (b.id !== 'mercury' && b.id !== 'venus' && w > 520)) {
        ctx.font = `${on ? '700 ' : ''}10px "Courier New", Courier, monospace`;
        ctx.fillStyle = on ? '#eef6ff' : ink(0.62);
        ctx.textAlign = s.x > w - 90 ? 'right' : 'left';
        ctx.fillText(b.n, s.x + (s.x > w - 90 ? -12 : 12), s.y - 8);
      }
    });

    ctx.font = '10px "Courier New", Courier, monospace'; ctx.fillStyle = ink(0.55);
    ctx.textAlign = 'left';  ctx.fillText('ШКАЛА: √r', 10, h - 10);
    ctx.textAlign = 'right'; ctx.fillText('СОЛНЦЕ — ЦЕНТР', w - 10, h - 10);

    dateEl.textContent = `ГОД ${state.t.toFixed(1)}`;
    const cur = BODIES.find(b => b.id === state.sel);
    if (liveEl && cur && cur.cr !== undefined) {
      const txt = `${fmt(cur.cr, cur.cr < 10 ? 2 : 1)} а. е.`;
      if (txt !== lastLive) { liveEl.textContent = txt; lastLive = txt; }
    }
  }

  const loop = loopWhenVisible(cv, draw, 40);
  function redraw() { if (loop) loop.redraw(); }
  resizeHandlers.push(() => { resize(); redraw(); });

  function nearest(e) {
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 20;
    BODIES.forEach(b => {
      if (b.sx === undefined) return;
      const d = Math.hypot(b.sx - x, b.sy - y);
      if (d < bd) { bd = d; best = b; }
    });
    return best;
  }
  cv.addEventListener('click', e => { const b = nearest(e); if (b) select(b.id); });
  cv.addEventListener('pointermove', e => { cv.style.cursor = nearest(e) ? 'pointer' : 'crosshair'; });

  select(state.sel);
}

//start
function safe(fn) {
  try { fn(); } catch (err) { console.error(`[${fn.name}]`, err); }
}

[initStarfield, initGrain, initClock, initNav, initHero, initDossier, initComet, initPhoto, initOrbits].forEach(safe);

initBoot(() => {
  safe(initTypewriter);
  safe(initCounters);
});