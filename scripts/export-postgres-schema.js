'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// Read the project's private .env without logging its contents.
try {
  const envText = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
  for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['\"]|['\"]$/g, '');
  }
} catch {}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is required. Set it in your private local environment; it will not be printed.');
  process.exit(1);
}
const requestedOutput = process.argv.slice(2).find(arg => arg !== '--force');
const outputPath = path.resolve(requestedOutput || path.join(__dirname, '..', 'db', 'schema.snapshot.sql'));
if (fs.existsSync(outputPath) && !process.argv.includes('--force')) {
  console.error(`Refusing to overwrite ${path.relative(process.cwd(), outputPath)}. Pass --force to replace it.`);
  process.exit(1);
}
let parsed;
try { parsed = new URL(connectionString); }
catch { console.error('DATABASE_URL is not a valid PostgreSQL connection URL.'); process.exit(1); }
if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
  console.error('DATABASE_URL must use the postgres:// or postgresql:// scheme.');
  process.exit(1);
}
const env = {
  ...process.env,
  PGHOST: parsed.hostname,
  PGPORT: parsed.port || '5432',
  PGUSER: decodeURIComponent(parsed.username),
  PGPASSWORD: decodeURIComponent(parsed.password),
  PGDATABASE: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
  PGCONNECT_TIMEOUT: '10'
};
for (const [key, value] of parsed.searchParams) {
  if (key === 'sslmode') env.PGSSLMODE = value;
  if (key === 'sslrootcert') env.PGSSLROOTCERT = value;
}
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
const stream = fs.createWriteStream(outputPath, { flags: 'w', mode: 0o600 });
const child = spawn('pg_dump', ['--schema-only', '--no-owner', '--no-privileges', '--schema=public'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
child.stdout.pipe(stream);
child.stderr.on('data', chunk => { stderr += chunk.toString(); });
child.on('error', () => {
  stream.destroy();
  try { fs.unlinkSync(outputPath); } catch {}
  console.error('Could not start pg_dump. Install PostgreSQL client tools and ensure pg_dump is on PATH.');
  process.exitCode = 1;
});
child.on('close', code => {
  if (code !== 0) {
    stream.destroy();
    try { fs.unlinkSync(outputPath); } catch {}
    console.error(`pg_dump failed with exit code ${code}. Check private connection settings and database permissions. ${stderr.slice(0, 1200)}`);
    process.exitCode = 1;
    return;
  }
  stream.end(() => console.log(`PostgreSQL schema snapshot exported to ${path.relative(process.cwd(), outputPath)} (schema only; no application data).`));
});
