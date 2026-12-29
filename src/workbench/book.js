import { PROJECTS, PROFILE } from '../content.js';
import { installColours } from './colours.js';

const $ = (s, root = document) => root.querySelector(s);

export function initBook() {
  const stage = $('#book');
  const canvas = $('#book canvas');
  if (!stage || !canvas) return null;

  const ctx = canvas.getContext('2d');
  const buttons = [...document.querySelectorAll('#tabs button')];
  const slider = $('#slider');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const data = PROJECTS.map((p) => [
    p.name,
    p.stack.slice(0, 4).join(' · '),
    p.solution,
    p.live,
  ]);
  const params = new URLSearchParams(location.search);
  const thumbnail = params.has('thumbnail');
  const bake = params.has('bake');
  const desk = document.body.classList.contains('desk');
  const useBaked = desk && !bake;
  const imagesRef = {
    list: (thumbnail ? data.slice(0, 1) : data).map((_, i) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = useBaked ? `./assets/workbench/workshop-${i}.webp` : `./assets/workbench/${i}.webp`;
      return img;
    }),
  };
  const sheetsReady = imagesRef.list.map(() => false);
  const clamp = (a, l = 0, h = 1) => Math.max(l, Math.min(a, h));
  const safeLiveUrl = (url) => {
    try {
      const parsed = new URL(String(url), location.href);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
    } catch (e) { /* reject malformed URLs */ }
    return '#';
  };
  const mix = (a, b, t) => a + (b - a) * t;
  const pi = Math.PI;
  let pos = 0;
  let goal = 0;
  let active = -1;
  let ready = false;
  let frame;
  let drag;
  let colours;

  function fit() {
    if (document.querySelector('.dial')) return;
    const el = $('.workbench__card h1');
    if (!el) return;
    el.style.transform = '';
    if (innerWidth > 680 || innerWidth > innerHeight) {
      const r = document.createRange();
      r.selectNodeContents(el);
      el.style.transform = `scaleX(${document.documentElement.clientWidth * 0.95 / r.getBoundingClientRect().width})`;
    }
  }
  fit();
  addEventListener('resize', fit);

  function info(i) {
    if (active === i) return;
    active = i;
    buttons.forEach((b, j) => b.setAttribute('aria-pressed', j === i));
    const [name, stack, description, url] = data[i];
    $('#details h2').textContent = name;
    $('#details #stack').textContent = stack;
    $('#summary').textContent = description;
    $('#visit').href = safeLiveUrl(url);
    $('#visit').setAttribute('aria-label', `Open ${name}`);
    const study = $('#study');
    if (study) study.href = `#project-${PROJECTS[i].id}`;
    slider.setAttribute('aria-valuetext', name);
    document.dispatchEvent(new CustomEvent('workbench:project', { detail: { index: i } }));
  }

  const leaf = document.createElement('canvas');
  leaf.width = 1672;
  leaf.height = 941;
  const leafCtx = leaf.getContext('2d');
  const N = 52;
  const M = 12;
  const grid = Array.from({ length: M + 1 }, () => Array.from({ length: N + 1 }, () => [0, 0, 0]));

  function turn(t, i, ctx2 = leafCtx) {
    const palette = colours.getPalette();
    const rgb = colours.rgb;
    ctx2.setTransform(1, 0, 0, 1, 0, 0);
    ctx2.clearRect(0, 0, 1672, 941);
    ctx2.setTransform(1672 / 530, 0, 0, 941 / 298, 0, 0);
    const lift = Math.sin(pi * t);
    const side = t < 0.5 ? i : i + 1;
    for (let j = 0; j <= M; j++) {
      const v = j / M;
      const row = grid[j];
      let x = 214 + 98 * v;
      let y = 248 - 60 * v;
      let z = 0;
      const twist = (0.5 - v) * 0.29 * lift;
      for (let k = 0; k <= N; k++) {
        const u = k / N;
        const a = 0.45 + t * 2.04 + lift * (0.72 * (0.49 - u) + twist + 0.19 * Math.sin(2 * pi * u + pi * t)) + 0.13 * v;
        if (k) {
          x += 184 / N * Math.cos(a);
          z += 184 / N * Math.sin(a);
        }
        const persp = 1 / (1 + v * 0.09 - z * 0.00045);
        const pt = row[k];
        pt[0] = 214 + (x - 214) * persp;
        pt[1] = 248 + (y - 248 - z * 0.77 - (x - 214 - 98 * v) * 0.155 - 9 * lift * u * v) * persp;
        pt[2] = a;
      }
    }
    const at = (u, v) => {
      const a = u * N;
      const b = v * M;
      const k = Math.min(N - 1, a | 0);
      const j = Math.min(M - 1, b | 0);
      return [0, 1].map((c) => mix(mix(grid[j][k][c], grid[j][k + 1][c], a - k), mix(grid[j + 1][k][c], grid[j + 1][k + 1][c], a - k), b - j));
    };
    function outline() {
      ctx2.beginPath();
      for (let k = 0; k <= N; k++) ctx2.lineTo(...grid[0][k].slice(0, 2));
      for (let j = 1; j <= M; j++) ctx2.lineTo(...grid[j][N].slice(0, 2));
      for (let k = N - 1; k >= 0; k--) ctx2.lineTo(...grid[M][k].slice(0, 2));
      ctx2.closePath();
    }
    const deep = !palette.pale && (palette.tint || palette.id === 'noir');
    const tone = rgb(palette.tint || palette.paper);

    ctx2.save();
    outline();
    ctx2.shadowColor = 'rgba(0,0,0,.46)';
    ctx2.shadowBlur = 10 + 30 * lift;
    ctx2.shadowOffsetX = 22 * lift * Math.cos(pi * t);
    ctx2.shadowOffsetY = 15 * lift;
    ctx2.fillStyle = deep ? '#302621' : palette.paper;
    ctx2.fill();
    ctx2.shadowColor = 'transparent';
    const shade = (a, u) => {
      const l = 0.78 + 0.16 * Math.sin(2 * a - 0.7) + 0.085 * Math.sin(pi * u) - 0.23 * Math.exp(-u * 13);
      return `rgb(${tone.map((v) => Math.round(deep ? v * l + 17 + 85 * Math.max(0, l - 0.63) : v * l)).join(',')})`;
    };
    for (let k = 0; k < N; k++) {
      const p = grid[0][k];
      const q = grid[M][k];
      const g = ctx2.createLinearGradient(p[0], p[1], q[0], q[1]);
      g.addColorStop(0, shade(p[2], k / N));
      g.addColorStop(1, shade(q[2], k / N));
      ctx2.beginPath();
      for (let j = 0; j <= M; j++) ctx2.lineTo(...grid[j][k].slice(0, 2));
      for (let j = M; j >= 0; j--) ctx2.lineTo(...grid[j][k + 1].slice(0, 2));
      ctx2.closePath();
      ctx2.fillStyle = g;
      ctx2.strokeStyle = g;
      ctx2.lineWidth = 0.55;
      ctx2.fill();
      ctx2.stroke();
    }
    outline();
    ctx2.strokeStyle = deep ? palette.accent : '#bdb9b0';
    ctx2.lineWidth = 0.45;
    ctx2.stroke();
    ctx2.clip();
    ctx2.fillStyle = ctx2.strokeStyle = palette.print || palette.accent;
    function print(text, u, v, size) {
      const p = at(u, v);
      const a = at(u, v + 0.01);
      const b = at(u + 0.01, v);
      if ((a[0] - p[0]) * (p[1] - b[1]) < (a[1] - p[1]) * (p[0] - b[0])) return;
      ctx2.save();
      ctx2.transform((a[0] - p[0]) / 1.2, (a[1] - p[1]) / 1.2, (p[0] - b[0]) / 1.65, (p[1] - b[1]) / 1.65, ...p);
      ctx2.font = `bold ${size}px monospace`;
      ctx2.fillText(text, 0, 0);
      ctx2.restore();
    }
    print(data[side][0], 0.86, 0.12, 9);
    const steps = [['INPUT', 'SQL ANALYSIS', 'VALIDATION', 'OUTPUT'], ['PROFILE', 'SKILL GRAPH', 'ROADMAP', 'LEARNING'], ['GITHUB', 'CONTRIBUTORS', 'ACTIVITY', 'HEALTH']][side];
    function path(pts) {
      ctx2.beginPath();
      for (const p of pts) ctx2.lineTo(...at(...p));
      ctx2.stroke();
    }
    ctx2.lineWidth = 0.55;
    for (let j = 0; j < 4; j++) {
      const u = 0.68 - 0.145 * j;
      print(steps[j], u, 0.29, 4.2);
      path([[u + 0.057, 0.21], [u + 0.057, 0.77], [u - 0.035, 0.77], [u - 0.035, 0.21], [u + 0.057, 0.21]]);
      if (j < 3) path([[u - 0.035, 0.49], [u - 0.088, 0.49]]);
    }
    path([[0.78, 0.1], [0.78, 0.91]]);
    print('SRIIVERSEAI', 0.11, 0.13, 4);
    ctx2.restore();
  }

  function paint(p) {
    pos = clamp(p, 0, 2);
    const i = Math.min(1, Math.floor(pos));
    const t = pos - i;
    slider.value = pos;
    $('#tabs').style.setProperty('--pos', pos);
    info(Math.round(pos));
    if (!ready) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const current = imagesRef.list[Math.round(pos)];
    if (t === 0 || t === 1 || motion.matches) {
      if (sheetsReady[Math.round(pos)]) ctx.drawImage(current, 0, 0);
      return;
    }
    if (!sheetsReady[i] || !sheetsReady[i + 1]) {
      if (sheetsReady[Math.round(pos)]) ctx.drawImage(imagesRef.list[Math.round(pos)], 0, 0);
      return;
    }
    ctx.setTransform(1672 / 530, 0, 0, 941 / 298, 0, 0);
    ctx.drawImage(imagesRef.list[i], 0, 0, 530, 298);
    ctx.save();
    const edge = 530 * (1 - clamp((t - 0.055) / 0.89));
    const joint = 214 + 175 * Math.cos(pi * t);
    ctx.beginPath();
    ctx.moveTo(edge, 0);
    ctx.lineTo(535, 0);
    ctx.lineTo(535, 300);
    ctx.lineTo(edge, 300);
    ctx.lineTo(edge, 250);
    ctx.lineTo(mix(edge, joint, 0.72 * Math.sin(pi * t)), 174);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(imagesRef.list[i + 1], 0, 0, 530, 298);
    ctx.restore();
    turn(t, i);
    ctx.globalAlpha = clamp(Math.min(t, 1 - t) * 9);
    ctx.drawImage(leaf, 0, 0, 530, 298);
    ctx.globalAlpha = 1;
  }

  function go(n) {
    cancelAnimationFrame(frame);
    goal = clamp(n, 0, 2);
    const needed = [Math.floor(Math.min(pos, goal)), Math.ceil(Math.max(pos, goal))];
    if (needed.some((i) => !sheetsReady[i])) {
      Promise.all(needed.map((i) => waitForSheet(i))).then(() => go(goal));
      return;
    }
    const from = pos;
    const d = goal - from;
    const start = performance.now();
    const duration = clamp(Math.abs(d) * 1210, 335, 2200);
    if (motion.matches || Math.abs(d) < 0.003) return paint(goal);
    function animate(now) {
      if (document.hidden) {
        frame = 0;
        return;
      }
      const t = clamp((now - start) / duration);
      const s = (1 - Math.cos(pi * t)) * 0.5;
      paint(from + d * s);
      if (t < 1) frame = requestAnimationFrame(animate);
      else paint(goal);
    }
    frame = requestAnimationFrame(animate);
  }

  colours = installColours({
    imagesRef,
    thumbnail,
    clamp,
    mix,
    paint,
    getPos: () => pos,
  });

  buttons.forEach((b, i) => { b.onclick = () => go(i); });
  slider.oninput = () => { cancelAnimationFrame(frame); paint(+slider.value); };
  slider.onchange = () => go(Math.round(pos));

  const onKey = (e) => {
    if (e.target.closest('#editions') || $('dialog[open]') || e.target.closest('#assistant, input, textarea') || e.altKey || e.metaKey || e.ctrlKey) return;
    if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      go(e.key === 'Home' ? 0 : e.key === 'End' ? 2 : goal + (e.key === 'ArrowRight' ? 1 : -1));
    }
  };
  document.addEventListener('keydown', onKey);

  stage.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    cancelAnimationFrame(frame);
    stage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, from: pos, at: performance.now() };
  };
  let pointerFrame = 0;
  let pendingPos = 0;
  stage.onpointermove = (e) => {
    if (e.pointerId !== drag?.id) return;
    if (Math.abs(e.clientY - drag.y) > Math.abs(e.clientX - drag.x) + 8) return;
    pendingPos = drag.from + (drag.x - e.clientX) / Math.min(560, innerWidth * 0.52);
    if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      if (drag) paint(pendingPos);
    });
  };
  stage.onpointerup = (e) => {
    if (e.pointerId !== drag?.id) return;
    const dx = drag.x - e.clientX;
    const fast = Math.abs(dx) > 32 && performance.now() - drag.at < 360;
    let target = Math.round(pos);
    if (Math.abs(dx) < 5) target = Math.round(drag.from) + (e.clientX < innerWidth * 0.4 ? -1 : 1);
    else if (fast) target = dx > 0 ? Math.ceil(pos) : Math.floor(pos);
    drag = null;
    go(target);
  };
  stage.onpointercancel = () => { drag = null; go(Math.round(pos)); };

  paint(0);

  const fallback = $('#workbenchFallback');
  const sheetWaiters = imagesRef.list.map(() => []);

  function sheetFrom(image) {
    const sheet = document.createElement('canvas');
    sheet.width = 1672;
    sheet.height = 941;
    sheet.getContext('2d').drawImage(image, 0, 0);
    return sheet;
  }

  function maskSheet(sheet) {
    const c = sheet.getContext('2d');
    const px = c.getImageData(0, 0, 1672, 670);
    for (let x = 0; x < 1672; x++) {
      let y = 0;
      for (; y < 670; y++) {
        const n = (y * 1672 + x) * 4;
        if (y > 155 && Math.min(px.data[n], px.data[n + 1], px.data[n + 2]) < 241) break;
        px.data[n + 3] = 0;
      }
    }
    c.putImageData(px, 0, 0);
  }

  function markReady(i, sheet) {
    imagesRef.list[i] = sheet;
    sheetsReady[i] = true;
    sheetWaiters[i].splice(0).forEach((resolve) => resolve(sheet));
  }

  function waitForSheet(i) {
    if (sheetsReady[i]) return Promise.resolve(imagesRef.list[i]);
    return new Promise((resolve) => sheetWaiters[i].push(resolve));
  }

  async function prepareSheet(i) {
    const image = imagesRef.list[i];
    try {
      await image.decode();
    } catch (err) {
      if (!useBaked) throw err;
      image.src = `./assets/workbench/${i}.webp`;
      await image.decode();
      const sheet = sheetFrom(image);
      maskSheet(sheet);
      markReady(i, sheet);
      return sheet;
    }
    const sheet = sheetFrom(image);
    if (!useBaked) maskSheet(sheet);
    markReady(i, sheet);
    return sheet;
  }

  function finishReady() {
    ready = true;
    colours.setupColours();
    paint(pos);
    if (fallback) fallback.hidden = true;
    document.dispatchEvent(new CustomEvent('workbench:ready'));
    if (bake) {
      window.__sriiverseBake = () => imagesRef.list.map((sheet) => sheet.toDataURL('image/png'));
    }
  }

  if (useBaked) {
    const first = prepareSheet(0);
    imagesRef.list.slice(1).forEach((_, idx) => {
      prepareSheet(idx + 1).catch(() => {});
    });
    first.then(() => {
      finishReady();
    }).catch(() => {
      stage.hidden = true;
      if (fallback) fallback.hidden = false;
    });
  } else {
    Promise.all(imagesRef.list.map((_, i) => prepareSheet(i))).then(() => {
      finishReady();
    }).catch(() => {
      stage.hidden = true;
      if (fallback) fallback.hidden = false;
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ready && !drag && Math.abs(goal - pos) > 0.003) go(goal);
  });

  document.querySelectorAll('[data-panel]').forEach((b) => {
    b.onclick = () => {
      const bio = b.dataset.panel === 'about';
      $('#heading').textContent = bio ? PROFILE.name : 'Get in touch';
      $('#copy').textContent = bio
        ? 'I build Python backends and full-stack applications that use AI, databases and graph algorithms. This book collects three shipped systems.'
        : `Write to ${PROFILE.email}, or continue to the contact card below.`;
      const bioLink = $('#bioProfile');
      if (bioLink) bioLink.hidden = !bio;
      $('#bio').showModal();
    };
  });
  $('#close').onclick = () => $('#bio').close();
  $('#bio').onclick = (e) => { if (e.target === $('#bio')) $('#bio').close(); };

  const reader = $('#reader');
  $('#read').onclick = () => {
    if (!ready) return;
    const i = Math.round(pos);
    cancelAnimationFrame(frame);
    goal = i;
    waitForSheet(i).then(() => {
    paint(i);
    const c = reader.querySelector('canvas').getContext('2d');
    c.clearRect(0, 0, 1672, 941);
    c.drawImage(imagesRef.list[i], 0, 0);
    reader.querySelector('strong').textContent = data[i][0];
    reader.showModal();
    const box = reader.querySelector('div');
    box.scrollLeft = box.scrollWidth * 0.477 - box.clientWidth * 0.5;
    box.scrollTop = (box.scrollHeight - box.clientHeight) * 0.4;
    });
  };
  reader.querySelector('button').onclick = () => reader.close();

  return {
    go,
    getActive: () => active,
    isReady: () => ready,
    getImages: () => imagesRef.list,
    paint,
    cancel: () => cancelAnimationFrame(frame),
    setGoal: (n) => { goal = n; },
  };
}
