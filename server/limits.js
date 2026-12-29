export const DEFAULT_LIMITS = {
  maxBodyBytes: 256 * 1024,
  maxMessageChars: 8000,
  requestTimeoutMs: 12_000,
  maxConcurrent: 2,
  chat: { limit: 30, windowMs: 5 * 60 * 1000 },
  chatIp: { limit: 60, windowMs: 5 * 60 * 1000 },
  pair: { limit: 8, windowMs: 60 * 60 * 1000 },
};

export function createLimiter({ limit, windowMs }) {
  const hits = new Map();
  return {
    check(key, now) {
      const recent = (hits.get(key) || []).filter((stamp) => now - stamp < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > 10_000) {
        for (const [id, stamps] of hits) {
          if (stamps.every((stamp) => now - stamp >= windowMs)) hits.delete(id);
        }
      }
      return true;
    },
  };
}

export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const header = req.headers['x-forwarded-for'];
    if (typeof header === 'string' && header.length > 0 && header.length < 512) {
      const hop = header.split(',')[0].trim();
      if (hop && hop.length < 80 && !/[\r\n]/.test(hop)) return hop;
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}
