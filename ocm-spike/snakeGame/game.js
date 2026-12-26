(function () {
  const COLS = 20;
  const ROWS = 20;
  const TICK_MS = 105;

  const DIRECTIONS = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 }
  };

  function pointKey(point) {
    return point.x + "," + point.y;
  }

  function placeFood(snake, random) {
    const occupied = new Set(snake.map(pointKey));
    const free = [];

    for (let y = 0; y < ROWS; y += 1) {
      for (let x = 0; x < COLS; x += 1) {
        if (!occupied.has(x + "," + y)) {
          free.push({ x: x, y: y });
        }
      }
    }

    if (free.length === 0) {
      return null;
    }

    const index = Math.floor(random() * free.length);
    return free[Math.min(index, free.length - 1)];
  }

  function createGame(random) {
    const randomFn = typeof random === "function" ? random : Math.random;
    const snake = [
      { x: 9, y: 10 },
      { x: 8, y: 10 },
      { x: 7, y: 10 }
    ];

    return {
      cols: COLS,
      rows: ROWS,
      snake: snake,
      dir: Object.assign({}, DIRECTIONS.right),
      pendingDir: Object.assign({}, DIRECTIONS.right),
      food: placeFood(snake, randomFn),
      score: 0,
      status: "ready",
      ticks: 0,
      random: randomFn
    };
  }

  function changeDirection(state, name) {
    const next = DIRECTIONS[name];
    if (!next) {
      return false;
    }

    const current = state.dir;
    if (next.x === -current.x && next.y === -current.y) {
      return false;
    }

    state.pendingDir = Object.assign({}, next);
    return true;
  }

  function step(state) {
    if (state.status !== "running") {
      return state;
    }

    state.dir = Object.assign({}, state.pendingDir);
    const head = state.snake[0];
    const next = {
      x: head.x + state.dir.x,
      y: head.y + state.dir.y
    };

    if (next.x < 0 || next.x >= state.cols || next.y < 0 || next.y >= state.rows) {
      state.status = "lost";
      return state;
    }

    const willEat = state.food !== null && next.x === state.food.x && next.y === state.food.y;
    const bodyToCheck = willEat ? state.snake : state.snake.slice(0, -1);

    for (let i = 0; i < bodyToCheck.length; i += 1) {
      if (bodyToCheck[i].x === next.x && bodyToCheck[i].y === next.y) {
        state.status = "lost";
        return state;
      }
    }

    state.snake.unshift(next);

    if (willEat) {
      state.score += 10;
      state.food = placeFood(state.snake, state.random);
      if (state.food === null) {
        state.status = "won";
      }
    } else {
      state.snake.pop();
    }

    state.ticks += 1;
    return state;
  }

  function isOver(state) {
    return state.status === "lost" || state.status === "won";
  }

  const core = {
    COLS: COLS,
    ROWS: ROWS,
    TICK_MS: TICK_MS,
    DIRECTIONS: DIRECTIONS,
    createGame: createGame,
    changeDirection: changeDirection,
    step: step,
    isOver: isOver,
    placeFood: placeFood
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = core;
  }

  if (typeof window === "undefined") {
    return;
  }

  const canvas = document.getElementById("board");
  const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  const scoreEl = document.getElementById("score");
  const bestEl = document.getElementById("best");
  const lengthEl = document.getElementById("length");
  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayText = document.getElementById("overlay-text");
  const startBtn = document.getElementById("start-btn");

  if (!canvas || !ctx) {
    return;
  }

  let state = core.createGame();
  let timer = null;
  let rafId = null;
  let lastFrame = performance.now();
  let lastStepTime = performance.now();
  let prevSnake = cloneSnake(state.snake);
  let currSnake = cloneSnake(state.snake);
  let particles = [];
  let shake = 0;
  let damageFlash = 0;
  let victoryPulse = 0;
  let lastScore = state.score;
  let best = 0;

  try {
    best = Number(localStorage.getItem("snake-best")) || 0;
  } catch (error) {
    best = 0;
  }

  function cloneSnake(snake) {
    return snake.map(function (p) {
      return { x: p.x, y: p.y };
    });
  }

  function setText(el, value) {
    if (el) {
      el.textContent = String(value);
    }
  }

  function cell() {
    return canvas.width / state.cols;
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor((rect.width || 600) * dpr));
    const h = Math.max(1, Math.floor((rect.height || 600) * dpr));

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function roundedRect(x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  function smoothstep(t) {
    return t * t * (3 - 2 * t);
  }

  function getRenderPoints(t) {
    const points = [];
    const ease = smoothstep(Math.max(0, Math.min(1, t)));
    const c = cell();

    for (let i = 0; i < currSnake.length; i += 1) {
      const curr = currSnake[i];
      const prev = prevSnake[i] || prevSnake[prevSnake.length - 1] || curr;
      points.push({
        x: (prev.x + (curr.x - prev.x) * ease + 0.5) * c,
        y: (prev.y + (curr.y - prev.y) * ease + 0.5) * c
      });
    }

    return points;
  }

  function drawBackground(now) {
    const w = canvas.width;
    const h = canvas.height;
    const c = cell();

    const base = ctx.createLinearGradient(0, 0, w, h);
    base.addColorStop(0, "#070b18");
    base.addColorStop(0.45, "#091024");
    base.addColorStop(1, "#05070f");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalCompositeOperation = "screen";

    const gx = w * (0.5 + 0.18 * Math.sin(now / 2600));
    const gy = h * (0.34 + 0.12 * Math.cos(now / 3100));
    const glowA = ctx.createRadialGradient(gx, gy, c * 0.5, gx, gy, w * 0.58);
    glowA.addColorStop(0, "rgba(34, 197, 94, 0.18)");
    glowA.addColorStop(0.45, "rgba(56, 189, 248, 0.08)");
    glowA.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glowA;
    ctx.fillRect(0, 0, w, h);

    const glowB = ctx.createRadialGradient(w * 0.82, h * 0.78, c, w * 0.82, h * 0.78, w * 0.48);
    glowB.addColorStop(0, "rgba(192, 132, 252, 0.13)");
    glowB.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glowB;
    ctx.fillRect(0, 0, w, h);

    ctx.restore();

    ctx.strokeStyle = "rgba(148, 163, 255, 0.075)";
    ctx.lineWidth = Math.max(1, c * 0.025);

    for (let x = 0; x <= state.cols; x += 1) {
      ctx.beginPath();
      ctx.moveTo(Math.floor(x * c) + 0.5, 0);
      ctx.lineTo(Math.floor(x * c) + 0.5, h);
      ctx.stroke();
    }

    for (let y = 0; y <= state.rows; y += 1) {
      ctx.beginPath();
      ctx.moveTo(0, Math.floor(y * c) + 0.5);
      ctx.lineTo(w, Math.floor(y * c) + 0.5);
      ctx.stroke();
    }

    ctx.fillStyle = "rgba(191, 219, 254, 0.055)";
    for (let y = 0; y <= state.rows; y += 2) {
      for (let x = 0; x <= state.cols; x += 2) {
        ctx.beginPath();
        ctx.arc(x * c, y * c, Math.max(0.8, c * 0.035), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const inset = c * 0.18;
    ctx.strokeStyle = "rgba(141, 255, 155, 0.16)";
    ctx.lineWidth = c * 0.07;
    roundedRect(inset, inset, w - inset * 2, h - inset * 2, c * 0.75);
    ctx.stroke();
  }

  function drawFood(now) {
    if (!state.food) {
      return;
    }

    const c = cell();
    const pulse = 0.5 + 0.5 * Math.sin(now / 180);
    const x = (state.food.x + 0.5) * c;
    const y = (state.food.y + 0.5) * c;
    const r = c * (0.24 + pulse * 0.055);

    ctx.save();

    ctx.shadowColor = "rgba(255, 77, 109, 0.82)";
    ctx.shadowBlur = c * (0.55 + pulse * 0.5);

    const grad = ctx.createRadialGradient(x - r * 0.28, y - r * 0.3, r * 0.08, x, y, r);
    grad.addColorStop(0, "#fff1f2");
    grad.addColorStop(0.28, "#FDA4AF");
    grad.addColorStop(0.62, "#fb7185");
    grad.addColorStop(1, "#be123c");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255, 125, 150, " + (0.22 + pulse * 0.28) + ")";
    ctx.lineWidth = c * 0.035;
    ctx.beginPath();
    ctx.arc(x, y, r * (1.32 + pulse * 0.28), 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "rgba(255, 255, 255, 0.58)";
    ctx.beginPath();
    ctx.ellipse(x - r * 0.28, y - r * 0.31, r * 0.2, r * 0.12, -0.55, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawCross(x, y, r) {
    ctx.beginPath();
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x + r, y + r);
    ctx.moveTo(x + r, y - r);
    ctx.lineTo(x - r, y + r);
    ctx.stroke();
  }

  function drawHead(points, now) {
    const c = cell();
    const head = points[0];
    let vx = state.dir.x;
    let vy = state.dir.y;

    if (points.length > 1) {
      vx = head.x - points[1].x;
      vy = head.y - points[1].y;
    }

    const mag = Math.hypot(vx, vy);
    if (mag > 0.001) {
      vx /= mag;
      vy /= mag;
    } else {
      vx = state.dir.x;
      vy = state.dir.y;
    }

    ctx.save();

    ctx.shadowColor = state.status === "lost"
      ? "rgba(244, 63, 94, 0.65)"
      : "rgba(141, 255, 155, 0.78)";
    ctx.shadowBlur = c * 0.95;

    const headGrad = ctx.createRadialGradient(
      head.x - c * 0.12,
      head.y - c * 0.13,
      c * 0.04,
      head.x,
      head.y,
      c * 0.46
    );

    if (state.status === "lost") {
      headGrad.addColorStop(0, "#fff1f2");
      headGrad.addColorStop(0.35, "#fb7185");
      headGrad.addColorStop(1, "#9f1239");
    } else if (state.status === "won") {
      const hue = (now / 7) % 360;
      headGrad.addColorStop(0, "#ffffff");
      headGrad.addColorStop(0.35, "hsl(" + hue + ", 100%, 78%)");
      headGrad.addColorStop(1, "hsl(" + ((hue + 55) % 360) + ", 90%, 42%)");
    } else {
      headGrad.addColorStop(0, "#f8fff9");
      headGrad.addColorStop(0.32, "#b9ffd0");
      headGrad.addColorStop(0.65, "#8dff9b");
      headGrad.addColorStop(1, "#16a34a");
    }

    ctx.fillStyle = headGrad;
    ctx.beginPath();
    ctx.arc(head.x, head.y, c * 0.43, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;

    const eyeDist = c * 0.18;
    const eyeForward = c * 0.13;
    const eyeR = c * 0.115;
    const pupilR = c * 0.058;

    const leftX = head.x - vy * eyeDist - vx * eyeForward;
    const leftY = head.y + vx * eyeDist - vy * eyeForward;
    const rightX = head.x + vy * eyeDist - vx * eyeForward;
    const rightY = head.y - vx * eyeDist - vy * eyeForward;

    if (state.status === "lost") {
      ctx.strokeStyle = "#4c0519";
      ctx.lineWidth = c * 0.055;
      ctx.lineCap = "round";
      drawCross(leftX, leftY, eyeR * 0.72);
      drawCross(rightX, rightY, eyeR * 0.72);
    } else {
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.arc(leftX, leftY, eyeR, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(rightX, rightY, eyeR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#0b1020";
      ctx.beginPath();
      ctx.arc(leftX + vx * eyeR * 0.38, leftY + vy * eyeR * 0.38, pupilR, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(rightX + vx * eyeR * 0.38, rightY + vy * eyeR * 0.38, pupilR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
      ctx.beginPath();
      ctx.arc(leftX - eyeR * 0.22, leftY - eyeR * 0.26, pupilR * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(rightX - eyeR * 0.22, rightY - eyeR * 0.26, pupilR * 0.38, 0, Math.PI * 2);
      ctx.fill();
    }

    if (state.status === "running") {
      const flick = Math.sin(now / 90);
      if (flick > 0.78) {
        const mouthX = head.x + vx * c * 0.38;
        const mouthY = head.y + vy * c * 0.38;
        const tipX = head.x + vx * c * 0.64;
        const tipY = head.y + vy * c * 0.64;
        const fork = c * 0.085;

        ctx.strokeStyle = "#fb7185";
        ctx.lineWidth = c * 0.045;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(mouthX, mouthY);
        ctx.lineTo(tipX, tipY);
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - vy * fork + vx * fork * 0.45, tipY + vx * fork + vy * fork * 0.45);
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX + vy * fork + vx * fork * 0.45, tipY - vx * fork + vy * fork * 0.45);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  function drawSnake(now, t) {
    const points = getRenderPoints(t);
    if (points.length === 0) {
      return;
    }

    const c = cell();
    const head = points[0];
    const tail = points[points.length - 1];

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const bodyGrad = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);

    if (state.status === "lost") {
      bodyGrad.addColorStop(0, "#ffe4e6");
      bodyGrad.addColorStop(0.35, "#fb7185");
      bodyGrad.addColorStop(1, "#881337");
      ctx.shadowColor = "rgba(244, 63, 94, 0.55)";
    } else if (state.status === "won") {
      const hue = (now / 8) % 360;
      bodyGrad.addColorStop(0, "hsl(" + hue + ", 100%, 90%)");
      bodyGrad.addColorStop(0.42, "hsl(" + ((hue + 45) % 360) + ", 96%, 66%)");
      bodyGrad.addColorStop(1, "hsl(" + ((hue + 105) % 360) + ", 90%, 36%)");
      ctx.shadowColor = "rgba(192, 132, 252, 0.55)";
    } else {
      bodyGrad.addColorStop(0, "#ecfdf5");
      bodyGrad.addColorStop(0.16, "#b9ffd0");
      bodyGrad.addColorStop(0.45, "#8dff9b");
      bodyGrad.addColorStop(0.76, "#22c55e");
      bodyGrad.addColorStop(1, "#0f766e");
      ctx.shadowColor = "rgba(34, 197, 94, 0.58)";
    }

    ctx.shadowBlur = c * 0.85;
    ctx.strokeStyle = bodyGrad;
    ctx.lineWidth = c * 0.74;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.17)";
    ctx.lineWidth = c * 0.27;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.stroke();

    ctx.fillStyle = "rgba(4, 47, 28, 0.14)";
    for (let i = 2; i < points.length; i += 3) {
      ctx.beginPath();
      ctx.arc(points[i].x, points[i].y, c * 0.15, 0, Math.PI * 2);
      ctx.fill();
    }

    drawHead(points, now);
    ctx.restore();
  }

  function spawnEatParticles(food) {
    if (!food) {
      return;
    }

    const c = cell();
    const x = (food.x + 0.5) * c;
    const y = (food.y + 0.5) * c;

    for (let i = 0; i < 30; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = c * (0.03 + Math.random() * 0.09);
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: 0.024 + Math.random() * 0.035,
        size: c * (0.045 + Math.random() * 0.105),
        gravity: c * 0.0045,
        color: "hsl(" + (342 + Math.random() * 28) + ", 96%, " + (62 + Math.random() * 24) + "%)"
      });
    }
  }

  function spawnWinConfetti() {
    const c = cell();
    const w = canvas.width;

    for (let i = 0; i < 150; i += 1) {
      particles.push({
        x: Math.random() * w,
        y: -Math.random() * canvas.height * 0.25,
        vx: (Math.random() - 0.5) * c * 0.05,
        vy: c * (0.05 + Math.random() * 0.14),
        life: 1,
        decay: 0.005 + Math.random() * 0.008,
        size: c * (0.05 + Math.random() * 0.10),
        gravity: c * 0.006,
        color: "hsl(" + Math.floor(Math.random() * 360) + ", 95%, 65%)"
      });
    }
  }

  function updateParticles(dt) {
    const f = dt / 16;

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.x += p.vx * f;
      p.y += p.vy * f;

      if (p.gravity) {
        p.vy += p.gravity * f;
      }

      p.vx *= Math.pow(0.985, f);
      p.life -= p.decay * f;

      if (p.life <= 0) {
        particles.splice(i, 1);
      }
    }
  }

  function drawParticles() {
    if (particles.length === 0) {
      return;
    }

    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      const alpha = Math.max(0, Math.min(1, p.life));
      const radius = Math.max(0.5, p.size * alpha);

      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = radius * 2.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawVignette() {
    const w = canvas.width;
    const h = canvas.height;
    const grad = ctx.createRadialGradient(w / 2, h / 2, w * 0.22, w / 2, h / 2, w * 0.78);
    grad.addColorStop(0, "rgba(0, 0, 0, 0)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0.38)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  function drawScene(now, t) {
    drawBackground(now);

    ctx.save();
    if (shake > 0.05) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }
    drawFood(now);
    drawSnake(now, t);
    drawParticles();
    ctx.restore();

    drawVignette();

    if (damageFlash > 0.01) {
      ctx.fillStyle = "rgba(255, 40, 80, " + (damageFlash * 0.26) + ")";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    if (victoryPulse > 0.01) {
      ctx.fillStyle = "rgba(134, 239, 172, " + (victoryPulse * 0.12) + ")";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  function render(now) {
    const dt = Math.min(64, now - lastFrame);
    lastFrame = now;

    updateParticles(dt);
    shake *= Math.pow(0.86, dt / 16);
    damageFlash *= Math.pow(0.9, dt / 16);
    victoryPulse *= Math.pow(0.94, dt / 16);

    if (shake < 0.05) {
      shake = 0;
    }
    if (damageFlash < 0.01) {
      damageFlash = 0;
    }
    if (victoryPulse < 0.01) {
      victoryPulse = 0;
    }

    const t = state.status === "running"
      ? Math.min(1, (now - lastStepTime) / core.TICK_MS)
      : 1;

    drawScene(now, t);
    rafId = requestAnimationFrame(render);
  }

  function ensureLoop() {
    if (rafId === null) {
      lastFrame = performance.now();
      rafId = requestAnimationFrame(render);
    }
  }

  function stopTimer() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(tick, core.TICK_MS);
  }

  function updateHud() {
    setText(scoreEl, state.score);
    setText(bestEl, best);
    setText(lengthEl, state.snake.length);
  }

  function showOverlay(title, text, buttonText) {
    if (overlayTitle) {
      overlayTitle.textContent = title;
    }
    if (overlayText) {
      overlayText.textContent = text;
    }
    if (startBtn) {
      startBtn.textContent = buttonText;
    }
    if (overlay) {
      overlay.classList.remove("hidden");
    }
  }

  function hideOverlay() {
    if (overlay) {
      overlay.classList.add("hidden");
    }
  }

  function saveBest() {
    if (state.score > best) {
      best = state.score;
      try {
        localStorage.setItem("snake-best", String(best));
      } catch (error) {
        // Ignore storage failures, for example private browsing restrictions.
      }
    }
  }

  function tick() {
    const eatenFood = state.food ? { x: state.food.x, y: state.food.y } : null;

    prevSnake = cloneSnake(state.snake);
    core.step(state);
    currSnake = cloneSnake(state.snake);
    lastStepTime = performance.now();

    if (state.score > lastScore) {
      spawnEatParticles(eatenFood);
      lastScore = state.score;
    }

    if (core.isOver(state)) {
      stopTimer();

      if (state.status === "won") {
        state.score += 100;
        victoryPulse = 1;
        spawnWinConfetti();
        showOverlay("You win!", "Perfect board. Score: " + state.score + ". Press R or click Play again.", "Play again");
      } else {
        damageFlash = 1;
        shake = 16;
        showOverlay("Game over", "Score: " + state.score + ". Press R or click Try again.", "Try again");
      }

      saveBest();
    }

    updateHud();
  }

  function resetAndStart() {
    stopTimer();
    state = core.createGame();
    state.status = "running";
    prevSnake = cloneSnake(state.snake);
    currSnake = cloneSnake(state.snake);
    lastStepTime = performance.now();
    lastScore = state.score;
    particles = [];
    shake = 0;
    damageFlash = 0;
    victoryPulse = 0;
    updateHud();
    hideOverlay();
    ensureLoop();
    startTimer();
  }

  function togglePause() {
    if (state.status === "running") {
      state.status = "paused";
      stopTimer();
      showOverlay("Paused", "Press Space or click Resume.", "Resume");
      return;
    }

    if (state.status === "paused") {
      state.status = "running";
      lastStepTime = performance.now();
      hideOverlay();
      startTimer();
      return;
    }

    resetAndStart();
  }

  const keyMap = {
    arrowup: "up",
    w: "up",
    arrowdown: "down",
    s: "down",
    arrowleft: "left",
    a: "left",
    arrowright: "right",
    d: "right"
  };

  function onKeyDown(event) {
    const rawKey = event.key;
    const lowerKey = rawKey.toLowerCase();
    const dirName = keyMap[lowerKey];

    if (rawKey === " " || lowerKey.indexOf("arrow") === 0) {
      event.preventDefault();
    }

    if (dirName) {
      if (state.status === "ready" || core.isOver(state)) {
        resetAndStart();
      }
      core.changeDirection(state, dirName);
      return;
    }

    if (lowerKey === "r") {
      resetAndStart();
      return;
    }

    if (rawKey === " ") {
      togglePause();
    }
  }

  if (startBtn) {
    startBtn.addEventListener("click", function () {
      startBtn.blur();
      if (state.status === "paused") {
        togglePause();
      } else {
        resetAndStart();
      }
    });
  }

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("resize", resizeCanvas);

  resizeCanvas();
  updateHud();
  ensureLoop();
  showOverlay("Ready?", "Use arrow keys or WASD. Press Space to pause.", "Start game");
}());