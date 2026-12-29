/**
 * Production origin handling for crawl metadata.
 * SITE_ORIGIN is consumed at build and local production-equivalent serve time.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const VERIFIED_PRODUCTION_ORIGIN = 'https://sriiverseai.vercel.app';

const PROJECT_PAGES = {
  'index.html': '/',
  'projects/queryforgeai/index.html': '/projects/queryforgeai/',
  'projects/placement-pro/index.html': '/projects/placement-pro/',
  'projects/reporadarai/index.html': '/projects/reporadarai/',
};

const PROJECT_JSONLD = {
  QueryForgeAI: '/projects/queryforgeai/',
  'Placement Pro+': '/projects/placement-pro/',
  RepoRadarAI: '/projects/reporadarai/',
};

const FORBIDDEN_HOST = /^(localhost|127\.0\.0\.1)$/i;

export function validateOrigin(value) {
  const raw = String(value || '').trim().replace(/\/$/, '');
  if (!raw) return '';
  let url;
  try {
    url = new URL(raw);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:') return '';
  if (url.username || url.password || url.search || url.hash) return '';
  if (url.pathname && url.pathname !== '/') return '';
  const host = url.hostname.toLowerCase();
  if (FORBIDDEN_HOST.test(host)) return '';
  if (host === 'sriiverseai.dev' || host.endsWith('.sriiverseai.dev')) return '';
  if (host.endsWith('.vercel.app') && host !== 'sriiverseai.vercel.app') return '';
  return `https://${host}`;
}

export function resolveBuildOrigin(env = process.env) {
  const raw = String(env.SITE_ORIGIN || '').trim();
  if (raw) {
    const origin = validateOrigin(raw);
    if (!origin) {
      throw new Error('SITE_ORIGIN must be a verified https origin without a path, query, or preview host.');
    }
    return origin;
  }
  return VERIFIED_PRODUCTION_ORIGIN;
}

export function sitemapXml(origin) {
  const paths = ['/', '/projects/queryforgeai/', '/projects/placement-pro/', '/projects/reporadarai/'];
  const urls = paths.map((path) => `  <url><loc>${origin}${path === '/' ? '/' : path}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robotsTxt(origin) {
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
}

export function jsonLdCspHash(scriptBody) {
  return createHash('sha256').update(scriptBody).digest('base64');
}

function serializeJsonLd(data) {
  return JSON.stringify(data, null, 2)
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');
}

function upsertTag(html, pattern, tag) {
  if (pattern.test(html)) return html.replace(pattern, tag);
  return html.replace('</head>', `  ${tag}\n</head>`);
}

function applyJsonLd(html, origin) {
  const match = html.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n  <\/script>/);
  if (!match) return html;
  const data = JSON.parse(match[1]);
  for (const node of data['@graph'] || []) {
    if (node['@type'] === 'Person' || node['@type'] === 'WebSite') {
      node.url = `${origin}/`;
    }
    if (node['@type'] === 'SoftwareApplication' && PROJECT_JSONLD[node.name]) {
      node.sameAs = `${origin}${PROJECT_JSONLD[node.name]}`;
    }
  }
  const body = serializeJsonLd(data);
  const hash = jsonLdCspHash(body);
  return html
    .replace(match[0], `<script type="application/ld+json">\n${body}\n  </script>`)
    .replace(/sha256-[A-Za-z0-9+/=]+/, `sha256-${hash}`);
}

export function applyHtmlSeo(html, origin, pagePath) {
  const canonical = `${origin}${pagePath === '/' ? '/' : pagePath}`;
  const image = `${origin}/assets/og-sriiverseai.jpg`;
  let next = html;
  next = upsertTag(next, /<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${canonical}" />`);
  if (pagePath === '/') {
    next = next.replace(
      /<meta property="og:image" content="[^"]*"\s*\/>/,
      `<meta property="og:image" content="${image}" />`,
    );
    next = next.replace(
      /<meta name="twitter:image" content="[^"]*"\s*\/>/,
      `<meta name="twitter:image" content="${image}" />`,
    );
    next = upsertTag(next, /<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${canonical}" />`);
    return applyJsonLd(next, origin);
  }
  if (next.includes('property="og:url"')) {
    return next
      .replace(/<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${canonical}" />`)
      .replace(/<meta property="og:image" content="[^"]*"\s*\/>/, `<meta property="og:image" content="${image}" />`)
      .replace(/<meta name="twitter:image" content="[^"]*"\s*\/>/, `<meta name="twitter:image" content="${image}" />`);
  }
  const title = (next.match(/<title>([^<]*)<\/title>/) || [])[1] || 'SRIIVERSEAI';
  const description = (next.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  const block = [
    `<meta property="og:type" content="article" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${canonical}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="SRIIVERSEAI workbench homepage for Sudhanshu Sinha" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ].join('\n  ');
  return next.replace('<link rel="stylesheet"', `${block}\n  <link rel="stylesheet"`);
}

export function applyPublicSeo(outDir, origin) {
  writeFileSync(join(outDir, 'sitemap.xml'), sitemapXml(origin));
  writeFileSync(join(outDir, 'robots.txt'), robotsTxt(origin));
  for (const [rel, pagePath] of Object.entries(PROJECT_PAGES)) {
    const abs = join(outDir, rel);
    writeFileSync(abs, applyHtmlSeo(readFileSync(abs, 'utf8'), origin, pagePath));
  }
}

export function pagePathFor(rel) {
  return PROJECT_PAGES[rel] || '';
}
