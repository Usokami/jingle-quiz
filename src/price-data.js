'use strict';
// Loading and validating the Guess the Price dataset (prices.json): an array of
// { name, imageUrl, actualPrice, time? } objects.
const fs = require('fs');
const { PRICE_DATA_PATH } = require('./config');

const LIMITS = { maxItems: 200, maxNameLength: 80, maxPrice: 1e9, minSeconds: 5, maxSeconds: 120 };

// A picture is a file served from /img/ (no "..") or an http(s) address.
const isImageUrl = url => typeof url === 'string' && !url.includes('..') && /^(\/img\/[\w\-./]+|https?:\/\/\S+)$/i.test(url);

function validateItem(raw, number, defaultSeconds) {
  if (!raw || typeof raw.name !== 'string' || !raw.name.trim()) throw new Error(`Item ${number}: missing "name"`);
  if (!isImageUrl(raw.imageUrl)) throw new Error(`Item ${number}: "imageUrl" must be a /img/... path or an http(s) address`);
  const actualPrice = Number(raw.actualPrice);
  if (!Number.isFinite(actualPrice) || actualPrice <= 0 || actualPrice > LIMITS.maxPrice)
    throw new Error(`Item ${number}: "actualPrice" must be a number above 0`);
  const time = Math.min(LIMITS.maxSeconds, Math.max(LIMITS.minSeconds, Number(raw.time) || defaultSeconds));
  return {
    name: raw.name.trim().slice(0, LIMITS.maxNameLength),
    imageUrl: raw.imageUrl,
    actualPrice: Math.round(actualPrice * 100) / 100,
    time,
  };
}

// Returns clean items or throws an Error whose message is shown to the host.
function validatePriceItems(raw, defaultSeconds) {
  if (!Array.isArray(raw) || !raw.length) throw new Error('prices.json must be a non-empty array of items');
  if (raw.length > LIMITS.maxItems) throw new Error(`At most ${LIMITS.maxItems} items`);
  return raw.map((item, index) => validateItem(item, index + 1, defaultSeconds));
}

function loadPriceItems(defaultSeconds) {
  return validatePriceItems(JSON.parse(fs.readFileSync(PRICE_DATA_PATH, 'utf8')), defaultSeconds);
}

module.exports = { validatePriceItems, loadPriceItems };
