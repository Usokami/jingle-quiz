'use strict';
// Outgoing WebSocket messages. Every message is a JSON object with a type field `t`.

const OPEN = 1;   // WebSocket.OPEN

function send(socket, message) {
  if (socket && socket.readyState === OPEN) socket.send(JSON.stringify(message));
}

// `code` (optional) tells the client which form field to blame: 'pin' or 'name'.
function sendError(socket, msg, code) {
  send(socket, { t: 'error', msg, code });
}

module.exports = { send, sendError };
