'use strict';
// HTTP layer: static files from /public, page shortcuts (/host, /play) and a few small API endpoints (JSON, plus the join QR code).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { PORT, PUBLIC_DIR, PAGE_ROUTES, MIME_TYPES } = require('./config');
const { lanAddresses } = require('./network');
const { isPasswordRequired } = require('./host-auth');
const { joinQrSvg } = require('./qr');
const { publicConfig: pricePublicConfig } = require('../games/price');

const API_ROUTES = {
  '/api/info': () => ({ port: PORT, lan: lanAddresses() }),
  '/api/host': () => ({ passwordRequired: isPasswordRequired() }),   // lets the host page show its password box
  '/api/price': pricePublicConfig,
};

function respondWithText(res, status, text) {
  res.writeHead(status);
  res.end(text);
}

function respondWithJson(res, body) {
  res.writeHead(200, { 'Content-Type': MIME_TYPES['.json'] });
  res.end(JSON.stringify(body));
}

function respondWithQr(res, query) {
  const svg = joinQrSvg(new URLSearchParams(query).get('text'));
  if (!svg) return respondWithText(res, 400, 'Bad request');
  res.writeHead(200, { 'Content-Type': MIME_TYPES['.svg'], 'Cache-Control': 'public, max-age=3600' });
  res.end(svg);
}

function serveStaticFile(res, urlPath) {
  let file;
  try { file = path.join(PUBLIC_DIR, path.normalize(decodeURIComponent(urlPath))); }
  catch { return respondWithText(res, 400, 'Bad request'); }
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return respondWithText(res, 404, 'Not found');   // path traversal guard

  fs.readFile(file, (err, data) => {
    if (err) return respondWithText(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

function createHttpServer() {
  return http.createServer((req, res) => {
    const [urlPath, query = ''] = req.url.split('?');
    if (urlPath === '/api/qr') return respondWithQr(res, query);
    const api = Object.hasOwn(API_ROUTES, urlPath) && API_ROUTES[urlPath];
    if (api) return respondWithJson(res, api());
    serveStaticFile(res, PAGE_ROUTES[urlPath] || urlPath);
  });
}

module.exports = { createHttpServer };
