'use strict';
// QR codes for the "scan to join" screen. Generated here so it works on a LAN with no internet.
const qrcode = require('qrcode-generator');
const { QR_CACHE_ENTRIES, QR_BURST, QR_BUILDS_PER_SECOND } = require('./config');
const { createTokenBucket } = require('./rate-limit');

const MAX_TEXT_LENGTH = 300;
const IS_WEB_ADDRESS = /^https?:\/\//i;

// Only web addresses are encoded; returns null for anything else.
function joinQrSvg(text) {
  if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH || !IS_WEB_ADDRESS.test(text)) return null;
  const qr = qrcode(0, 'M');                    // auto-size, medium error correction
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
}

// Building a QR code costs 1-3 ms of the one thread that also runs every game, so /api/qr can be used to slow the whole
// server down by asking for many different texts. Repeats come from a small cache (free); each IP may build only a few new
// codes per second. Returns { svg }, or { error: 400 | 429 }.
const cache = new Map();                      // text -> svg, oldest first
const buildAllowances = new Map();            // ip -> token bucket
const MAX_TRACKED_IPS = 1000;

function joinQrSvgFor(text, ip) {
  if (typeof text !== 'string') return { error: 400 };
  const cached = cache.get(text);
  if (cached) return { svg: cached };

  let allowance = buildAllowances.get(ip);
  if (!allowance) {
    if (buildAllowances.size >= MAX_TRACKED_IPS) buildAllowances.clear();
    allowance = createTokenBucket(QR_BUILDS_PER_SECOND, QR_BURST);
    buildAllowances.set(ip, allowance);
  }
  if (!allowance.take()) return { error: 429 };

  const svg = joinQrSvg(text);
  if (!svg) return { error: 400 };
  cache.set(text, svg);
  if (cache.size > QR_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
  return { svg };
}

module.exports = { joinQrSvg, joinQrSvgFor };
