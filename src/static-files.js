'use strict';
// Static files from /public. Each file is kept in memory (and re-read when it changes on disk, so editing a page and
// refreshing still works), sent with an ETag so a returning phone gets a tiny 304, and gzipped once if it is text.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { PUBLIC_DIR, MIME_TYPES } = require('./config');

const COMPRESSIBLE = /^(text\/|application\/(javascript|json)|image\/svg)/;
const MIN_COMPRESS_BYTES = 1024;
const MAX_CACHED_BYTES = 4 * 1024 * 1024;       // a bigger file is read afresh for each request
const IMAGE_MAX_AGE_SECONDS = 600;              // pictures rarely change; pages, scripts and styles are revalidated every time

const cache = new Map();                        // absolute path -> entry
const loading = new Map();                      // absolute path -> callbacks waiting for the same load (300 phones, one read)

function loadEntry(file, callback) {
  fs.stat(file, (statError, stats) => {
    if (statError || !stats.isFile()) return callback(null);
    const cached = cache.get(file);
    if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) return callback(cached);

    if (loading.has(file)) return loading.get(file).push(callback);
    const waiting = [callback];
    loading.set(file, waiting);
    fs.readFile(file, (readError, data) => {
      loading.delete(file);
      let entry = null;
      if (!readError) {
        const type = MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
        entry = {
          mtimeMs: stats.mtimeMs, size: stats.size, data, type,
          etag: `W/"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`,
          gzip: COMPRESSIBLE.test(type) && data.length >= MIN_COMPRESS_BYTES ? zlib.gzipSync(data, { level: 9 }) : null,
        };
        if (data.length <= MAX_CACHED_BYTES) cache.set(file, entry); else cache.delete(file);
      }
      for (const done of waiting) done(entry);
    });
  });
}

const etagMatches = (header, etag) =>
  typeof header === 'string' && header.split(',').some(tag => tag.trim() === etag || tag.trim() === '*');

function respond(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

// Serves PUBLIC_DIR + urlPath. Answers 400 for an unreadable address and 404 for anything missing or outside PUBLIC_DIR.
function serveStaticFile(req, res, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return respond(res, 400, 'Bad request'); }
  if (decoded.includes('\0')) return respond(res, 400, 'Bad request');   // a NUL byte makes the fs calls throw

  const file = path.join(PUBLIC_DIR, path.normalize(decoded));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return respond(res, 404, 'Not found');   // path traversal guard

  loadEntry(file, entry => {
    if (!entry) return respond(res, 404, 'Not found');
    const headers = {
      'Content-Type': entry.type,
      ETag: entry.etag,
      'Cache-Control': entry.type.startsWith('image/') ? `public, max-age=${IMAGE_MAX_AGE_SECONDS}` : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Accept-Encoding',
    };
    if (etagMatches(req.headers['if-none-match'], entry.etag)) { res.writeHead(304, headers); return res.end(); }

    const gzipped = entry.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const body = gzipped ? entry.gzip : entry.data;
    if (gzipped) headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  });
}

module.exports = { serveStaticFile };
