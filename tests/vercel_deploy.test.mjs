import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');

const PUBLIC_FILES = [
  'index.html',
  '404.html',
  'robots.txt',
  'sitemap.xml',
  'manifest.webmanifest',
  'apple-touch-icon.png',
];

const PUBLIC_ASSETS = [
  'assets/og-sriiverseai.jpg',
  'assets/workbench/desk.webp',
  'assets/workbench/workshop-0.webp',
  'assets/workbench/workshop-1.webp',
  'assets/workbench/workshop-2.webp',
  'assets/workbench/0.webp',
  'assets/workbench/1.webp',
  'assets/workbench/2.webp',
];

const PUBLIC_PROJECT_PAGES = [
  'projects/queryforgeai/index.html',
  'projects/placement-pro/index.html',
  'projects/reporadarai/index.html',
];

const REQUIRED_APP_FILES = [
  'src/main.js',
  'src/styles.css',
  'src/pages.css',
  'src/assistant.js',
  'src/workbench/book.js',
  'src/workbench/desk.js',
  'src/workbench/desk.css',
];

const EXCLUDED = [
  'README.md',
  'package.json',
  'serve.ps1',
  'vercel.json',
  '.vercelignore',
  '.env.example',
  'server/package.json',
  'server/index.js',
  'tests/production_readiness.test.mjs',
  'docs/CHANGELOG.md',
  'scripts/serve.mjs',
  'scripts/vercel-static.mjs',
  'src/assistant/knowledge/README.md',
  'src/assistant/knowledge/_generate_domains.mjs',
  'assets/queryforge.jpg',
  'assets/placement-pro.jpg',
  'assets/reporadar.jpg',
  'assets/.gitkeep',
];

function read(rel) {
  return readFileSync(join(root, rel), 'utf8');
}

function walk(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, files);
    else if (entry.isFile()) files.push(relative(dist, abs).split(sep).join('/'));
  }
  return files;
}

function runBuild(env = {}) {
  const result = spawnSync(process.execPath, ['scripts/vercel-static.mjs'], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result;
}

function expectedInventory() {
  const expected = new Set([...PUBLIC_FILES, ...PUBLIC_ASSETS, ...PUBLIC_PROJECT_PAGES]);
  const stack = [join(root, 'src')];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) stack.push(abs);
      else if (entry.isFile() && ['.js', '.css', '.json'].includes(extname(entry.name).toLowerCase())) {
        expected.add(relative(root, abs).split(sep).join('/'));
      }
    }
  }
  if (existsSync(join(root, 'favicon.ico'))) expected.add('favicon.ico');
  if (existsSync(join(root, 'assets/resume.pdf'))) expected.add('assets/resume.pdf');
  return expected;
}

describe('vercel hosting configuration', { concurrency: 1 }, () => {
  const config = JSON.parse(read('vercel.json'));

  it('builds an allowlisted dist directory and serves only that output', () => {
    assert.equal(config.framework, null);
    assert.equal(config.buildCommand, 'node scripts/vercel-static.mjs');
    assert.equal(config.outputDirectory, 'dist');
    assert.equal(read('package.json').includes('"build": "node scripts/vercel-static.mjs"'), true);
  });

  it('keeps the local Content Security Policy and defensive headers', () => {
    const headers = Object.fromEntries(config.headers[0].headers.map((item) => [item.key, item.value]));
    assert.equal(config.headers[0].source, '/(.*)');
    assert.match(headers['Content-Security-Policy'], /script-src 'self' https:\/\/cdn\.jsdelivr\.net/);
    assert.match(headers['Content-Security-Policy'], /style-src 'self' 'unsafe-inline'/);
    assert.match(headers['Content-Security-Policy'], /img-src 'self' data:/);
    assert.match(headers['Content-Security-Policy'], /connect-src 'self'/);
    assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/);
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
    assert.match(headers['Permissions-Policy'], /camera=\(\)/);
    assert.equal(headers['X-Frame-Options'], 'DENY');
    assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin');
    assert.equal(Object.hasOwn(headers, 'X-Robots-Tag'), false);
    assert.equal(headers['Content-Security-Policy'].includes('vercel.live'), false);
    assert.equal(headers['Content-Security-Policy'].includes('unsafe-eval'), false);
    assert.match(headers['Content-Security-Policy'], /sha256-AT3OrzcI9HFefKqMkMZXx\/cDdEMylf4inmttdsqn\+50=/);
    const cache = Object.fromEntries(config.headers.filter((item) => item.headers.some((header) => header.key === 'Cache-Control')).map((item) => [item.source, item.headers.find((header) => header.key === 'Cache-Control').value]));
    assert.equal(cache['/'], 'no-cache');
    assert.equal(cache['/assets/(.*)'], 'public, max-age=604800');
    assert.equal(Object.values(headers).some((value) => String(value).includes('preload')), false);
  });

  it('does not treat .vercelignore as the public-file boundary', () => {
    const ignore = read('.vercelignore');
    assert.match(ignore, /^server$/m);
    assert.match(ignore, /^tests$/m);
    assert.match(ignore, /^docs$/m);
    assert.match(read('scripts/vercel-static.mjs'), /public-file allowlist|PUBLIC_FILES/);
    assert.match(read('README.md'), /serves only that output/);
  });
});

