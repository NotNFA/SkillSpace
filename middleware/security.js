'use strict';

const crypto = require('node:crypto');

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
}

function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 10, keyGenerator } = {}) {
  const buckets = new Map();
  const getKey = keyGenerator || (req => req.ip || req.socket?.remoteAddress || 'unknown');

  return function rateLimit(req, res, next) {
    const now = Date.now();
    const key = String(getKey(req));
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    // Opportunistically remove expired keys so the map does not grow forever.
    if (buckets.size > 1000) {
      for (const [storedKey, storedBucket] of buckets) {
        if (storedBucket.resetAt <= now) buckets.delete(storedKey);
      }
    }

    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({ error: 'Too many attempts. Please wait before trying again.' });
    }
    return next();
  };
}


function createPostgresRateLimiter({ pg, windowMs = 15 * 60 * 1000, max = 10, namespace = 'auth', secret, keyGenerator } = {}) {
  if (!pg || typeof pg.query !== 'function') throw new TypeError('A PostgreSQL query client is required.');
  if (!secret || String(secret).length < 32) throw new TypeError('A strong secret is required to hash rate-limit client keys.');
  const getKey = keyGenerator || (req => req.ip || req.socket?.remoteAddress || 'unknown');
  return async function postgresRateLimit(req, res, next) {
    try {
      const rawKey = `${namespace}:${String(getKey(req))}`;
      const bucketKey = crypto.createHmac('sha256', String(secret)).update(rawKey).digest('hex');
      const result = await pg.query(
        `INSERT INTO api_rate_limits(bucket_key, hit_count, reset_at)
         VALUES($1, 1, NOW() + ($2::bigint * INTERVAL '1 millisecond'))
         ON CONFLICT(bucket_key) DO UPDATE SET
           hit_count = CASE WHEN api_rate_limits.reset_at <= NOW() THEN 1 ELSE api_rate_limits.hit_count + 1 END,
           reset_at = CASE WHEN api_rate_limits.reset_at <= NOW() THEN EXCLUDED.reset_at ELSE api_rate_limits.reset_at END,
           updated_at = NOW()
         RETURNING hit_count, EXTRACT(EPOCH FROM reset_at) * 1000 AS reset_at_ms`,
        [bucketKey, windowMs]
      );
      const row = result.rows[0];
      const count = Number(row.hit_count);
      const resetAt = Number(row.reset_at_ms);
      const remaining = Math.max(0, max - count);
      res.setHeader('RateLimit-Limit', String(max));
      res.setHeader('RateLimit-Remaining', String(remaining));
      res.setHeader('RateLimit-Reset', String(Math.ceil(resetAt / 1000)));
      if (count > max) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))));
        return res.status(429).json({ error: 'Too many attempts. Please wait before trying again.' });
      }
      if (count === 1) pg.query("DELETE FROM api_rate_limits WHERE reset_at < NOW() - INTERVAL '1 day'").catch(() => {});
      return next();
    } catch (error) {
      // Fail closed: the protected auth endpoint must not silently lose its abuse controls.
      console.error('[security] Shared rate-limit storage is unavailable.');
      return res.status(503).json({ error: 'Authentication service is temporarily unavailable. Please try again.' });
    }
  };
}

function createCorsMiddleware(allowedOrigins) {
  const allowed = allowedOrigins instanceof Set ? allowedOrigins : new Set();
  return function corsPolicy(req, res, next) {
    const origin = req.headers.origin;
    if (origin) {
      if (!allowed.has(origin)) {
        if (req.method === 'OPTIONS') return res.status(403).json({ error: 'Origin not allowed.' });
        return res.status(403).json({ error: 'Origin not allowed.' });
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  };
}

module.exports = { securityHeaders, createRateLimiter, createPostgresRateLimiter, createCorsMiddleware };
