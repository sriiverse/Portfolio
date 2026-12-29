#!/usr/bin/env node
/**
 * Copy the public portfolio allowlist into dist/ for Vercel.
 * The repository root is not a safe static output directory.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPublicSeo, resolveBuildOrigin } from './seo-origin.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'dist');

const PUBLIC_FILES = [
  'index.html',
  '404.html',
  'robots.txt',
  'sitemap.xml',
  'manifest.webmanifest',
  'favicon.ico',
  'apple-touch-icon.png',
];

const REQUIRED_FILES = [
  'index.html',
  '404.html',
  'robots.txt',
  'sitemap.xml',
  'manifest.webmanifest',
  'apple-touch-icon.png',
  'assets/og-sriiverseai.jpg',
  'assets/workbench/desk.webp',
  'assets/workbench/workshop-0.webp',
  'assets/workbench/workshop-1.webp',
  'assets/workbench/workshop-2.webp',
  'assets/workbench/0.webp',
  'assets/workbench/1.webp',
  'assets/workbench/2.webp',
  'projects/queryforgeai/index.html',
  'projects/placement-pro/index.html',
  'projects/reporadarai/index.html',
  'src/main.js',
  'src/styles.css',
  'src/pages.css',
  'src/assistant.js',
  'src/workbench/book.js',
  'src/workbench/desk.js',
];

const PUBLIC_ASSETS = [
  'assets/og-sriiverseai.jpg',
  'assets/resume.pdf',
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

const PUBLIC_SRC_EXT = new Set(['.js', '.css', '.json']);
const OPTIONAL_PUBLIC = new Set(['favicon.ico', 'assets/resume.pdf']);

function copyRel(rel) {
  const from = join(ROOT, rel);
  if (!existsSync(from) || !statSync(from).isFile()) return false;
  const to = join(OUT, rel);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
  return true;
}

function walkSrc(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSrc(abs);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!PUBLIC_SRC_EXT.has(extname(entry.name).toLowerCase())) continue;
    const rel = relative(ROOT, abs).split(sep).join('/');
    copyRel(rel);
  }
}

function walkOut(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkOut(abs, files);
      continue;
    }
    if (entry.isFile()) files.push(relative(OUT, abs).split(sep).join('/'));
  }
  return files;
}

function isAllowedOutput(rel) {
  if (PUBLIC_FILES.includes(rel) || PUBLIC_ASSETS.includes(rel) || PUBLIC_PROJECT_PAGES.includes(rel)) return true;
  return rel.startsWith('src/') && PUBLIC_SRC_EXT.has(extname(rel).toLowerCase());
}

function applyPreviewIndexingGuards() {
  writeFileSync(join(OUT, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  for (const rel of walkOut(OUT)) {
    if (!rel.endsWith('.html')) continue;
    const abs = join(OUT, rel);
    const html = readFileSync(abs, 'utf8').replace(
      /<meta name="robots" content="index, follow"\s*\/>/g,
      '<meta name="robots" content="noindex, nofollow" />',
    );
    writeFileSync(abs, html);
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const rel of PUBLIC_FILES) copyRel(rel);
for (const rel of PUBLIC_ASSETS) copyRel(rel);
for (const rel of PUBLIC_PROJECT_PAGES) copyRel(rel);
if (!existsSync(join(ROOT, 'src'))) {
  console.error('Vercel static output requires the src/ directory.');
  process.exit(1);
}
walkSrc(join(ROOT, 'src'));

const missing = REQUIRED_FILES.filter((rel) => !existsSync(join(OUT, rel)));
if (missing.length) {
  console.error('Vercel static output is missing required public files:');
  for (const rel of missing) console.error(`- ${rel}`);
  process.exit(1);
}

const unexpected = walkOut(OUT).filter((rel) => !isAllowedOutput(rel) && !OPTIONAL_PUBLIC.has(rel));
if (unexpected.length) {
  console.error('Vercel static output contains files outside the public allowlist:');
  for (const rel of unexpected) console.error(`- ${rel}`);
  process.exit(1);
}

try {
  applyPublicSeo(OUT, resolveBuildOrigin());
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

if (process.env.VERCEL_ENV === 'preview') {
  applyPreviewIndexingGuards();
}

console.log(`Wrote public static output to ${relative(ROOT, OUT) || 'dist'}`);
