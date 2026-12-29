#!/usr/bin/env node
/**
 * Production-equivalent static server for the SRIIVERSEAI portfolio.
 * Serves only public files, binds to loopback by default, and sends
 * defensive HTTP headers. It does not serve the Digital Brain API.
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { applyHtmlSeo, jsonLdCspHash, pagePathFor, robotsTxt, sitemapXml, validateOrigin } from './seo-origin.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 5500);
const SITE_ORIGIN = validateOrigin(process.env.SITE_ORIGIN || '');

const PUBLIC_FILES = new Set([
  'index.html',
  '404.html',
  'robots.txt',
  'sitemap.xml',
  'manifest.webmanifest',
  'favicon.ico',
  'apple-touch-icon.png',
]);

const PUBLIC_ASSETS = new Set([
  'assets/og-sriiverseai.jpg',
  'assets/resume.pdf',
  'assets/workbench/desk.webp',
  'assets/workbench/workshop-0.webp',
  'assets/workbench/workshop-1.webp',
  'assets/workbench/workshop-2.webp',
  // Original plates stay available for ?bake=1 and workshop decode fallback.
  'assets/workbench/0.webp',
  'assets/workbench/1.webp',
  'assets/workbench/2.webp',
]);

const PUBLIC_PROJECT_PAGES = new Set([
  'projects/queryforgeai/index.html',
  'projects/placement-pro/index.html',
  'projects/reporadarai/index.html',
]);

const BLOCKED_PREFIXES = [
  'server/',
  'tests/',
  'docs/',
  'prototypes/',
  'private/',
  'scripts/',
  '.git/',
  '.cursor/',
  'node_modules/',
];

const PUBLIC_SRC_EXT = new Set(['.js', '.css', '.json']);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function jsonLdHashFromHtml(html) {
  const match = html.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n  <\/script>/);
  return match ? jsonLdCspHash(match[1]) : 'ORzsDJMIwQ6ucHltUdXHTzxDMvC4bv/K4XHHTDTKFO4=';
}

function cspHeader(hash = 'ORzsDJMIwQ6ucHltUdXHTzxDMvC4bv/K4XHHTDTKFO4=') {
  return [
    "default-src 'self'",
    `script-src 'self' https://cdn.jsdelivr.net 'sha256-${hash}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function securityHeaders(extra = {}) {
  const { cspHash, ...rest } = extra;
  return {
    'Content-Security-Policy': cspHeader(cspHash),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'X-Frame-Options': 'DENY',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Cross-Origin-Opener-Policy': 'same-origin',
    ...rest,
  };
}

function isPublicPath(rel) {
  if (!rel || rel.includes('\0')) return false;
  if (rel.split('/').some((part) => part === '..' || part.startsWith('.'))) return false;
  if (BLOCKED_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix))) return false;
  if (PUBLIC_FILES.has(rel)) return true;
  if (PUBLIC_ASSETS.has(rel) || PUBLIC_PROJECT_PAGES.has(rel)) return true;
  if (rel.startsWith('src/') && PUBLIC_SRC_EXT.has(extname(rel).toLowerCase())) return true;
  return false;
}

function resolvePublic(urlPath) {
  let pathname = decodeURIComponent(urlPath.split('?')[0] || '/');
  if (pathname === '/') pathname = '/index.html';
  if (pathname.endsWith('/')) pathname += 'index.html';
  const rel = normalize(pathname).replace(/^[/\\]+/, '').split(sep).join('/');
  if (!isPublicPath(rel)) return null;
  const abs = resolve(ROOT, rel);
  const fromRoot = relative(ROOT, abs);
  if (fromRoot.startsWith('..') || fromRoot.includes(`..${sep}`)) return null;
  return { rel, abs };
}

function cacheControl(rel) {
  if (rel.startsWith('assets/')) return 'public, max-age=604800';
  if (rel.endsWith('.html') || rel === 'robots.txt' || rel === 'sitemap.xml') return 'no-cache';
  return 'public, max-age=3600';
}

function sitemapBody() {
  if (!SITE_ORIGIN) {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- SITE_ORIGIN is unverified. Set SITE_ORIGIN to the live https origin before public indexing. -->\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n`;
  }
  return sitemapXml(SITE_ORIGIN);
}

function publicBody(rel, abs) {
  if (rel === 'robots.txt' && SITE_ORIGIN) return robotsTxt(SITE_ORIGIN);
  if (!rel.endsWith('.html')) return readFileSync(abs);
  let html = readFileSync(abs, 'utf8');
  const pagePath = pagePathFor(rel);
  if (SITE_ORIGIN && pagePath) html = applyHtmlSeo(html, SITE_ORIGIN, pagePath);
  return Buffer.from(html);
}

function send(res, status, headers, body) {
  res.writeHead(status, securityHeaders(headers));
  res.end(body);
}

const server = createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    return;
  }

  const url = new URL(req.url || '/', `http://${HOST}`);
  if (url.pathname === '/sitemap.xml') {
    const body = sitemapBody();
    send(res, 200, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Content-Length': Buffer.byteLength(body),
    }, req.method === 'HEAD' ? undefined : body);
    return;
  }

  const resolved = resolvePublic(url.pathname);
  const notFound = () => {
    const page = join(ROOT, '404.html');
    if (existsSync(page)) {
      const headers = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      };
      res.writeHead(404, securityHeaders(headers));
      if (req.method === 'HEAD') res.end();
      else createReadStream(page).pipe(res);
      return;
    }
    send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found');
  };

  if (!resolved || !existsSync(resolved.abs) || !statSync(resolved.abs).isFile()) {
    notFound();
    return;
  }

  const type = TYPES[extname(resolved.abs).toLowerCase()] || 'application/octet-stream';
  const compressible = /^(text\/|application\/(javascript|json|xml|manifest))/.test(type);
  const acceptGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
  const transformed = resolved.rel.endsWith('.html') || resolved.rel === 'robots.txt';
  const body = transformed ? publicBody(resolved.rel, resolved.abs) : null;
  const cspHash = resolved.rel === 'index.html' && body ? jsonLdHashFromHtml(body.toString('utf8')) : undefined;

  if (compressible && acceptGzip) {
    const sendGzip = (raw) => {
      const gz = gzipSync(raw);
      res.writeHead(200, securityHeaders({
        'Content-Type': type,
        'Cache-Control': cacheControl(resolved.rel),
        'Content-Encoding': 'gzip',
        Vary: 'Accept-Encoding',
        'Content-Length': gz.length,
        cspHash,
      }));
      res.end(req.method === 'HEAD' ? undefined : gz);
    };
    if (body) {
      sendGzip(body);
      return;
    }
    const raw = createReadStream(resolved.abs);
    const chunks = [];
    raw.on('data', (chunk) => chunks.push(chunk));
    raw.on('error', () => notFound());
    raw.on('end', () => sendGzip(Buffer.concat(chunks)));
    return;
  }

  if (body) {
    res.writeHead(200, securityHeaders({
      'Content-Type': type,
      'Cache-Control': cacheControl(resolved.rel),
      'Content-Length': body.length,
      cspHash,
    }));
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }

  const stat = statSync(resolved.abs);
  res.writeHead(200, securityHeaders({
    'Content-Type': type,
    'Cache-Control': cacheControl(resolved.rel),
    'Content-Length': stat.size,
  }));
  if (req.method === 'HEAD') res.end();
  else createReadStream(resolved.abs).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`SRIIVERSEAI production-equivalent server at http://${HOST}:${PORT}/`);
});
