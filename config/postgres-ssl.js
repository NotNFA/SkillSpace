'use strict';

function parsePostgresUrl(connectionString) {
  try {
    const parsed = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getPostgresHost(connectionString) {
  const parsed = parsePostgresUrl(connectionString);
  return parsed ? parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '') : '';
}

function isLocalPostgresUrl(connectionString) {
  return ['localhost', '127.0.0.1', '::1'].includes(getPostgresHost(connectionString));
}

function getPostgresSslOptions({ connectionString, sslMode = process.env.PGSSLMODE, rootCertificate = null } = {}) {
  const parsed = parsePostgresUrl(connectionString);
  const local = isLocalPostgresUrl(connectionString);
  const urlSslMode = parsed?.searchParams.get('sslmode') || '';
  const requestedMode = String(urlSslMode || sslMode || '').toLowerCase();
  if (local) return false;
  if (requestedMode === 'disable') {
    throw new Error('PGSSLMODE=disable is permitted only for a local PostgreSQL connection.');
  }
  return { rejectUnauthorized: true, ...(rootCertificate ? { ca: rootCertificate } : {}) };
}

function sanitizePostgresConnectionString(connectionString) {
  const parsed = parsePostgresUrl(connectionString);
  if (!parsed) throw new Error('DATABASE_URL must use postgres:// or postgresql://.');
  // node-postgres lets sslmode in the URL override the explicit SSL object.
  // Remove those URL parameters so strict certificate verification cannot be downgraded.
  parsed.searchParams.delete('sslmode');
  parsed.searchParams.delete('sslrootcert');
  return parsed.toString();
}

module.exports = { isLocalPostgresUrl, getPostgresSslOptions, sanitizePostgresConnectionString };
