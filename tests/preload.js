'use strict';
// Test-only. Loaded with `node -r tests/preload.js server.js` before the server's own modules, so a test can shorten
// a timing constant (e.g. the host-password lockout window) without the production code having an env var for it.
//   CFG_OVERRIDES='{"AUTH_WINDOW_MS":800}'   TEST_SERVER_ROOT=<folder that holds src/>
const path = require('path');

const overrides = JSON.parse(process.env.CFG_OVERRIDES || '{}');
Object.assign(require(path.join(process.env.TEST_SERVER_ROOT, 'src', 'config')), overrides);
