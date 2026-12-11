'use strict';
// HTTP layer: static files from /public, page shortcuts (/host, /play) and two small JSON endpoints.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { PORT, PUBLIC_DIR, PAGE_ROUTES, MIME_TYPES } = require('./config');
const { lanAddresses } = require('./network');
const { isPasswordRequired } = require('./host-auth');
const { publicConfig: rushPublicConfig } = require('../games/rush');

const API_ROUTES = {
  '/api/info': () => ({ port: PORT, lan: lanAddresses() }),
  '/api/host': () => ({ passwordRequired: isPasswordRequired() }),   // lets the host page show its password box
  '/api/rush': rushPublicConfig,
};

function respondWithText(res, status, text) {
  res.writeHead(status);
  res.end(text);
}

function respondWithJson(res, body) {
  res.writeHead(200, { 'Content-Type': MIME_TYPES['.json'] });
  res.end(JSON.stringify(body));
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
    const urlPath = req.url.split('?')[0];
    const api = Object.hasOwn(API_ROUTES, urlPath) && API_ROUTES[urlPath];
    if (api) return respondWithJson(res, api());
    serveStaticFile(res, PAGE_ROUTES[urlPath] || urlPath);
  });
}

module.exports = { createHttpServer };
