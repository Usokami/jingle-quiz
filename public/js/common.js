// Shared client helpers for computerScience-event. Loaded first by every page.
//
// Sections: constants · game-module registry · DOM helpers · network · countdown · themes · snowfall

// ===== Constants =====
const SYMBOLS = ['▲', '◆', '●', '■'];   // answer shapes, matching the colour classes .c0–.c3

// ===== Game-module registry =====
// A game's screens live in their own script (e.g. price-host.js / price-player.js), which calls
// registerGame({ init(ctx), onMsg(m) }). A page runs dispatchGame(message) before its own handlers:
// a module's onMsg returns true to consume the message, false to let the page see it too.
const GAME_MODULES = [];
const registerGame = module => GAME_MODULES.push(module);
const initGames = context => GAME_MODULES.forEach(g => g.init && g.init(context));
const dispatchGame = message => GAME_MODULES.some(g => g.onMsg && g.onMsg(message));

// ===== DOM helpers =====
const $ = selector => document.querySelector(selector);

// Shows the .screen with this id and hides every other screen.
function show(screenId) {
  document.querySelectorAll('.screen').forEach(screen => { screen.hidden = screen.id !== screenId; });
}

// Tiny element builder: el('div', { class: 'x', onclick: fn }, child, 'text', ...)
function el(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === 'class') element.className = value;
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else element.setAttribute(name, value);
  }
  for (const child of children) if (child != null) element.append(child);
  return element;
}

// Shows a picture, or hides the <img> when there is none. A broken link just hides it, so the text stays readable.
// A new picture stays invisible until it has arrived, so the previous round's one is never shown under a new question.
function setPicture(img, url) {
  img.onerror = () => { img.style.visibility = 'hidden'; };
  img.onload = () => { img.style.visibility = ''; };
  img.style.visibility = url && img.getAttribute('src') !== url ? 'hidden' : '';
  img.hidden = !url;
  if (url) img.src = url; else img.removeAttribute('src');
}

// A decorative picture from public/img/ui/ (Fluent Emoji, MIT licence: see the LICENSE file there).
const uiIcon = (name, className) => el('img', { class: className, src: `/img/ui/${name}.png`, alt: '' });

// Downloads a picture into the browser's cache before the screen that shows it (the server's "preload" message).
const preloaded = new Image();
const preloadPicture = url => { preloaded.src = url; };

// ===== Charts =====
// Column chart ("how everyone answered"). rows: [{ label, sub?, symbol?, count, className?, highlight?, dim?, mark? }].
// Every column shows its count and share of `total` (default: the sum of the counts) above a bar whose height is relative
// to the tallest bar, with a coloured tile underneath holding the answer and a mark (✔ / ✖). The bars grow from zero.
function renderChart(container, rows, { total } = {}) {
  const whole = Math.max(1, total ?? rows.reduce((sum, row) => sum + row.count, 0));
  const tallest = Math.max(1, ...rows.map(row => row.count));
  container.style.gridTemplateColumns = `repeat(${rows.length}, minmax(0, 1fr))`;
  const columns = rows.map(row => {
    const fill = el('div', { class: 'chart-fill ' + (row.className || ''), style: 'height:0' });
    const element = el('div', { class: 'chart-col' + (row.highlight ? ' correct' : '') + (row.dim ? ' dim' : '') },
      el('div', { class: 'chart-value' }, el('b', {}, String(row.count)), el('small', {}, Math.round(row.count / whole * 100) + '%')),
      el('div', { class: 'chart-bar' }, fill),
      el('div', { class: 'chart-tile ' + (row.className || '') },
        row.symbol ? el('span', { class: 'sym' }, row.symbol) : null,
        el('span', { class: 'chart-label' }, row.label, row.sub ? el('small', {}, row.sub) : null),
        row.mark ? el('span', { class: 'chart-mark' }, row.mark) : null));
    return { element, fill, height: row.count / tallest * 100 };
  });
  container.replaceChildren(...columns.map(column => column.element));
  requestAnimationFrame(() => requestAnimationFrame(() => columns.forEach(column => { column.fill.style.height = column.height + '%'; })));
}

// ===== Network =====
const RECONNECT_DELAY_MS = 1000;

// WebSocket to the game server with automatic reconnect. onOpen runs on every (re)connect.
function connect(onOpen, onMessage) {
  let socket, stopped = false;
  const open = () => {
    socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    socket.onopen = onOpen;
    socket.onmessage = event => {
      try {
        const message = JSON.parse(event.data);
        if (message.t === 'preload') preloadPicture(message.url);     // the same for every page and game
        else onMessage(message);
      } catch (err) { console.error(err); }
    };
    socket.onclose = () => { if (!stopped) setTimeout(open, RECONNECT_DELAY_MS); };
  };
  open();
  return {
    // Returns true when the message went out, false when the connection is not open right now.
    send(message) {
      if (!socket || socket.readyState !== 1) return false;
      socket.send(JSON.stringify(message));
      return true;
    },
    stop() { stopped = true; socket && socket.close(); },
  };
}

// ===== Countdown =====
// Counts a seconds number down over `ms` (the host's question timer and "Next in …" banner). Returns a cancel function.
function runTimer(numberElement, ms) {
  let frame;
  const endsAt = performance.now() + ms;
  const tick = () => {
    const left = Math.max(0, endsAt - performance.now());
    numberElement.textContent = Math.ceil(left / 1000);
    if (left > 0) frame = requestAnimationFrame(tick);
  };
  tick();
  return () => cancelAnimationFrame(frame);
}

// Owns one countdown so it can be cancelled when the screen changes.
function createTimerController() {
  let cancelAnimation = () => {};
  return {
    stop() { cancelAnimation(); },
    run(numberElement, ms) { cancelAnimation = runTimer(numberElement, ms); },
  };
}

// ===== Themes =====
// Each game has its own look (public/css/themes.css), picked from the game kind the server reports.
// 'home' is the host's "choose a game" screen. setTheme() with no argument (or an unknown game) gives the plain default look.
const GAME_THEMES = { quiz: 'school', price: 'market', home: 'christmas' };
function setTheme(game) {
  const theme = GAME_THEMES[game];
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

// ===== Snowfall (decoration) =====
function startSnowfall() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = el('canvas', { id: 'snow' });
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  let flakes = [];

  const resize = () => {
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    flakes = Array.from({ length: Math.round(innerWidth / 12) }, () => ({
      x: Math.random() * canvas.width, y: Math.random() * canvas.height,
      radius: Math.random() * 2.5 + .8, speed: Math.random() * .6 + .3, drift: Math.random() * Math.PI * 2,
    }));
  };
  addEventListener('resize', resize);
  resize();

  const draw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    for (const flake of flakes) {
      flake.y += flake.speed;
      flake.drift += .01;
      flake.x += Math.sin(flake.drift) * .4;
      if (flake.y > canvas.height) { flake.y = -5; flake.x = Math.random() * canvas.width; }
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.radius, 0, 7);
      ctx.fill();
    }
    requestAnimationFrame(draw);
  };
  draw();
}
startSnowfall();
