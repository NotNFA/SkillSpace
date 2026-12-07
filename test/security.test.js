'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getJwtSecret, normalizeOrigin, getAllowedOrigins } = require('../config/security');
const { createRateLimiter, createCorsMiddleware, securityHeaders } = require('../middleware/security');

test('JWT secret rejects missing, whitespace-only and short values', () => {
  assert.throws(() => getJwtSecret(''), /at least 32 characters/);
  assert.throws(() => getJwtSecret('   '), /at least 32 characters/);
  assert.throws(() => getJwtSecret('short'), /at least 32 characters/);
});

test('JWT secret trims and returns a strong configured value', () => {
  const secret = 'x'.repeat(40);
  assert.equal(getJwtSecret(`  ${secret}  `), secret);
});

test('origin normalization accepts only HTTP and HTTPS origins', () => {
  assert.equal(normalizeOrigin(' https://example.com/path?q=1 '), 'https://example.com');
  assert.equal(normalizeOrigin('ftp://example.com'), '');
  assert.equal(normalizeOrigin('not a url'), '');
});

test('production origin allowlist contains configured origins only', () => {
  const origins = getAllowedOrigins({
    clientUrl: 'https://app.example.com/path, https://admin.example.com',
    renderExternalUrl: 'https://service.onrender.com',
    isProduction: true
  });
  assert.deepEqual([...origins].sort(), ['https://admin.example.com', 'https://app.example.com', 'https://service.onrender.com']);
  assert.equal(origins.has('http://localhost:3000'), false);
});

test('development origin allowlist includes local app origins', () => {
  const origins = getAllowedOrigins({ isProduction: false });
  assert.equal(origins.has('http://localhost:3000'), true);
  assert.equal(origins.has('http://127.0.0.1:3000'), true);
});

test('auth rate limiter allows the configured number then returns 429', () => {
  const limiter = createRateLimiter({ max: 2, windowMs: 60_000, keyGenerator: () => 'test-client' });
  const makeResponse = () => ({
    headers: {}, statusCode: 200, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  });
  let nextCalls = 0;
  const req = { ip: '127.0.0.1' };
  const first = makeResponse(); limiter(req, first, () => nextCalls++);
  const second = makeResponse(); limiter(req, second, () => nextCalls++);
  const third = makeResponse(); limiter(req, third, () => nextCalls++);
  assert.equal(nextCalls, 2);
  assert.equal(third.statusCode, 429);
  assert.ok(Number(third.headers['Retry-After']) >= 1);
});

test('CORS middleware allows configured origins and rejects unknown origins', () => {
  const middleware = createCorsMiddleware(new Set(['https://app.example.com']));
  const allowedRes = {
    headers: {}, setHeader(k, v) { this.headers[k] = v; },
    sendStatus(code) { this.statusCode = code; }, status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; }
  };
  let nextCalls = 0;
  middleware({ headers: { origin: 'https://app.example.com' }, method: 'GET' }, allowedRes, () => nextCalls++);
  assert.equal(allowedRes.headers['Access-Control-Allow-Origin'], 'https://app.example.com');
  assert.equal(nextCalls, 1);

  const rejectedRes = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
  middleware({ headers: { origin: 'https://attacker.example' }, method: 'GET' }, rejectedRes, () => nextCalls++);
  assert.equal(rejectedRes.statusCode, 403);
  assert.equal(nextCalls, 1);
});

test('security headers are set without exposing framework identity', () => {
  const headers = {};
  let nextCalls = 0;
  securityHeaders({ secure: true, headers: {} }, { setHeader(k, v) { headers[k] = v; } }, () => nextCalls++);
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.match(headers['Strict-Transport-Security'], /max-age=/);
  assert.equal(nextCalls, 1);
});

test('PostgreSQL shared rate limiter enforces a shared counter and fails closed', async () => {
  const { createPostgresRateLimiter } = require('../middleware/security');
  let count = 0;
  const pg = { async query(sql, values) {
    if (sql.startsWith('DELETE')) return { rows: [], rowCount: 0 };
    count += 1;
    return { rows: [{ hit_count: count, reset_at_ms: Date.now() + 60_000 }] };
  } };
  const limiter = createPostgresRateLimiter({ pg, max: 1, secret: 's'.repeat(40), keyGenerator: () => 'same-client' });
  const response = () => ({ headers: {}, statusCode: 200, setHeader(k,v){this.headers[k]=v;}, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} });
  let nextCalls = 0;
  const first = response();
  await limiter({ ip: '127.0.0.1' }, first, () => nextCalls++);
  const second = response();
  await limiter({ ip: '127.0.0.1' }, second, () => nextCalls++);
  assert.equal(nextCalls, 1);
  assert.equal(second.statusCode, 429);
  assert.equal(second.headers['RateLimit-Limit'], '1');

  const unavailable = createPostgresRateLimiter({ pg: { query: async () => { throw new Error('offline'); } }, secret: 's'.repeat(40) });
  const failed = response();
  const originalError = console.error;
  console.error = () => {};
  try { await unavailable({ ip: '127.0.0.1' }, failed, () => nextCalls++); }
  finally { console.error = originalError; }
  assert.equal(failed.statusCode, 503);
  assert.equal(nextCalls, 1);
});

test('PostgreSQL TLS verifies certificates by default and permits explicit local disable', () => {
  const { getPostgresSslOptions, sanitizePostgresConnectionString } = require('../config/postgres-ssl');
  assert.deepEqual(getPostgresSslOptions({ connectionString: 'postgres://user:pass@db.example.com:5432/app' }), { rejectUnauthorized: true });
  assert.equal(getPostgresSslOptions({ connectionString: 'postgres://user:pass@localhost:5432/app' }), false);
  assert.throws(() => getPostgresSslOptions({ connectionString: 'postgres://user:pass@db.example.com:5432/app', sslMode: 'disable' }), /only for a local PostgreSQL connection/);
  assert.throws(() => getPostgresSslOptions({ connectionString: 'postgres://user:pass@db.example.com:5432/app?sslmode=disable' }), /only for a local PostgreSQL connection/);
  assert.deepEqual(getPostgresSslOptions({ connectionString: 'postgres://user:pass@db.example.com:5432/app', rootCertificate: 'test-ca' }), { rejectUnauthorized: true, ca: 'test-ca' });
  const sanitized = new URL(sanitizePostgresConnectionString('postgres://user:pass@db.example.com:5432/app?sslmode=require&sslrootcert=%2Ftmp%2Fca.pem&application_name=skillspace'));
  assert.equal(sanitized.searchParams.has('sslmode'), false);
  assert.equal(sanitized.searchParams.has('sslrootcert'), false);
  assert.equal(sanitized.searchParams.get('application_name'), 'skillspace');
});
