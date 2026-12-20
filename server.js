'use strict';
// computerScience-event — entry point. A live multiplayer game server: static pages + WebSocket game logic.
//
//   src/       shared infrastructure (config, HTTP, WebSocket routing, rooms, registry)
//   games/     the playable games (quiz, price) — one file each, listed in games/index.js
//   public/    browser pages and scripts
const { PORT } = require('./src/config');
const { lanAddresses } = require('./src/network');
const { createHttpServer } = require('./src/http-server');
const { attachWebSocketServer } = require('./src/connection');
const { startSweeper } = require('./src/registry');
const { isPasswordRequired } = require('./src/host-auth');

function printStartupBanner() {
  console.log(`\n🎄 computerScience-event running`);
  console.log(`   Host:    http://localhost:${PORT}/host`);
  for (const ip of lanAddresses()) console.log(`   Players: http://${ip}:${PORT}`);
  console.log(isPasswordRequired()
    ? '   Host password: required'
    : '   Host password: NOT set — anyone who can reach /host can create games (set HOST_PASSWORD)');
  console.log('');
}

const server = createHttpServer();
attachWebSocketServer(server);
startSweeper();
server.listen(PORT, printStartupBanner);
