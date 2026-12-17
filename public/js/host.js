// Host (projector) page: picks a game, shows the lobby, and renders each server message.
// Guess the Price's screens live in price-host.js and plug in through registerGame().
//
// Sections: configuration · state · network · setup screens · rendering helpers · message handlers

// ===== Configuration =====
const HOST_SESSION_KEY = 'jq:host';                       // sessionStorage: lets a refresh resume the game
const HOST_PASSWORD_KEY = 'jq:hostpw';                    // sessionStorage: remembered for this tab only
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1'];

const PODIUM_DISPLAY_ORDER = [1, 0, 2];                   // left to right: 2nd, 1st, 3rd place
const PODIUM_STEPS = [                                    // indexed by place (0 = winner)
  { height: 220, colorClass: 'c2', medal: '🥇' },
  { height: 160, colorClass: 'c3', medal: '🥈' },
  { height: 110, colorClass: 'c0', medal: '🥉' },
];
const PODIUM_STEP_DELAYS_S = [.6, 1.2, 0];                // reveal order: 3rd, then 2nd, then winner
const ROW_STAGGER_S = .08;
const ROW_STAGGER_MAX_S = 1;                              // long lists must not take ages to appear
const SCOREBOARD_COMPACT_ABOVE = 8;                       // more players than this: smaller rows in columns
const PODIUM_LIST_START_DELAY_S = 1.6;
const REVEAL_BAR_MAX_PERCENT = 75;
const REVEAL_BAR_MIN_PERCENT = 4;

// ===== State =====
const timers = createTimerController();
const countdownTimers = createTimerController();            // the countdown banner (everyone answered / next in ...)
const KEEP_COUNTDOWN_BANNER = new Set(['autoSkip', 'autoNext', 'answerCount', 'lobby']);   // any other message means the screen moved on

// ===== Network =====
let passwordRequired = false;       // the server has HOST_PASSWORD set
let hostUnlocked = false;           // the server accepted the password (or none is needed): game choices are visible
let socketOpen = false;

const connection = connect(onSocketOpen, onMessage);
initGames({ send: sendToServer, endGame: confirmAndEndGame });

// Every "create" request carries the host password (when one was typed); games don't need to know about it.
function sendToServer(message) {
  if (message.t === 'create') {
    $('#homeErr').textContent = '';
    const password = $('#hostPassword').value;
    if (password) message = { ...message, password };
  }
  connection.send(message);
}

function onSocketOpen() {
  socketOpen = true;
  resumeSavedGame();
  tryAutoUnlock();
}

function resumeSavedGame() {
  const saved = JSON.parse(sessionStorage.getItem(HOST_SESSION_KEY) || 'null');
  if (saved) sendToServer({ t: 'resume', pin: saved.pin, key: saved.key });
}

// ===== Host password: the game choices stay hidden until the server accepts it =====
const HINT_LOCKED = 'Enter the host password to continue';
const HINT_UNLOCKED = 'Choose a game to host — players join on their phones';

function lockHome() {
  hostUnlocked = false;
  $('#unlockForm').hidden = false;
  $('.games').hidden = true;
  $('#homeHint').textContent = HINT_LOCKED;
}

function unlockHome() {
  hostUnlocked = true;
  $('#unlockForm').hidden = true;
  $('.games').hidden = false;
  $('#homeHint').textContent = HINT_UNLOCKED;
}

// A password remembered for this tab (after a successful unlock) is re-checked silently, e.g. after "New game".
function tryAutoUnlock() {
  const saved = sessionStorage.getItem(HOST_PASSWORD_KEY);
  if (!passwordRequired || hostUnlocked || !socketOpen || !saved) return;
  $('#hostPassword').value = saved;
  sendToServer({ t: 'auth', password: saved });
}

$('#unlockForm').addEventListener('submit', event => {
  event.preventDefault();
  $('#homeErr').textContent = '';
  sendToServer({ t: 'auth', password: $('#hostPassword').value });
});

fetch('/api/host').then(r => r.json()).then(config => {
  passwordRequired = config.passwordRequired;
  if (!passwordRequired) return unlockHome();
  lockHome();
  tryAutoUnlock();
}).catch(unlockHome);

