// Snowball Rush — player (phone) side.
// Self-contained: injects its own screens and styles, and plugs into play.js through registerGame()
// (see common.js). Relies on the player page's shared classes (.screen, .bar, .pill) and on the
// server's rush_* messages.
(() => {
  const TAP_FLUSH_INTERVAL_MS = 100;   // taps are batched: at most ~10 messages per second

  const timers = createTimerController();
  let sendToServer = () => {};
  let taps = 0;                // taps counted on this phone
  let unsentTaps = 0;          // taps not yet reported to the server
  let tappingOpen = false;
  let flushTimer;

  // ----- Markup and styles -----
  document.head.append(el('style', {}, `
    #rushPlay.screen { justify-content: space-between; padding: 16px 16px 60px; user-select: none; -webkit-user-select: none; touch-action: manipulation; }
    #snowball { flex: 1; width: 100%; max-height: 62vh; border: 0; border-radius: 28px; background: radial-gradient(circle at 35% 30%, #fff, #bfe3ff 70%, #7fb8ea); font-size: clamp(5rem, 28vw, 11rem); box-shadow: 0 8px 0 rgba(0,0,0,.3); touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
    #snowball:active { transform: translateY(6px) scale(.98); box-shadow: 0 2px 0 rgba(0,0,0,.3); }
  `));

  document.body.insertAdjacentHTML('beforeend', `
    <section class="screen" id="rushReady" hidden>
      <p class="sub" style="font-size:1.4rem">Get ready to tap!</p>
      <p class="big pop" id="rushCount"></p>
    </section>

    <section class="screen" id="rushPlay" hidden>
      <div class="bar"><span class="pill" id="rushRank">#–</span><span class="pill" id="rushTimeLeft"></span></div>
      <div class="timerbar"><div id="rushBar"></div></div>
      <button id="snowball" aria-label="Tap!">⛄</button>
      <p class="big" id="rushScore" style="font-size:3.5rem">0</p>
    </section>`);

  // ----- Tapping -----
  function flushTaps() {
    if (!unsentTaps) return;
    sendToServer({ t: 'tap', n: unsentTaps });
    unsentTaps = 0;
  }

  function stopRound() {
    timers.stop();
    clearInterval(flushTimer);
    unsentTaps = 0;
  }

  // pointerdown (not click) so taps register instantly on touch screens
  $('#snowball').addEventListener('pointerdown', event => {
    event.preventDefault();
    if (!tappingOpen) return;
    taps++;
    unsentTaps++;
    $('#rushScore').textContent = taps;
    if (navigator.vibrate) navigator.vibrate(8);
  });

  function startRound(m) {
    stopRound();
    taps = 0;
    tappingOpen = false;
    $('#rushScore').textContent = 0;
    $('#rushRank').textContent = '#–';

    const openTapping = () => {
      tappingOpen = true;
      show('rushPlay');
      timers.run($('#rushBar'), $('#rushTimeLeft'), m.timeMs, m.fullMs);
      flushTimer = setInterval(flushTaps, TAP_FLUSH_INTERVAL_MS);
      timers.later(m.timeMs, () => { tappingOpen = false; flushTaps(); clearInterval(flushTimer); });
    };

    if (m.readyMs > 0) show('rushReady');
    timers.afterReady(m.readyMs, $('#rushCount'), openTapping);
  }

  // The server's periodic rank update; never move the score backwards.
  function showRank(m) {
    $('#rushRank').textContent = `#${m.rank} of ${m.of}`;
    if (m.score > taps) { taps = m.score; $('#rushScore').textContent = taps; }
  }

  // ----- Message handling -----
  registerGame({
    init(context) { sendToServer = context.send; },

    // Return true to consume a message; false lets the player page handle it too.
    onMsg(m) {
      switch (m.t) {
        case 'rush_start': startRound(m); return true;
        case 'rush_me': showRank(m); return true;
        case 'podium': case 'kicked': tappingOpen = false; stopRound(); return false;
      }
      return false;
    },
  });
})();
