/**
 * Browser runtime keeps SITE_ORIGIN empty. The production build consumes
 * SITE_ORIGIN, defaulting to the verified alias https://sriiverseai.vercel.app.
 * Preview, localhost, and placeholder hosts must not appear in crawl metadata.
 */
export const SITE_ORIGIN = '';
export const SITE_ORIGIN_VERIFIED = false;

export function absoluteUrl(path = '/') {
  if (!SITE_ORIGIN_VERIFIED || !SITE_ORIGIN) return '';
  const origin = SITE_ORIGIN.replace(/\/$/, '');
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${origin}${suffix}`;
}
