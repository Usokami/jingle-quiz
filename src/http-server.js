'use strict';
// HTTP layer: static files from /public, page shortcuts (/host, /play) and a few small API endpoints (JSON, plus the join QR code).
const http = require('http');
const { PORT, PAGE_ROUTES, MIME_TYPES } = require('./config');
const { lanAddresses } = require('./network');
const { isPasswordRequired } = require('./host-auth');
const { joinQrSvg } = require('./qr');
const { serveStaticFile } = require('./static-files');

const API_ROUTES = {
  '/api/info': () => ({ port: PORT, lan: lanAddresses() }),
  '/api/host': () => ({ passwordRequired: isPasswordRequired() }),   // lets the host page show its password box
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

function handleRequest(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }
  const [urlPath, query = ''] = req.url.split('?');
  if (urlPath === '/api/qr') return respondWithQr(res, query);
  const api = Object.hasOwn(API_ROUTES, urlPath) && API_ROUTES[urlPath];
  if (api) return respondWithJson(res, api());
  serveStaticFile(req, res, PAGE_ROUTES[urlPath] || urlPath);
}

function createHttpServer() {
  return http.createServer((req, res) => {
    try { handleRequest(req, res); }
    catch (error) {                           // one bad request must never take down every live game
      console.error('HTTP request failed:', req.method, req.url, error.message);
      if (!res.headersSent) respondWithText(res, 500, 'Server error');
      else res.end();
    }
  });
}

module.exports = { createHttpServer };
