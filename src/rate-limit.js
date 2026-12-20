'use strict';
// Small abuse-protection helpers for the WebSocket layer.

// Token bucket: allows a short burst, then `perSecond` sustained. take() returns false when the bucket is empty.
function createTokenBucket(perSecond, burst) {
  let tokens = burst;
  let last = Date.now();
  return {
    take() {
      const now = Date.now();
      tokens = Math.min(burst, tokens + (now - last) / 1000 * perSecond);
      last = now;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}

// Remembers which DIFFERENT wrong PINs each IP has tried lately. An IP that has tried `maxDistinct` of them within
// `windowMs` is locked until the oldest guess ages out. Repeating the same wrong PIN (phones reconnecting to a game
// that no longer exists) costs nothing; walking through PINs to find a live game does.
function createWrongPinLimiter({ maxDistinct, windowMs, maxTrackedIps = 1000 }) {
  const triesByIp = new Map();   // ip -> Map(pin -> time of the latest try)

  function recentTries(ip, now) {
    const tries = triesByIp.get(ip);
    if (!tries) return null;
    for (const [pin, at] of tries) if (now - at >= windowMs) tries.delete(pin);
    if (!tries.size) { triesByIp.delete(ip); return null; }
    return tries;
  }

  return {
    isLocked(ip) {
      const tries = recentTries(ip, Date.now());
      return tries !== null && tries.size >= maxDistinct;
    },
    recordWrongPin(ip, pin) {
      const now = Date.now();
      let tries = recentTries(ip, now);
      if (!tries) { tries = new Map(); triesByIp.set(ip, tries); }
      tries.set(String(pin).slice(0, 20), now);
      if (triesByIp.size > maxTrackedIps) for (const other of [...triesByIp.keys()]) recentTries(other, now);
    },
  };
}

module.exports = { createTokenBucket, createWrongPinLimiter };
