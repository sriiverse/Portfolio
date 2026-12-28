#!/usr/bin/env node
/**
 * Offline preparation of the approved Workbench resting book artwork.
 *
 * The live desk always uses the fixed workshop palette. Runtime masking and
 * per-pixel recolouring produced a 2.4 s Lighthouse long task. This script
 * replays the current homepage pipeline in Chrome and writes production
 * workshop assets that preserve visible pixels, diagrams, and transparency.
 *
 * Usage:
 *   node scripts/serve.mjs
 *   node scripts/prepare-workbench-art.mjs
 *
 * Optional: PREVIEW_URL, CHROME_PATH, OUT_DIR
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.env.OUT_DIR || resolve(ROOT, 'assets/workbench'));
const PREVIEW = process.env.PREVIEW_URL || 'http://127.0.0.1:5500/?bake=1&v=prepare-workbench-art';
const CHROME = process.env.CHROME_PATH
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.BAKE_DEBUG_PORT || 9336);

if (!existsSync(CHROME)) {
  console.error('Chrome is required to bake workshop artwork.');
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });

const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${resolve(ROOT, '.cursor/bake-chrome')}`,
  '--no-first-run',
  '--disable-extensions',
  'about:blank',
], { stdio: 'ignore' });

async function waitJson(path) {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}${path}`);
      if (res.ok) return res.json();
    } catch { /* retry */ }
    await delay(100);
  }
  throw new Error('Chrome debug port not ready');
}

function cdp(ws) {
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else ok(msg.result);
    }
  });
  return (method, params = {}) => new Promise((ok, reject) => {
    const next = ++id;
    pending.set(next, { resolve: ok, reject });
    ws.send(JSON.stringify({ id: next, method, params }));
  });
}

async function writeLosslessWebp(pngPath, webpPath) {
  try {
    const sharp = (await import('sharp')).default;
    await sharp(pngPath).webp({ lossless: true, effort: 6 }).toFile(webpPath);
    return true;
  } catch {
    return false;
  }
}

try {
  await waitJson('/json/version');
  const pages = await waitJson('/json/list');
  const page = pages.find((p) => p.type === 'page') || pages[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, reject) => {
    ws.addEventListener('open', ok);
    ws.addEventListener('error', reject);
  });
  const send = cdp(ws);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: PREVIEW });

  let ready = false;
  for (let i = 0; i < 80; i++) {
    const { result } = await send('Runtime.evaluate', {
      expression: 'document.body.classList.contains("loaded")',
      returnByValue: true,
    });
    if (result.value) {
      const baked = await send('Runtime.evaluate', {
        expression: 'typeof window.__sriiverseBake === "function"',
        returnByValue: true,
      });
      if (baked.result.value) { ready = true; break; }
    }
    await delay(100);
  }
  if (!ready) throw new Error('Workbench never reached the loaded workshop state');

  const dumped = await send('Runtime.evaluate', {
    expression: `(() => {
      if (typeof window.__sriiverseBake !== 'function') return null;
      return window.__sriiverseBake();
    })()`,
    returnByValue: true,
  });

  const pngs = dumped.result.value;
  if (!Array.isArray(pngs) || pngs.length !== 3) {
    throw new Error('Expected three workshop plates from the loaded homepage');
  }

  for (let i = 0; i < 3; i++) {
    const pngPath = resolve(OUT, `workshop-${i}.png`);
    const webpPath = resolve(OUT, `workshop-${i}.webp`);
    writeFileSync(pngPath, Buffer.from(pngs[i].replace(/^data:image\/png;base64,/, ''), 'base64'));
    const wroteWebp = await writeLosslessWebp(pngPath, webpPath);
    console.log(wroteWebp ? `wrote ${webpPath}` : `wrote ${pngPath} (install sharp for lossless webp)`);
  }
  ws.close();
} finally {
  chrome.kill('SIGTERM');
}
