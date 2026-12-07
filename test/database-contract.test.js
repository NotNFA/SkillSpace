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

test('all 30 required PostgreSQL tables include shared rate-limit storage', () => {
  const source = fs.readFileSync(path.join(root, 'db/postgres.js'), 'utf8');
  const block = source.match(/const REQUIRED_TABLES = Object\.freeze\(\[([\s\S]*?)\]\);/);
  assert.ok(block, 'REQUIRED_TABLES declaration exists');
  const tables = [...block[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.equal(tables.length, 30);
  assert.ok(tables.includes('api_rate_limits'));
  assert.ok(tables.includes('meeting_history_hidden'));
  assert.ok(tables.includes('zoom_user_connections'));
});


test('meeting history visibility migration is additive and account-scoped', () => {
  const migration = fs.readFileSync(path.join(root, 'db/20261207_meeting_history_visibility.sql'), 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS meeting_history_hidden/i);
  assert.match(migration, /PRIMARY KEY \(meeting_id, user_id\)/i);
  assert.match(migration, /REFERENCES meetings\(id\)/i);
  assert.match(migration, /REFERENCES users\(id\)/i);
  assert.doesNotMatch(migration, /\b(DROP|TRUNCATE|DELETE FROM)\b/i);
});


test('per-user Zoom OAuth and meeting settings migration is additive and encrypted-token ready', () => {
  const migration = fs.readFileSync(path.join(root, 'db/20261207_zoom_per_user_oauth_and_meeting_settings.sql'), 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS zoom_user_connections/i);
  assert.match(migration, /access_token_encrypted\s+TEXT NOT NULL/i);
  assert.match(migration, /refresh_token_encrypted\s+TEXT NOT NULL/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS join_before_host/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS waiting_room/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS meeting_settings_applied/i);
  assert.doesNotMatch(migration, /\b(DROP|TRUNCATE|DELETE FROM)\b/i);
});


test('meeting API keeps host and participant links role-separated and gates participant access on host settings', () => {
  const routes = fs.readFileSync(path.join(root, 'routes/meetings.routes.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(routes, /Number\(meeting\.requester_id\) === Number\(userId\).*delete safe\.join_url/s);
  assert.match(routes, /meeting_settings_applied/);
  assert.match(routes, /join_before_host:!requireHostFirst/);
  assert.match(routes, /waiting_room:waitingRoom/);
  assert.match(routes, /Only the original requester can configure and start this meeting/);
  assert.match(server, /No Zoom URLs are broadcast in realtime payloads/);
  assert.doesNotMatch(server.slice(server.indexOf('function emitMeeting'), server.indexOf('app.disable')), /join_url|host_start_url/);
});
