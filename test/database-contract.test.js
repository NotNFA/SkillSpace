'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('shared rate-limit migration is additive and matches the runtime SQL contract', () => {
  const migration = fs.readFileSync(path.join(root, 'db/20261207_shared_rate_limits.sql'), 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS api_rate_limits/i);
  assert.match(migration, /bucket_key\s+TEXT PRIMARY KEY/i);
  assert.match(migration, /hit_count\s+INTEGER NOT NULL/i);
  assert.match(migration, /reset_at\s+TIMESTAMPTZ NOT NULL/i);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS/i);
  assert.doesNotMatch(migration, /\b(DROP|TRUNCATE|DELETE FROM)\b/i);
});

test('legacy SQLite schema is clearly marked as reference-only', () => {
  const schema = fs.readFileSync(path.join(root, 'schema.sqlite.reference.sql'), 'utf8');
  assert.match(schema, /LEGACY SQLITE REFERENCE ONLY/);
  assert.equal(fs.existsSync(path.join(root, 'schema.sql')), false);
});

test('all 28 required PostgreSQL tables include shared rate-limit storage', () => {
  const source = fs.readFileSync(path.join(root, 'db/postgres.js'), 'utf8');
  const block = source.match(/const REQUIRED_TABLES = Object\.freeze\(\[([\s\S]*?)\]\);/);
  assert.ok(block, 'REQUIRED_TABLES declaration exists');
  const tables = [...block[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.equal(tables.length, 28);
  assert.ok(tables.includes('api_rate_limits'));
});