// ===== Setup screens =====
const selectedQuizSource = () => document.querySelector('input[name=src]:checked').value;

document.querySelectorAll('input[name=src]').forEach(radio =>
  radio.addEventListener('change', () => { $('#customBox').hidden = radio.value !== 'custom' || !radio.checked; }));

$('#file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (file) $('#json').value = await file.text();
});

$('#pickQuiz').onclick = () => show('setup');
document.querySelectorAll('.backBtn').forEach(button => { button.onclick = () => show('home'); });

$('#createBtn').addEventListener('click', () => {
  $('#setupErr').textContent = '';
  let quiz;
  if (selectedQuizSource() === 'custom') {
    try { quiz = JSON.parse($('#json').value); }
    catch { return $('#setupErr').textContent = 'That is not valid JSON'; }
  }
  sendToServer({ t: 'create', quiz });
});

// "End game": asks first (it cannot be undone), then everybody jumps to the final results.
function confirmAndEndGame() {
  if (confirm('End the game now and show the final results?\nจบเกมตอนนี้และแสดงผลสุดท้ายหรือไม่?')) sendToServer({ t: 'end' });
}
$('#qEnd').onclick = $('#rEnd').onclick = confirmAndEndGame;

// Every "next" style button advances the game by one step.
$('#startBtn').onclick = $('#skipBtn').onclick = $('#rNext').onclick = $('#sNext').onclick = () => sendToServer({ t: 'next' });
// Back out of a game that hasn't started: closes it for everyone and returns to the game picker.
$('#lobbyBack').onclick = () => {
  const waiting = $('#players').children.length;
  if (waiting && !confirm(`Close this game? ${waiting} player${waiting === 1 ? '' : 's'} will be sent home.`)) return;
  sendToServer({ t: 'cancel' });
  sessionStorage.removeItem(HOST_SESSION_KEY);
  show('home');
};
$('#newBtn').onclick = () => { sessionStorage.removeItem(HOST_SESSION_KEY); location.reload(); };

// ===== Full-screen QR code (easy to scan from the back of a room) =====
const qrOverlay = $('#qrOverlay');
let qrIsBrowserFullscreen = false;

function openQrFullscreen() {
  $('#qrBig').src = $('#joinQr').getAttribute('src');
  $('#qrBigPin').textContent = $('#pin').textContent;
  $('#qrBigUrl').textContent = $('#joinQr').dataset.address;
  qrOverlay.hidden = false;
  // The overlay already fills the page; real browser full screen hides the tabs and address bar too.
  if (qrOverlay.requestFullscreen) qrOverlay.requestFullscreen().catch(() => {});
}

function closeQrFullscreen() {
  if (qrOverlay.hidden) return;
  qrOverlay.hidden = true;
  qrIsBrowserFullscreen = false;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

$('#qrFull').onclick = $('#joinQr').onclick = openQrFullscreen;
qrOverlay.onclick = closeQrFullscreen;                         // also covers the ✕ button inside it
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeQrFullscreen(); });
document.addEventListener('fullscreenchange', () => {          // leaving browser full screen (Esc) closes the overlay
  if (document.fullscreenElement === qrOverlay) qrIsBrowserFullscreen = true;
  else if (qrIsBrowserFullscreen) closeQrFullscreen();
});

// ===== Countdown banner: "Everyone answered" (auto skip) and "Next in …" (auto next) =====
function showCountdown(text, ms) {
  countdownTimers.stop();
  $('#countdownText').textContent = text;
  $('#countdownBanner').hidden = false;
  countdownTimers.run(null, $('#countdownNum'), ms);
}

function hideCountdown() {
  countdownTimers.stop();
  $('#countdownBanner').hidden = true;
}

// ===== Rendering helpers =====
function choiceTiles(choices, correctIndex) {
  const revealing = correctIndex != null;
  return choices.map((text, i) => el('div', {
    class: 'choice c' + i + (!revealing ? '' : i === correctIndex ? ' right' : ' dim'),
  }, el('span', { class: 'sym' }, SYMBOLS[i]), el('span', {}, text),
     correctIndex === i ? el('span', { class: 'tick' }, '✔') : null));
}

