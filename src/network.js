'use strict';
const os = require('os');
const { TRUST_PROXY } = require('./config');

// IPv4 addresses other devices on the network can use to reach this machine.
function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter(iface => iface && iface.family === 'IPv4' && !iface.internal)
    .map(iface => iface.address);
}

// The connecting client's IP. Only trusts X-Forwarded-For when we know a proxy of ours sets it, and then
// uses the LAST entry (appended by our proxy) because earlier entries can be forged by the client.
function clientIp(request) {
  const forwarded = request.headers['x-forwarded-for'];
  if (TRUST_PROXY && forwarded) return String(forwarded).split(',').pop().trim();
  return request.socket.remoteAddress;
}

module.exports = { lanAddresses, clientIp };
