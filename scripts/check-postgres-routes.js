'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const routeDir = path.join(root, 'routes');
const routeFiles = fs.readdirSync(routeDir).filter(name => name.endsWith('.routes.js'));
const sources = [server, ...routeFiles.map(name => fs.readFileSync(path.join(routeDir, name), 'utf8'))];
const combined = sources.join('\n');
const routeCount = (combined.match(/(?:app|router)\.(?:get|post|put|patch|delete)\(['"]\/api\//g) || []).length;
const expectedFiles = ['auth.routes.js','admin.routes.js','discovery.routes.js','profiles.routes.js','community.routes.js','chat.routes.js','notifications.routes.js','meetings.routes.js','assurance.routes.js','payments.routes.js','hirers.routes.js'];
const missingFiles = expectedFiles.filter(name => !routeFiles.includes(name));
if (missingFiles.length) throw new Error(`Missing feature route modules: ${missingFiles.join(', ')}`);
if (routeCount !== 82) throw new Error(`Expected exactly 82 API route registrations; found ${routeCount}.`);
const requiredPaths = [
'/api/auth/registration-config','/api/auth/register','/api/auth/login','/api/me','/api/account',
'/api/admin/overview','/api/admin/creators/:id/verification','/api/admin/users','/api/admin/users/:id','/api/admin/users/:id/ban','/api/reports','/api/admin/user-reports','/api/admin/user-reports/:id','/api/admin/projects','/api/admin/submissions','/api/admin/payments','/api/admin/meetings','/api/admin/support','/api/admin/system',
'/api/creators','/api/creators/:id','/api/creator-profile','/api/client-profile','/api/community/posts','/api/community/posts/:id','/api/community/posts/:id/messages','/api/community/my-posts','/api/hiring-requests',
'/api/chat/global','/api/chat/users','/api/chat/dm-invites','/api/chat/dm-invites/:id/:action','/api/chat/connect/:userId','/api/chat/dms','/api/chat/dms/:id/messages','/api/testimonials','/api/notifications','/api/notifications/read',
'/api/meeting-contacts','/api/meetings','/api/account/history/meetings/clear','/api/zoom/connection','/api/zoom/connect','/api/zoom/callback','/api/zoom/connection','/api/meetings/:id/host-start','/api/meetings/:id/host-settings','/api/meetings/:id/accept','/api/meetings/:id/reject','/api/meetings/:id/reschedule','/api/meetings/:id/approve-reschedule','/api/meetings/:id/cancel',
'/api/assurance/projects','/api/assurance/projects/:id','/api/assurance/projects/:id/agree','/api/assurance/projects/:id/submissions','/api/assurance/submissions/:submissionId','/api/assurance/submissions/:submissionId/download','/api/assurance/submissions/:submissionId/retry-validation','/api/assurance/projects/:id/milestones/:milestoneId/approve','/api/assurance/submissions/:submissionId/request-revision','/api/assurance/projects/:id/scope-check','/api/assurance/reputation/:creatorId','/api/assurance/projects/:id/feedback',
'/api/payments/method','/api/payments','/api/payments/:id/proof','/api/payments/:id/confirm','/api/payments/:id/dispute','/api/payments/:id/document','/api/hirers/:id'
];
const missingPaths = requiredPaths.filter(route => !combined.includes(`'${route}'`) && !combined.includes(`"${route}"`));
if (missingPaths.length) throw new Error(`Missing required API paths: ${missingPaths.join(', ')}`);
if (/\bdb\.(?:prepare|exec|transaction|pragma)\s*\(/.test(server) || /require\(['"]better-sqlite3['"]\)/.test(server) || /new Database\(/.test(server)) throw new Error('SQLite runtime operations remain in server.js.');
const pkg = require('../package.json');
if (pkg.dependencies?.['better-sqlite3']) throw new Error('better-sqlite3 remains in package.json.');
if (!server.includes('pg.checkRequiredTables()') || !server.includes('pg.checkGeneratedIdDefaults()')) throw new Error('Read-only PostgreSQL startup preflight is missing.');
for (const file of expectedFiles) { const modulePath = `./routes/${file.replace(/\.js$/, '')}`; if (!server.includes(`require('${modulePath}')`)) throw new Error(`Feature router is not mounted: ${file}`); }
console.log(`PASS: ${routeCount}/82 API route registrations found across server.js and ${routeFiles.length} feature modules.`);
console.log('PASS: Required API paths, PostgreSQL-only runtime and read-only startup preflight verified.');
