'use strict';
// QR codes for the "scan to join" screen. Generated here so it works on a LAN with no internet.
const qrcode = require('qrcode-generator');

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

module.exports = { joinQrSvg };