// Typed questions have no buttons on the host screen: just tell the room where to answer.
function typeHint() {
  return el('div', { class: 'type-hint' }, '✍️ Type your answer on your phone', el('small', {}, 'พิมพ์คำตอบบนมือถือของคุณ'));
}

// Reveal for a typed question: how many were right / wrong / silent, then the correct answer.
function renderTypedReveal(m) {
  const stat = (value, label, kind) => el('div', { class: 'typed-stat ' + kind }, el('b', {}, String(value)), label);
  $('#rBars').replaceChildren(el('div', { class: 'typed-stats' },
    stat(m.stats.correct, '✔ Correct · ตอบถูก', 'ok'),
    stat(m.stats.wrong, '✖ Wrong · ตอบผิด', 'bad'),
    stat(m.stats.none, '⌛ No answer · ไม่ได้ตอบ', 'none')));
  const alsoAccepted = m.answers.slice(1);
  $('#rChoices').replaceChildren(el('div', { class: 'typed-answer pop' },
    el('small', {}, 'Correct answer · คำตอบที่ถูกต้อง'),
    el('strong', {}, m.answers[0]),
    alsoAccepted.length ? el('span', {}, 'Also accepted · ยอมรับด้วย: ' + alsoAccepted.join(' / ')) : null));
}

// One row of the scoreboard / podium list. streak and points are optional.
function rankRow({ position, name, score, streak, points, delaySeconds }) {
  return el('div', { class: 'row', style: `animation-delay:${delaySeconds}s` },
    el('span', {}, `${position}. ${name}`, streak >= 2 ? ` 🔥${streak}` : ''),
    el('span', {}, String(score), points ? el('span', { class: 'pts' }, '+' + points) : null));
}

// The link inside the QR code: opens the join form with the game PIN already filled in.
const joinLink = (address, pin) => `${location.protocol}//${address}/play?pin=${pin}`;

// Phones can't reach "localhost", so when the host page was opened that way, show the LAN address.
function joinAddress(created) {
  const openedLocally = LOCAL_HOSTNAMES.includes(location.hostname);
  return openedLocally && created.lan.length ? `${created.lan[0]}:${created.port}` : location.host;
}

