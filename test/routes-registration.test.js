'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const modules = [
  ['auth', require('../routes/auth.routes')],
  ['discovery', require('../routes/discovery.routes')],
  ['profiles', require('../routes/profiles.routes')],
  ['community', require('../routes/community.routes')],
  ['hirers', require('../routes/hirers.routes')],
  ['admin', require('../routes/admin.routes')],
  ['chat', require('../routes/chat.routes')],
  ['notifications', require('../routes/notifications.routes')],
  ['meetings', require('../routes/meetings.routes')],
  ['assurance', require('../routes/assurance.routes')],
  ['payments', require('../routes/payments.routes')]
];
function createHarness() {
  const registrations = [];
  const router = {};
  for (const method of ['get','post','put','patch','delete']) {
    router[method] = (route, ...handlers) => registrations.push({ method, route, handlers });
  }
  const auth = function auth() {};
  const adminOnly = function adminOnly() {};
  const express = { Router: () => router };
  const context = { express, auth, adminOnly, assuranceUpload: { single: () => function upload() {} } };
  const app = { use: value => assert.equal(value, router) };
  for (const [, register] of modules) register(app, context);
  return { registrations, auth, adminOnly };
}
test('all feature modules register the expected 82 API routes', () => {
  const { registrations } = createHarness();
  assert.equal(registrations.length, 82);
  const keys = new Set(registrations.map(r => `${r.method} ${r.route}`));
  for (const expected of [
    'post /api/auth/register','get /api/creators','put /api/creator-profile','post /api/community/posts',
    'post /api/chat/global','post /api/chat/dms/:id/messages','get /api/notifications',
    'post /api/meetings','post /api/account/history/meetings/clear','get /api/zoom/connection','post /api/zoom/connect','get /api/zoom/callback','delete /api/zoom/connection','post /api/meetings/:id/host-settings','patch /api/meetings/:id/accept','post /api/assurance/projects',
    'post /api/assurance/projects/:id/submissions','get /api/payments','post /api/payments/:id/proof',
    'get /api/admin/overview','post /api/reports'
  ]) assert.ok(keys.has(expected), `Missing ${expected}`);
});
test('all admin routes require authentication and admin allowlist middleware', () => {
  const { registrations, auth, adminOnly } = createHarness();
  const admin = registrations.filter(r => r.route.startsWith('/api/admin/'));
  assert.equal(admin.length, 13);
  for (const route of admin) {
    assert.equal(route.handlers[0], auth, `${route.method} ${route.route} missing auth`);
    assert.equal(route.handlers[1], adminOnly, `${route.method} ${route.route} missing adminOnly`);
  }
  const report = registrations.find(r => r.route === '/api/reports');
  assert.equal(report.handlers[0], auth);
  assert.notEqual(report.handlers[1], adminOnly);
});
test('chat, notifications, meetings, assurance and payments remain authenticated', () => {
  const { registrations, auth } = createHarness();
  const protectedPrefixes = ['/api/chat/','/api/notifications','/api/meeting','/api/meetings','/api/assurance/','/api/payments','/api/community/','/api/creator-profile','/api/client-profile','/api/hirers/'];
  for (const route of registrations.filter(r => protectedPrefixes.some(prefix => r.route.startsWith(prefix)) && r.route !== '/api/community/posts')) {
    assert.equal(route.handlers[0], auth, `${route.method} ${route.route} missing auth`);
  }
});
