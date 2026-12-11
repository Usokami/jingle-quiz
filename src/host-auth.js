'use strict';
// Optional host password (HOST_PASSWORD). When set, creating a game requires it.
// Wrong attempts are limited per IP so the password can't be brute-forced.
const crypto = require('crypto');
const { HOST_PASSWORD, AUTH_MAX_FAILURES, AUTH_WINDOW_MS } = require('./config');

const MAX_TRACKED_IPS = 1000;

const sha256 = text => crypto.createHash('sha256').update(text).digest();
const expectedDigest = HOST_PASSWORD ? sha256(HOST_PASSWORD) : null;
const failuresByIp = new Map();   // ip -> timestamps of recent wrong attempts

const isPasswordRequired = () => expectedDigest !== null;

function recentFailures(ip, now) {
  return (failuresByIp.get(ip) || []).filter(at => now - at < AUTH_WINDOW_MS);
}

function forgetStaleIps(now) {
  if (failuresByIp.size <= MAX_TRACKED_IPS) return;
  for (const ip of failuresByIp.keys()) if (!recentFailures(ip, now).length) failuresByIp.delete(ip);
}

// Returns null when the host may proceed, otherwise the message to show them.
function checkHostPassword(attempt, ip) {
  if (!isPasswordRequired()) return null;

  const now = Date.now();
  const failures = recentFailures(ip, now);
  if (failures.length >= AUTH_MAX_FAILURES) return 'Too many wrong attempts — wait a minute and try again';

  // Compare fixed-length digests in constant time so response timing reveals nothing.
  const given = sha256(typeof attempt === 'string' ? attempt : '');
  if (crypto.timingSafeEqual(given, expectedDigest)) { failuresByIp.delete(ip); return null; }

  failures.push(now);
  failuresByIp.set(ip, failures);
  forgetStaleIps(now);
  return 'Wrong host password';
}

module.exports = { isPasswordRequired, checkHostPassword };