// ===== Message handlers (one per server message type) =====
const messageHandlers = {
  error(m) {
    if (m.code === 'password') {                      // wrong password: lock the home screen again
      sessionStorage.removeItem(HOST_PASSWORD_KEY);
      $('#homeErr').textContent = m.msg;
      lockHome();
      return show('home');
    }
    $('#setupErr').textContent = m.msg;
  },

  authOk() {
    if ($('#hostPassword').value) sessionStorage.setItem(HOST_PASSWORD_KEY, $('#hostPassword').value);
    unlockHome();
  },

  gone() { sessionStorage.removeItem(HOST_SESSION_KEY); show('home'); },

  created(m) {
    sessionStorage.setItem(HOST_SESSION_KEY, JSON.stringify({ pin: m.pin, key: m.key }));
    if ($('#hostPassword').value) sessionStorage.setItem(HOST_PASSWORD_KEY, $('#hostPassword').value);
    const address = joinAddress(m);
    $('#joinQr').dataset.address = address;          // shown only in the full-screen view
    $('#joinQr').src = '/api/qr?text=' + encodeURIComponent(joinLink(address, m.pin));
    $('#pin').textContent = m.pin;
    $('#qPin').textContent = m.pin;
    $('#lobbyTitle').textContent = m.title;
    show('lobby');
  },

  lobby(m) {
    $('#pcount').textContent = m.players.filter(p => p.on).length;
    $('#startBtn').disabled = m.players.length === 0;
    $('#players').replaceChildren(...m.players.map(p =>
      el('span', {
        class: 'player pop' + (p.on ? '' : ' off'), title: 'Remove ' + p.name,
        onclick: () => confirm(`Remove ${p.name}?`) && sendToServer({ t: 'kick', id: p.id }),
      }, p.name)));
  },

  question(m) {
    timers.stop();
    $('#qText').textContent = m.text;
    setPicture($('#qImage'), m.image);
    $('#qChoices').replaceChildren();
    $('#qTime').hidden = true;
    $('#qReady').hidden = false;
    $('#qBar').style.transform = 'scaleX(1)';
    show('question');

    timers.afterReady(m.readyMs, $('#qReady'), () => {
      $('#qReady').hidden = true;
      $('#qTime').hidden = false;
      $('#qChoices').replaceChildren(...(m.type === 'text' ? [typeHint()] : choiceTiles(m.choices)));
      timers.run($('#qBar'), $('#qTime'), m.timeMs, m.fullMs);
    });
  },

  answerCount(m) { $('#qAnswers').textContent = `${m.n}/${m.total}`; },

  autoSkip(m) { showCountdown('✅ Everyone answered! Results in', m.ms); },

  autoNext(m) { showCountdown('⏭ Next in', m.ms); },

  autoSkipCancel() { hideCountdown(); },

  reveal(m) {
    timers.stop();
    $('#rText').textContent = m.text;
    setPicture($('#rImage'), m.image);

    if (m.type === 'text') {                           // typed question: show the answer, not bars
      renderTypedReveal(m);
      return show('reveal');
    }

    const tallest = Math.max(1, ...m.counts);
    const columns = m.counts.map((count, i) => el('div', { class: 'barcol' + (i === m.answer ? '' : ' dim') },
      el('span', {}, (i === m.answer ? '✔ ' : '') + count),
      el('div', { class: 'c' + i, style: 'height:0' }),
      el('span', { class: 'sym' }, SYMBOLS[i])));
    $('#rBars').replaceChildren(...columns);
    $('#rChoices').replaceChildren(...choiceTiles(m.choices, m.answer));
    show('reveal');

    // Two frames later so the bars animate up from zero.
    requestAnimationFrame(() => requestAnimationFrame(() => columns.forEach((column, i) => {
      const bar = column.children[1];
      bar.style.height = (m.counts[i] / tallest * REVEAL_BAR_MAX_PERCENT + REVEAL_BAR_MIN_PERCENT) + '%';
    })));
  },

  scoreboard(m) {
    $('#sNext').textContent = m.last ? 'Final results 🏆' : 'Next question ▶';
    $('#sRows').classList.toggle('compact', m.top.length > SCOREBOARD_COMPACT_ABOVE);
    $('#sRows').replaceChildren(...m.top.map((p, i) => rankRow({
      position: i + 1, name: p.name, score: p.score, streak: p.streak, points: p.points,
      delaySeconds: Math.min(i * ROW_STAGGER_S, ROW_STAGGER_MAX_S),
    })));
    if (!m.top.length) $('#sRows').append(el('p', { class: 'sub' }, 'No players'));
    show('scoreboard');
  },

  podium(m) {
    timers.stop();
    $('#pTitle').textContent = '🏆 ' + m.title;

    const placesShown = PODIUM_DISPLAY_ORDER.filter(place => m.top[place]);
    $('#pSteps').replaceChildren(...placesShown.map((place, k) => {
      const step = PODIUM_STEPS[place];
      return el('div', { class: 'step', style: `animation-delay:${PODIUM_STEP_DELAYS_S[k]}s` },
        el('span', { class: 'nm' }, m.top[place].name),
        el('span', {}, m.top[place].score + ' pts'),
        el('div', { class: 'block ' + step.colorClass, style: `height:${step.height}px` }, step.medal));
    }));

    const firstUnplaced = PODIUM_STEPS.length;
    $('#pRest').replaceChildren(...m.top.slice(firstUnplaced).map((p, i) => rankRow({
      position: i + firstUnplaced + 1, name: p.name, score: p.score,
      delaySeconds: PODIUM_LIST_START_DELAY_S + i * ROW_STAGGER_S,
    })));

    sessionStorage.removeItem(HOST_SESSION_KEY);
    show('podium');
  },
};

// ===== Message routing =====
function onMessage(m) {
  if (!KEEP_COUNTDOWN_BANNER.has(m.t)) hideCountdown();
  if (dispatchGame(m)) return;            // a game module may consume it (price_*)
  const handler = messageHandlers[m.t];
  if (handler) handler(m);
}
