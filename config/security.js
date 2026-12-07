'use strict';

function getJwtSecret(value = process.env.JWT_SECRET) {
  const secret = String(value || '').trim();
  if (secret.length < 32) {
    throw new Error('JWT_SECRET is required and must contain at least 32 characters.');
  }
  return secret;
}

function normalizeOrigin(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function getAllowedOrigins({ clientUrl, renderExternalUrl, isProduction = false } = {}) {
  const configured = `${clientUrl || ''},${renderExternalUrl || ''}`
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  const origins = new Set(configured);
  if (!isProduction) {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
  }
  return origins;
}

module.exports = { getJwtSecret, normalizeOrigin, getAllowedOrigins };
