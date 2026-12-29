import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { safeUrl, safeHref } from '../src/safeUrl.js';
import { SITE_ORIGIN_VERIFIED } from '../src/site.js';

const root = new URL('..', import.meta.url);

function read(rel) {
  return readFileSync(new URL(rel, root), 'utf8');
}

describe('metadata and crawlable content', () => {
  const html = read('index.html');

  it('keeps the verified name and role in HTML', () => {
    assert.match(html, /<h1>Sudhanshu Sinha<\/h1>/);
    assert.match(html, /Python backend &amp; applied AI/);
    assert.match(html, /lang="en"/);
    assert.equal((html.match(/<meta name="google-site-verification" content="T4FcCNHnL8qjxXoTzLtxs81W3WjuwVeAmd8GQwvNByY" \/>/g) || []).length, 1);
    assert.match(html.split('</head>')[0], /<meta name="google-site-verification" content="T4FcCNHnL8qjxXoTzLtxs81W3WjuwVeAmd8GQwvNByY" \/>/);
  });

  it('does not publish the unverified placeholder domain', () => {
    assert.equal(SITE_ORIGIN_VERIFIED, false);
    for (const file of ['index.html', 'robots.txt', 'sitemap.xml', 'src/content.js', 'src/sections.js', 'src/assistant/renderer.js']) {
      assert.equal(read(file).includes('sriiverseai.dev'), false, file);
    }
    assert.equal(html.includes('https://sriiverseai.dev'), false);
    assert.equal(html.includes('rel="canonical"'), false);
  });

  it('includes crawlable project notes and real anchors', () => {
    for (const name of ['QueryForgeAI', 'Placement Pro+', 'RepoRadarAI']) {
      assert.match(html, new RegExp(name.replace('+', '\\+')));
    }
    assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest" crossorigin="use-credentials"/);
    assert.match(html, /href="\.\/projects\/queryforgeai\/"/);
    assert.match(html, /href="\.\/projects\/placement-pro\/"/);
    assert.match(hrefSafe(html), /queryforge-sriiverse\.netlify\.app/);
  });

  it('parses JSON-LD without invented ratings or placeholder URLs', () => {
    const match = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
    assert.ok(match);
    const data = JSON.parse(match[1]);
    const dumped = JSON.stringify(data);
    assert.equal(dumped.includes('aggregateRating'), false);
    assert.equal(dumped.includes('sriiverseai.dev'), false);
    assert.equal(dumped.includes('Sudhanshu Sinha'), true);
  });

  it('ships dedicated project pages and a 404 document', () => {
    for (const rel of [
      'projects/queryforgeai/index.html',
      'projects/placement-pro/index.html',
      'projects/reporadarai/index.html',
      '404.html',
    ]) {
      assert.equal(existsSync(new URL(rel, root)), true, rel);
    }
    assert.match(read('projects/queryforgeai/index.html'), /QueryForgeAI/);
    assert.match(read('404.html'), /noindex/);
  });

  it('keeps sitemap free of placeholder hosts', () => {
    const xml = read('sitemap.xml');
    assert.match(xml, /<urlset /);
    assert.equal(xml.includes('sriiverseai.dev'), false);
    assert.equal(xml.includes('localhost'), false);
  });
});

function hrefSafe(html) {
  return html;
}

describe('safe URL allowlist', () => {
  it('allows verified project and profile hosts', () => {
    assert.equal(safeUrl('https://queryforge-sriiverse.netlify.app/').startsWith('https://queryforge-sriiverse.netlify.app/'), true);
    assert.equal(safeUrl('https://github.com/sriiverse/RepoRadar').includes('github.com'), true);
    assert.equal(safeHref('https://www.linkedin.com/in/sudhanshu-sinha-4619a429a/').includes('linkedin.com'), true);
  });

  it('rejects javascript, data, and unknown hosts', () => {
    assert.equal(safeUrl('javascript:alert(1)'), '');
    assert.equal(safeUrl('https://evil.example/phish'), '');
    assert.equal(safeHref('data:text/html,hi'), '#');
  });
});

describe('assistant defensive limits', () => {
  it('caps assistant input length in markup and source', () => {
    assert.match(read('index.html'), /maxlength="2000"/);
    assert.match(read('src/assistant.js'), /MAX_ASK_CHARS = 2000/);
    assert.match(read('src/assistant.js'), /openSafe/);
  });

  it('refuses browser-held provider keys', () => {
    assert.match(read('src/assistant/providers.js'), /Browser pages must not hold provider secrets/);
  });
});

describe('production-equivalent server', () => {
  let child;
  let port;

  before(async () => {
    port = await freePort();
    child = spawn(process.execPath, ['scripts/serve.mjs'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitFor(`http://127.0.0.1:${port}/`);
  });

  after(() => {
    if (child) child.kill('SIGTERM');
  });

  it('sends defensive headers on the homepage', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.match(res.headers.get('permissions-policy') || '', /camera=\(\)/);
    assert.equal(res.headers.get('strict-transport-security'), null);
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
  });

  it('does not serve private repository paths', async () => {
    for (const path of [
      '/server/package.json',
      '/.git/HEAD',
      '/tests/production_readiness.test.mjs',
      '/private/SECURITY_AUDIT.md',
      '/.env',
      '/src/assistant/knowledge/README.md',
      '/src/assistant/knowledge/_generate_domains.mjs',
      '/assets/queryforge.jpg',
      '/assets/placement-pro.jpg',
      '/assets/reporadar.jpg',
      '/prototypes/index.html',
      '/scripts/serve.mjs',
    ]) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      assert.equal(res.status, 404, path);
    }
  });

  it('serves prepared workshop book artwork', async () => {
    for (const path of ['/assets/workbench/workshop-0.webp', '/assets/workbench/workshop-1.webp', '/assets/workbench/workshop-2.webp']) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get('content-type') || '', /image\/webp/);
    }
    const html = read('index.html');
    assert.match(html, /workshop-0\.webp/);
    assert.equal(html.includes('assets/workbench/0.webp'), false);
    const fallback = await fetch(`http://127.0.0.1:${port}/assets/workbench/0.webp`);
    assert.equal(fallback.status, 200);
    const resume = await fetch(`http://127.0.0.1:${port}/assets/resume.pdf`);
    assert.equal(resume.status, 404);
  });

  it('does not advertise a missing resume download in assistant tools', () => {
    const tools = read('src/assistant/tools.js');
    assert.match(tools, /A resume PDF is not published on this site/);
    assert.match(tools, /if \(!res\.ok\)/);
    assert.equal(read('index.html').includes('resume.pdf'), false);
  });

  it('serves project pages and a real 404', async () => {
    const project = await fetch(`http://127.0.0.1:${port}/projects/queryforgeai/`);
    assert.equal(project.status, 200);
    assert.match(await project.text(), /QueryForgeAI/);
    const missing = await fetch(`http://127.0.0.1:${port}/this-page-does-not-exist`);
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /Page not found/);
  });
});

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on('error', reject);
  });
}

async function waitFor(url) {
  const start = Date.now();
  while (Date.now() - start < 5000) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch (e) { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`server did not start: ${url}`);
}
