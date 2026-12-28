/**
 * Production origin is not verified.
 * A documented placeholder domain must not be published in canonical,
 * Open Graph, sitemap, or JSON-LD until the live domain is confirmed.
 *
 * Set SITE_ORIGIN to the verified https origin at deploy time, for example:
 *   export SITE_ORIGIN=https://www.example.com
 */
export const SITE_ORIGIN = '';
export const SITE_ORIGIN_VERIFIED = false;

export function absoluteUrl(path = '/') {
  if (!SITE_ORIGIN_VERIFIED || !SITE_ORIGIN) return '';
  const origin = SITE_ORIGIN.replace(/\/$/, '');
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${origin}${suffix}`;
}
