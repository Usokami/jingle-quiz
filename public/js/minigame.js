// Gift Catch: a small game on the player's final screen. Move Santa to catch the falling gifts and dodge the coal.
// It runs entirely on the phone: nothing is sent to the server and it never changes the quiz score.
(() => {
  const ROUND_SECONDS = 30;
  const COAL_PENALTY = 3;
  const COAL_CHANCE = .25;
  const SPAWN_SECONDS = .6;
  const SANTA_SIZE = 56;
  const ITEM_SIZE = 36;
  const KEY_SPEED = 360;                       // pixels per second with the arrow keys
  const BEST_KEY = 'giftCatchBest';            // localStorage: this phone's best score

  const picture = name => Object.assign(new Image(), { src: `/img/ui/${name}.png` });
  const santaImage = picture('santa');
  const giftImage = picture('gift');

  const canvas = el('canvas', { class: 'mini-canvas', 'aria-label': 'Gift Catch: drag to move Santa' });
  const status = el('p', { class: 'mini-status', 'aria-live': 'polite' });
  const startButton = el('button', { class: 'btn green', type: 'button' }, 'Play Gift Catch 🎁');
  const ctx = canvas.getContext('2d');
  $('#podScore').after(el('div', { class: 'card mini' }, status, canvas, startButton));

  let frame = 0, running = false;
  let width = 0, height = 0, santaX = 0, items = [], score = 0, timeLeft = 0, untilSpawn = 0, lastTime = 0, direction = 0;

  const best = () => Number(localStorage.getItem(BEST_KEY)) || 0;
  const clampX = x => Math.min(width - SANTA_SIZE / 2, Math.max(SANTA_SIZE / 2, x));
  const intro = () => `Catch the gifts, dodge the coal! Best: ${best()}`;

  // The drawing buffer follows the size the canvas has on screen (sharp on high-density phones, right after a rotation).
  function fit() {
    const box = canvas.getBoundingClientRect();
    if (!box.width || (box.width === width && box.height === height)) return;
    santaX = width ? santaX * box.width / width : box.width / 2;
    width = box.width;
    height = box.height;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    for (const item of items) {
      if (item.coal) {
        ctx.fillStyle = '#14100f';
        ctx.strokeStyle = '#ff7a45';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(item.x, item.y, ITEM_SIZE / 2.4, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.drawImage(giftImage, item.x - ITEM_SIZE / 2, item.y - ITEM_SIZE / 2, ITEM_SIZE, ITEM_SIZE);
      }
    }
    ctx.drawImage(santaImage, santaX - SANTA_SIZE / 2, height - SANTA_SIZE, SANTA_SIZE, SANTA_SIZE);
  }

  function update(seconds) {
    santaX = clampX(santaX + direction * KEY_SPEED * seconds);
    untilSpawn -= seconds;
    if (untilSpawn <= 0) {
      untilSpawn = SPAWN_SECONDS;
      items.push({ x: ITEM_SIZE / 2 + Math.random() * (width - ITEM_SIZE), y: -ITEM_SIZE / 2, coal: Math.random() < COAL_CHANCE });
    }
    const fallSpeed = height * (.4 + .4 * (1 - timeLeft / ROUND_SECONDS));    // faster towards the end
    items = items.filter(item => {
      item.y += fallSpeed * seconds;
      const caught = item.y > height - SANTA_SIZE && Math.abs(item.x - santaX) < (SANTA_SIZE + ITEM_SIZE) / 2.4;
      if (caught) score = Math.max(0, score + (item.coal ? -COAL_PENALTY : 1));
      return !caught && item.y < height + ITEM_SIZE;
    });
  }

  function tick(now) {
    const seconds = Math.min(.05, Math.max(0, (now - lastTime) / 1000));   // a locked phone pauses the game instead of skipping it
    lastTime = now;
    fit();
    timeLeft -= seconds;
    if (timeLeft <= 0) return finish();
    update(seconds);
    draw();
    status.textContent = `⏱ ${Math.ceil(timeLeft)}s · 🎁 ${score}`;
    frame = requestAnimationFrame(tick);
  }

  function start() {
    cancelAnimationFrame(frame);
    canvas.hidden = false;
    startButton.hidden = true;
    canvas.scrollIntoView({ block: 'center' });
    fit();
    santaX = width / 2;
    items = [];
    score = 0;
    untilSpawn = 0;
    direction = 0;
    timeLeft = ROUND_SECONDS;
    lastTime = performance.now();
    running = true;
    frame = requestAnimationFrame(tick);
  }

  function finish() {
    running = false;
    const record = score > best();
    if (record) localStorage.setItem(BEST_KEY, score);
    status.textContent = record ? `New best: ${score} 🎉` : `You scored ${score} · Best: ${best()}`;
    startButton.textContent = 'Try again 🎁';
    startButton.hidden = false;
  }

  // ----- Controls: drag or tap anywhere on the game, or the arrow keys -----
  const follow = event => { if (running) santaX = clampX(event.clientX - canvas.getBoundingClientRect().left - canvas.clientLeft); };
  canvas.addEventListener('pointerdown', follow);
  canvas.addEventListener('pointermove', follow);

  const ARROWS = { ArrowLeft: -1, ArrowRight: 1 };
  addEventListener('keydown', event => {
    if (running && ARROWS[event.key]) { direction = ARROWS[event.key]; event.preventDefault(); }
  });
  addEventListener('keyup', event => { if (ARROWS[event.key] === direction) direction = 0; });

  startButton.addEventListener('click', start);
  canvas.hidden = true;
  status.textContent = intro();
})();
