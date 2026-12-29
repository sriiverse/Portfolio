/**
 * Shared URL allowlisting for the portfolio and assistant.
 * Treat every href, including model-generated links, as untrusted.
 */

const ALLOWED_HOSTS = new Set([
  'queryforge-sriiverse.netlify.app',
  'placement-pro.netlify.app',
  'repoai.sriiverseai.vercel.app',
  'github.com',
  'www.github.com',
  'linkedin.com',
  'www.linkedin.com',
]);

function currentOrigin() {
  try {
    if (typeof location !== 'undefined' && location.href) return location.href;
  } catch (e) { /* Node tests have no location */ }
  return 'https://invalid.invalid/';
}

export function safeUrl(url, options = {}) {
  const allowMailto = Boolean(options.allowMailto);
  try {
    const parsed = new URL(String(url || ''), options.base || currentOrigin());
    if (allowMailto && parsed.protocol === 'mailto:') return parsed.href;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    const origin = new URL(options.base || currentOrigin()).origin;
    if (parsed.origin === origin) return parsed.href;
    if (ALLOWED_HOSTS.has(parsed.hostname)) return parsed.href;
  } catch (e) { /* reject malformed URLs */ }
  return '';
}

export function safeHref(url, options = {}) {
  return safeUrl(url, options) || '#';
}

export function openSafe(url) {
  const href = safeUrl(url);
  if (!href) return false;
  window.open(href, '_blank', 'noopener,noreferrer');
  return true;
}
