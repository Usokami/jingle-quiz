// Snowball Rush — host (projector) side.
// Self-contained: injects its own game card, screens and styles, and plugs into host.js through
// registerGame() (see common.js). Relies on the host page's shared classes (.screen, .top, .wide,
// .mid, .circle, .rows, .gamecard, .backBtn) and on the server's rush_* messages.
(() => {
  const timers = createTimerController();
  let sendToServer = () => {};

  // ----- Markup and styles -----
  document.head.append(el('style', {}, `
    .rushrow { display: flex; align-items: center; gap: 10px; width: 100%; }
    .rushrow .bname { width: 190px; text-align: right; font-weight: 800; font-size: 1.4rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rushrow .track { flex: 1; background: rgba(255,255,255,.1); border-radius: 10px; height: 46px; overflow: hidden; }
    .rushrow .fill { height: 100%; border-radius: 10px; transition: width .25s linear; min-width: 4px; }
    .rushrow .bscore { width: 90px; font-weight: 900; font-size: 1.5rem; }
  `));

  document.querySelector('.games').insertAdjacentHTML('beforeend', `
    <button class="gamecard" id="pickRush">
      <span class="ico">⛄</span><h2>Snowball Rush</h2>
      <p>Tap-race! Everyone taps as fast as they can before time runs out.</p>
    </button>`);

  document.body.insertAdjacentHTML('beforeend', `
    <section class="screen" id="setupRush" hidden style="justify-content:center">
      <h1 class="logo">⛄ Snowball<span>Rush</span></h1>
      <div class="card" style="width:min(460px,100%)">
        <label class="opts"><span style="font-weight:700">Round length</span>
          <select id="rushSecs" class="field" style="font-size:1.1rem"></select></label>
        <button class="btn" id="createRush">Create game</button>
        <button class="btn ghost backBtn">← Back</button>
        <p class="err" id="rushErr"></p>
      </div>
    </section>

    <section class="screen" id="rush" hidden>
      <div class="top wide">
        <span class="pill">⛄ Snowball Rush</span>
        <span class="pill">PIN <span id="rPin"></span></span>
        <button class="btn ghost" id="rushEnd">End now ⏭</button>
      </div>
      <div class="timerbar wide"><div id="rushBar"></div></div>
      <div class="mid wide" style="justify-content:center;gap:40px">
        <div class="big" id="rushReady" style="font-size:7rem"></div>
        <div class="circle" id="rushTime" hidden></div>
      </div>
      <div class="rows wide" id="rushRows" style="width:min(1100px,100%);gap:8px"></div>
    </section>`);

  // ----- Setup screen -----
  // Round-length choices come from rush.json via the server.
  fetch('/api/rush').then(r => r.json()).then(config => {
    $('#rushSecs').replaceChildren(...config.secondsOptions.map(seconds =>
      el('option', seconds === config.defaultSeconds ? { value: seconds, selected: '' } : { value: seconds }, seconds + ' seconds')));
  }).catch(() => {});

  $('#pickRush').onclick = () => show('setupRush');
  $('#createRush').onclick = () => sendToServer({ t: 'create', game: 'rush', seconds: Number($('#rushSecs').value) });
  $('#rushEnd').onclick = () => sendToServer({ t: 'next' });

  // ----- Live screen -----
  function showRound(m) {
    timers.stop();
    $('#rushRows').replaceChildren();
    $('#rushTime').hidden = true;
    $('#rushReady').hidden = false;
    $('#rushBar').style.transform = 'scaleX(1)';
    show('rush');

    timers.afterReady(m.readyMs, $('#rushReady'), () => {
      $('#rushReady').hidden = true;
      $('#rushTime').hidden = false;
      timers.run($('#rushBar'), $('#rushTime'), m.timeMs, m.fullMs);
    });
  }

  function showLeaderboard(m) {
    const topScore = Math.max(1, ...m.top.map(p => p.score));
    $('#rushRows').replaceChildren(...m.top.map((p, i) => el('div', { class: 'rushrow' },
      el('span', { class: 'bname' }, p.name),
      el('div', { class: 'track' }, el('div', { class: 'fill c' + (i % 4), style: `width:${p.score / topScore * 100}%` })),
      el('span', { class: 'bscore' }, String(p.score)))));
  }

  // ----- Message handling -----
  // Return true to consume a message; false lets the host page handle it too.
  const consumingHandlers = {
    rush_start: showRound,
    rush_board: showLeaderboard,
  };
  const observingHandlers = {                 // react, but let host.js process the message as well
    error(m) { if (m.code !== 'password') $('#rushErr').textContent = m.msg; },   // password errors show on the home screen
    created(m) { $('#rPin').textContent = m.pin; },
    podium() { timers.stop(); },
    gone() { timers.stop(); },
  };

  registerGame({
    init(context) { sendToServer = context.send; },
    onMsg(m) {
      if (Object.hasOwn(consumingHandlers, m.t)) { consumingHandlers[m.t](m); return true; }
      if (Object.hasOwn(observingHandlers, m.t)) observingHandlers[m.t](m);
      return false;
    },
  });
})();