describe('vercel public output inventory', { concurrency: 1 }, () => {
  before(() => {
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, 'stale-leak.txt'), 'should be removed');
    writeFileSync(join(dist, 'README.md'), 'should be removed');
    runBuild({ VERCEL_ENV: 'production', SITE_ORIGIN: 'https://sriiverseai.vercel.app' });
  });

  it('starts from a clean output directory', () => {
    assert.equal(existsSync(join(dist, 'stale-leak.txt')), false);
    assert.equal(existsSync(join(dist, 'README.md')), false);
  });

  it('contains every required public Workbench, project, assistant, and metadata file', () => {
    for (const rel of [...PUBLIC_FILES, ...PUBLIC_ASSETS, ...PUBLIC_PROJECT_PAGES, ...REQUIRED_APP_FILES]) {
      assert.equal(existsSync(join(dist, rel)), true, rel);
    }
    const html = readFileSync(join(dist, 'index.html'), 'utf8');
    assert.match(html, /assets\/og-sriiverseai\.jpg/);
    assert.match(html, /workshop-0\.webp/);
    assert.match(html, /index, follow/);
  });

  it('matches the local public allowlist exactly', () => {
    const actual = new Set(walk(dist));
    const expected = expectedInventory();
    assert.deepEqual([...actual].sort(), [...expected].sort());
  });

  it('excludes development, backend, and private files', () => {
    for (const rel of EXCLUDED) {
      assert.equal(existsSync(join(dist, rel)), false, rel);
    }
    assert.equal(existsSync(join(dist, 'server')), false);
    assert.equal(existsSync(join(dist, 'tests')), false);
    assert.equal(existsSync(join(dist, 'docs')), false);
    assert.equal(existsSync(join(dist, 'scripts')), false);
    assert.equal(existsSync(join(dist, 'private')), false);
    assert.equal(existsSync(join(dist, 'prototypes')), false);
  });

  it('keeps production indexing enabled', () => {
    const robots = readFileSync(join(dist, 'robots.txt'), 'utf8');
    assert.match(robots, /Allow: \//);
    assert.equal(robots.includes('Disallow: /'), false);
    assert.match(robots, /Sitemap: https:\/\/sriiverseai\.vercel\.app\/sitemap\.xml/);
    assert.match(readFileSync(join(dist, 'index.html'), 'utf8'), /index, follow/);
    assert.match(readFileSync(join(dist, '404.html'), 'utf8'), /noindex/);
    assert.match(readFileSync(join(dist, '404.html'), 'utf8'), /href="\/src\/pages\.css"/);
  });

  it('publishes absolute production SEO metadata for the verified origin', () => {
    const html = readFileSync(join(dist, 'index.html'), 'utf8');
    const sitemap = readFileSync(join(dist, 'sitemap.xml'), 'utf8');
    assert.equal((html.match(/<meta name="google-site-verification" content="T4FcCNHnL8qjxXoTzLtxs81W3WjuwVeAmd8GQwvNByY" \/>/g) || []).length, 1);
    assert.match(html.split('</head>')[0], /<meta name="google-site-verification" content="T4FcCNHnL8qjxXoTzLtxs81W3WjuwVeAmd8GQwvNByY" \/>/);
    assert.match(html, /rel="canonical" href="https:\/\/sriiverseai\.vercel\.app\/"/);
    assert.match(html, /property="og:url" content="https:\/\/sriiverseai\.vercel\.app\/"/);
    assert.match(html, /property="og:image" content="https:\/\/sriiverseai\.vercel\.app\/assets\/og-sriiverseai\.jpg"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.match(html, /name="twitter:image" content="https:\/\/sriiverseai\.vercel\.app\/assets\/og-sriiverseai\.jpg"/);
    assert.match(html, /"url": "https:\/\/sriiverseai\.vercel\.app\/"/);
    assert.match(html, /"sameAs": "https:\/\/sriiverseai\.vercel\.app\/projects\/queryforgeai\/"/);
    assert.match(sitemap, /https:\/\/sriiverseai\.vercel\.app\/projects\/placement-pro\//);
    assert.match(sitemap, /https:\/\/sriiverseai\.vercel\.app\/projects\/reporadarai\//);
    for (const rel of ['projects/queryforgeai/index.html', 'projects/placement-pro/index.html', 'projects/reporadarai/index.html']) {
      const page = readFileSync(join(dist, rel), 'utf8');
      assert.match(page, /rel="canonical" href="https:\/\/sriiverseai\.vercel\.app\/projects\//);
      assert.match(page, /property="og:image" content="https:\/\/sriiverseai\.vercel\.app\/assets\/og-sriiverseai\.jpg"/);
    }
    const published = [html, sitemap, readFileSync(join(dist, 'robots.txt'), 'utf8')].join('\n');
    for (const bad of ['localhost', '127.0.0.1', 'sriiverseai.dev', 'sriiverseai-']) {
      assert.equal(published.includes(bad), false, bad);
    }
  });
});

describe('vercel preview output', { concurrency: 1 }, () => {
  before(() => {
    runBuild({ VERCEL_ENV: 'preview', SITE_ORIGIN: 'https://sriiverseai.vercel.app' });
  });

  it('disables preview indexing without changing the committed production sources', () => {
    assert.equal(readFileSync(join(dist, 'robots.txt'), 'utf8'), 'User-agent: *\nDisallow: /\n');
    assert.match(readFileSync(join(dist, 'index.html'), 'utf8'), /noindex, nofollow/);
    assert.match(readFileSync(join(dist, 'projects/queryforgeai/index.html'), 'utf8'), /noindex, nofollow/);
    assert.match(read('index.html'), /index, follow/);
    assert.match(read('robots.txt'), /Allow: \//);
    assert.equal(readFileSync(join(dist, 'index.html'), 'utf8').includes('sriiverseai-'), false);
    assert.equal(readFileSync(join(dist, 'sitemap.xml'), 'utf8').includes('localhost'), false);
  });
});
