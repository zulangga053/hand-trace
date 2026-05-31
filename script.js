(function() {
  'use strict';

  // ======================
  // LOGGER
  // ======================
  const log = {
    info: msg => console.log('✅', msg),
    warn: msg => console.warn('⚠️', msg),
    error: (msg, e) => console.error('❌', msg, e || '')
  };

  window.addEventListener('error', e => log.error('Global error:', e.message));

  // ======================
  // DOM REFS
  // ======================
  const videoEl = document.querySelector('.input_video');
  const bgCanvas = document.getElementById('bg_canvas');
  const drawCanvas = document.getElementById('draw_canvas');
  const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true });
  const drawCtx = drawCanvas.getContext('2d', { willReadFrequently: true });
  const cursorDot = document.getElementById('cursor-dot');
  const penDot = document.getElementById('pen-dot');
  const colorSwatch = document.getElementById('colorSwatch');
  const colorPicker = document.getElementById('colorPicker');
  const flashEl = document.getElementById('flash');
  const loadingOverlay = document.getElementById('loading-overlay');
  const cameraError = document.getElementById('camera-error');
  const toast = document.getElementById('toast');
  const brushSizeEl = document.getElementById('brushSize');

  // ======================
  // CANVAS SETUP (HiDPI)
  // ======================
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let canvasW = 0, canvasH = 0;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasW = window.innerWidth;
    canvasH = window.innerHeight;
    bgCanvas.width = drawCanvas.width = canvasW * dpr;
    bgCanvas.height = drawCanvas.height = canvasH * dpr;
    bgCanvas.style.width = drawCanvas.style.width = canvasW + 'px';
    bgCanvas.style.height = drawCanvas.style.height = canvasH + 'px';
    bgCtx.setTransform(1, 0, 0, 1, 0, 0);
    drawCtx.setTransform(1, 0, 0, 1, 0, 0);
    redrawAll();
  }

  function redrawAll() {
    drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawCtx.clearRect(0, 0, canvasW, canvasH);
    strokes.forEach(s => drawStroke(drawCtx, s.points, s.color, s.width));
    drawStroke(drawCtx, currentStroke, penColor, brushSize);
    updateAndDrawParticles(drawCtx, dpr);
    drawTextHistory(drawCtx);
  }

  // ======================
  // STATE
  // ======================
  let customText = 'Ramadan Mubarak';
  let currentLetterIndex = 0;
  let animationActive = false;
  let lastLetterTime = 0;
  const letterDelay = 100;

  let writingMode = false;
  let penColor = '#06e7f7';
  let brushSize = 7;
  let lastClearTime = 0;
  let lastColorTime = 0;

  let strokes = [];
  let currentStroke = [];
  let particles = [];
  let textHistory = [];
  const MAX_PARTICLES = 500;

  // Undo / Redo
  let undoStack = [];
  let redoStack = [];
  const MAX_UNDO = 50;

  let smoothX = 0;
  let smoothY = 0;
  const smoothFactor = 0.55;

  let currentGesture = 'idle';
  let cameraReady = false;

  resize();
  window.addEventListener('resize', resize);

  // ======================
  // TOAST
  // ======================
  let toastTimer = null;

  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2000);
  }

  // ======================
  // CURSOR
  // ======================
  document.addEventListener('mousemove', e => {
    cursorDot.style.left = e.clientX + 'px';
    cursorDot.style.top = e.clientY + 'px';
  });

  // ======================
  // COLOR PICKER
  // ======================
  colorPicker.addEventListener('input', () => {
    penColor = colorPicker.value;
    updatePenUI();
  });

  function updatePenUI() {
    penDot.style.background = penColor;
    penDot.style.boxShadow = `0 0 10px ${penColor}, 0 0 20px ${penColor}40`;
    colorSwatch.style.background = penColor;
    colorSwatch.style.boxShadow = `0 0 14px ${penColor}80`;
  }
  updatePenUI();

  // ======================
  // BRUSH SIZE
  // ======================
  document.getElementById('brushDown').addEventListener('click', () => {
    brushSize = Math.max(2, brushSize - 2);
    brushSizeEl.textContent = brushSize;
    document.getElementById('brush-size-label').textContent = `| Tebal: ${brushSize}px`;
  });

  document.getElementById('brushUp').addEventListener('click', () => {
    brushSize = Math.min(40, brushSize + 2);
    brushSizeEl.textContent = brushSize;
    document.getElementById('brush-size-label').textContent = `| Tebal: ${brushSize}px`;
  });

  // ======================
  // FLASH
  // ======================
  function flashScreen() {
    flashEl.style.opacity = '0.18';
    setTimeout(() => { flashEl.style.opacity = '0'; }, 150);
  }

  // ======================
  // GESTURE HUD
  // ======================
  function setGestureBadge(mode) {
    if (mode === currentGesture) return;
    currentGesture = mode;
    ['write', 'clear', 'text', 'color', 'idle'].forEach(id => {
      document.getElementById('badge-' + id).classList.remove('active');
    });
    document.getElementById('badge-' + mode).classList.add('active');
  }

  // ======================
  // MEDIAPIPE HANDS
  // ======================
  let hands = null;
  let modelReady = false;

  try {
    if (typeof Hands === 'undefined') {
      throw new Error('MediaPipe Hands library not loaded');
    }

    hands = new Hands({
      locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}`
    });

    hands.setOptions({
      maxNumHands: 1,
      modelComplexity: 1,
      minDetectionConfidence: 0.75,
      minTrackingConfidence: 0.75
    });

    hands.onResults(onResults);
    modelReady = true;
  } catch (err) {
    log.error('MediaPipe init failed', err);
  }

  // ======================
  // CAMERA BACKGROUND
  // ======================
  let videoDrawW = 0, videoDrawH = 0, videoOffX = 0, videoOffY = 0;

  function updateVideoLayout() {
    if (!videoEl.videoWidth) return;
    const videoAspect = videoEl.videoWidth / videoEl.videoHeight;
    const canvasAspect = canvasW / canvasH;
    if (videoAspect > canvasAspect) {
      videoDrawW = canvasW;
      videoDrawH = canvasW / videoAspect;
      videoOffX = 0;
      videoOffY = (canvasH - videoDrawH) / 2;
    } else {
      videoDrawH = canvasH;
      videoDrawW = canvasH * videoAspect;
      videoOffX = (canvasW - videoDrawW) / 2;
      videoOffY = 0;
    }
  }

  function drawCamera() {
    updateVideoLayout();
    bgCtx.save();
    bgCtx.scale(-1, 1);
    bgCtx.translate(-canvasW * dpr, 0);
    bgCtx.drawImage(videoEl, videoOffX * dpr, videoOffY * dpr, videoDrawW * dpr, videoDrawH * dpr);
    bgCtx.restore();
  }

  // ======================
  // GESTURE CHECKS
  // ======================
  function isIndexFingerOnly(l) {
    return l[8].y < l[6].y &&
      l[12].y > l[10].y &&
      l[16].y > l[14].y &&
      l[20].y > l[18].y;
  }

  function isHandOpen(l) {
    return l[8].y < l[6].y &&
      l[12].y < l[10].y &&
      l[16].y < l[14].y &&
      l[20].y < l[18].y;
  }

  function isTwoFingersUp(l) {
    const indexUp = l[8].y < l[6].y;
    const middleUp = l[12].y < l[10].y;
    const ringDown = l[16].y > l[14].y - 0.02;
    const pinkyDown = l[20].y > l[18].y - 0.02;
    return indexUp && middleUp && ringDown && pinkyDown;
  }

  function isThreeFingersUp(l) {
    return l[8].y < l[6].y &&
      l[12].y < l[10].y &&
      l[16].y < l[14].y &&
      l[20].y > l[18].y;
  }

  // ======================
  // STROKE SYSTEM
  // ======================
  function addSmoothPoint(x, y) {
    if (currentStroke.length === 0) {
      currentStroke.push({ x, y });
      return;
    }
    const last = currentStroke[currentStroke.length - 1];
    const dx = x - last.x;
    const dy = y - last.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const steps = Math.ceil(dist / 4);
    for (let i = 1; i <= steps; i++) {
      currentStroke.push({
        x: last.x + dx * i / steps,
        y: last.y + dy * i / steps
      });
    }
  }

  function drawStroke(ctx, points, color, width) {
    if (points.length < 2) return;
    const w = width || 7;
    ctx.save();
    ctx.lineWidth = w;
    ctx.strokeStyle = color || penColor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = color || penColor;
    ctx.shadowBlur = Math.min(w * 2, 20);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length - 1; i++) {
      const mx = (points[i].x + points[i + 1].x) / 2;
      const my = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, mx, my);
    }
    ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);
    ctx.stroke();
    ctx.restore();
  }

  // ======================
  // PARTICLE SYSTEM
  // ======================
  class Particle {
    constructor(x, y, color, type = 'trail') {
      this.x = x;
      this.y = y;
      this.type = type;
      this.color = color;
      if (type === 'burst') {
        this.size = Math.random() * 6 + 3;
        this.life = 80 + Math.random() * 40;
        this.maxLife = this.life;
        this.speedX = (Math.random() - 0.5) * 8;
        this.speedY = (Math.random() - 0.5) * 8;
        this.gravity = 0.18;
        this.decay = 0.94;
      } else {
        this.size = Math.random() * 3.5 + 1.5;
        this.life = 40 + Math.random() * 20;
        this.maxLife = this.life;
        this.speedX = (Math.random() - 0.5) * 2.5;
        this.speedY = (Math.random() - 0.5) * 2.5 - 0.5;
        this.decay = 0.96;
      }
    }
    update() {
      this.x += this.speedX;
      this.y += this.speedY;
      if (this.type === 'burst') this.speedY += this.gravity;
      this.speedX *= this.decay;
      this.speedY *= this.decay;
      this.life--;
      this.size *= 0.98;
    }
    draw(ctx, scale) {
      const alpha = Math.max(0, this.life / this.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = this.color;
      ctx.shadowColor = this.color;
      ctx.shadowBlur = this.type === 'burst' ? 20 : 8;
      ctx.beginPath();
      ctx.arc(this.x, this.y, Math.max(0, this.size), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function spawnBurst(x, y, color, count = 18) {
    // Cap total particles
    if (particles.length >= MAX_PARTICLES) {
      particles.splice(0, Math.min(count, particles.length - MAX_PARTICLES + count));
    }
    for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
      particles.push(new Particle(x, y, color, 'burst'));
    }
  }

  function updateAndDrawParticles(ctx, scale) {
    for (let i = particles.length - 1; i >= 0; i--) {
      particles[i].update();
      particles[i].draw(ctx, scale);
      if (particles[i].life <= 0) particles.splice(i, 1);
    }
  }

  // ======================
  // TEXT HISTORY RENDER
  // ======================
  function drawTextHistory(ctx) {
    textHistory.forEach(t => {
      const age = Date.now() - t.born;
      const alpha = Math.min(1, age / 300);
      const sc = 0.85 + 0.15 * Math.min(1, age / 200);

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = alpha;
      ctx.font = `bold ${Math.round(58 * sc * dpr)}px 'Cinzel Decorative', serif`;
      ctx.shadowColor = t.color || '#f5c842';
      ctx.shadowBlur = 28;
      ctx.lineWidth = 6 * dpr;
      ctx.strokeStyle = t.color || '#f5c842';
      ctx.lineJoin = 'round';
      ctx.strokeText(t.text, t.x * dpr, t.y * dpr);
      ctx.fillStyle = t.color || '#f5c842';
      ctx.fillText(t.text, t.x * dpr, t.y * dpr);
      ctx.restore();
    });
  }

  // ======================
  // SAVE STATE FOR UNDO
  // ======================
  function saveState() {
    undoStack.push({
      strokes: strokes.map(s => ({
        points: s.points.map(p => ({ ...p })),
        color: s.color,
        width: s.width
      })),
      textHistory: textHistory.map(t => ({ ...t }))
    });
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack = [];
  }

  // ======================
  // MAIN HAND RESULT
  // ======================
  function onResults(results) {
    drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawCtx.clearRect(0, 0, canvasW, canvasH);

    if (!results.multiHandLandmarks?.length) {
      writingMode = false;
      setGestureBadge('idle');
      strokes.forEach(s => drawStroke(drawCtx, s.points, s.color, s.width));
      drawStroke(drawCtx, currentStroke, penColor, brushSize);
      updateAndDrawParticles(drawCtx, dpr);
      drawTextHistory(drawCtx);
      return;
    }

    const landmarks = results.multiHandLandmarks[0];

    // Mirror + aspect-correct landmarks for display
    // drawConnectors does x * canvas.width (= x * canvasW * dpr), and CTM = scale(dpr)
    // So pixel_x = x * canvasW * dpr * dpr = cssX * dpr  →  x = cssX / (canvasW * dpr)
    const mirrored = landmarks.map(l => ({
      ...l,
      x: ((1 - l.x) * videoDrawW + videoOffX) / (canvasW * dpr),
      y: (l.y * videoDrawH + videoOffY) / (canvasH * dpr)
    }));

    drawConnectors(drawCtx, mirrored, HAND_CONNECTIONS, {
      color: 'rgba(6,231,247,0.45)',
      lineWidth: 2
    });
    drawLandmarks(drawCtx, mirrored, {
      color: 'rgba(245,200,66,0.8)',
      fillColor: 'rgba(245,200,66,0.2)',
      lineWidth: 1,
      radius: 3
    });

    // Index fingertip (mirrored + aspect ratio corrected)
    const ix = landmarks[8];
    const rx = (1 - ix.x) * videoDrawW + videoOffX;
    const ry = ix.y * videoDrawH + videoOffY;

    // NaN guard
    if (rx <= 0 || ry <= 0 || !isFinite(rx) || !isFinite(ry)) {
      strokes.forEach(s => drawStroke(drawCtx, s.points, s.color, s.width));
      drawStroke(drawCtx, currentStroke, penColor, brushSize);
      updateAndDrawParticles(drawCtx, dpr);
      drawTextHistory(drawCtx);
      return;
    }

    smoothX += (rx - smoothX) * smoothFactor;
    smoothY += (ry - smoothY) * smoothFactor;

    // Fingertip glow
    drawCtx.save();
    drawCtx.shadowColor = penColor;
    drawCtx.shadowBlur = 28;
    drawCtx.fillStyle = penColor;
    drawCtx.globalAlpha = 0.85;
    drawCtx.beginPath();
    drawCtx.arc(smoothX, smoothY, 7, 0, Math.PI * 2);
    drawCtx.fill();
    drawCtx.restore();

    // Gesture detection
    const oneFinger = isIndexFingerOnly(landmarks);
    const twoFingers = isTwoFingersUp(landmarks);
    const openHand = isHandOpen(landmarks);
    const threeF = isThreeFingersUp(landmarks);

    const now = Date.now();

    // ——— CLEAR (2 fingers) ———
    if (twoFingers && now - lastClearTime > 900) {
      saveState();
      spawnBurst(canvasW / 2, canvasH / 2, '#e84040', 40);
      strokes = [];
      currentStroke = [];
      textHistory = [];
      particles = [];
      animationActive = false;
      currentLetterIndex = 0;
      flashScreen();
      lastClearTime = now;
      setGestureBadge('clear');
      showToast('Kanvas dibersihkan ✨');
    }

    // ——— PEN UP ———
    if (!oneFinger && !twoFingers && currentStroke.length > 0) {
      saveState();
      strokes.push({ points: [...currentStroke], color: penColor, width: brushSize });
      spawnBurst(smoothX, smoothY, penColor, 12);
      currentStroke = [];
    }

    writingMode = oneFinger;

    // ——— WRITING (1 finger) ———
    if (writingMode && !twoFingers && !openHand && !threeF) {
      addSmoothPoint(smoothX, smoothY);
      if (particles.length < MAX_PARTICLES) {
        particles.push(new Particle(smoothX, smoothY, penColor, 'trail'));
      }
      setGestureBadge('write');
    }

    // ——— DRAW ALL ———
    strokes.forEach(s => drawStroke(drawCtx, s.points, s.color, s.width));
    drawStroke(drawCtx, currentStroke, penColor, brushSize);

    // ——— PARTICLES ———
    updateAndDrawParticles(drawCtx, dpr);

    // ——— TEXT HISTORY ———
    drawTextHistory(drawCtx);

    // ——— TEXT MODE (open hand) ———
    if (openHand && !twoFingers && !threeF) {
      animationActive = true;
      setGestureBadge('text');
    }

    if (animationActive && currentLetterIndex < customText.length && now - lastLetterTime > letterDelay) {
      currentLetterIndex++;
      lastLetterTime = now;

      if (textHistory.length > 0 && !textHistory[textHistory.length - 1].locked) {
        textHistory.pop();
      }

      const isComplete = currentLetterIndex >= customText.length;
      textHistory.push({
        text: customText.substring(0, currentLetterIndex),
        x: smoothX,
        y: smoothY,
        color: penColor,
        born: Date.now(),
        locked: isComplete
      });

      if (isComplete) {
        animationActive = false;
        showToast('Teks selesai ✨');
      }
    }

    // ——— COLOR CHANGE (3 fingers) ———
    if (threeF && !twoFingers && now - lastColorTime > 400) {
      penColor = '#' + Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0');
      colorPicker.value = penColor;
      updatePenUI();
      lastColorTime = now;
      spawnBurst(smoothX, smoothY, penColor, 20);
      setGestureBadge('color');
      showToast('Warna diganti 🎨');
    }

    // ——— IDLE ———
    if (!oneFinger && !twoFingers && !openHand && !threeF) {
      setGestureBadge('idle');
    }
  }

  // ======================
  // UI FUNCTIONS
  // ======================
  document.getElementById('applyBtn').addEventListener('click', () => {
    const val = document.getElementById('textInput').value.trim();
    if (val) {
      customText = val;
      currentLetterIndex = 0;
      animationActive = false;
      showToast('Teks diterapkan ✦');
    }
  });

  document.getElementById('textInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('applyBtn').click();
  });

  document.getElementById('clearBtn').addEventListener('click', () => {
    saveState();
    clearDrawing();
    showToast('Kanvas dibersihkan ✨');
  });

  document.getElementById('undoBtn').addEventListener('click', () => {
    if (undoStack.length === 0) {
      showToast('Tidak ada yang di-undo');
      return;
    }
    redoStack.push({
      strokes: strokes.map(s => ({
        points: s.points.map(p => ({ ...p })),
        color: s.color,
        width: s.width
      })),
      textHistory: textHistory.map(t => ({ ...t }))
    });
    const state = undoStack.pop();
    strokes = state.strokes;
    textHistory = state.textHistory;
    currentStroke = [];
    showToast('Undo ↩');
  });

  document.getElementById('redoBtn').addEventListener('click', () => {
    if (redoStack.length === 0) {
      showToast('Tidak ada yang di-redo');
      return;
    }
    undoStack.push({
      strokes: strokes.map(s => ({
        points: s.points.map(p => ({ ...p })),
        color: s.color,
        width: s.width
      })),
      textHistory: textHistory.map(t => ({ ...t }))
    });
    const state = redoStack.pop();
    strokes = state.strokes;
    textHistory = state.textHistory;
    currentStroke = [];
    showToast('Redo ↪');
  });

  document.getElementById('saveBtn').addEventListener('click', () => {
    // Merge both canvases into one
    const merged = document.createElement('canvas');
    merged.width = canvasW * dpr;
    merged.height = canvasH * dpr;
    const mCtx = merged.getContext('2d');
    mCtx.drawImage(bgCanvas, 0, 0);
    mCtx.drawImage(drawCanvas, 0, 0);

    const link = document.createElement('a');
    link.download = 'ramadan-hand-art-' + Date.now() + '.png';
    link.href = merged.toDataURL('image/png');
    link.click();
    showToast('Gambar disimpan 💾');
  });

  document.getElementById('colorPicker').addEventListener('input', () => {
    penColor = document.getElementById('colorPicker').value;
    updatePenUI();
  });

  function clearDrawing() {
    strokes = [];
    currentStroke = [];
    textHistory = [];
    particles = [];
    animationActive = false;
    currentLetterIndex = 0;
  }

  // ======================
  // CAMERA START (native)
  // ======================
  let processingFrame = false;

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 1280, height: 720 }
      });

      videoEl.srcObject = stream;
      await videoEl.play();

      cameraReady = true;
      loadingOverlay.classList.add('hidden');
      log.info('Camera started ✦');

      if (!modelReady || !hands) {
        log.warn('MediaPipe not available, running in camera-only mode');
      }

      // Start MediaPipe processing loop (non-concurrent)
      function processFrame() {
        if (!videoEl.paused && videoEl.readyState >= 2 && !processingFrame) {
          processingFrame = true;
          drawCamera();
          if (modelReady && hands) {
            hands.send({ image: videoEl })
              .catch(err => log.error('Hands error', err))
              .finally(() => { processingFrame = false; });
          } else {
            processingFrame = false;
          }
        }
        requestAnimationFrame(processFrame);
      }
      processFrame();

    } catch (err) {
      log.error('Camera failed', err);
      loadingOverlay.classList.add('hidden');
      cameraError.style.display = 'flex';
    }
  }

  // Loading timeout
  setTimeout(() => {
    if (!cameraReady) {
      log.warn('Camera start timeout');
      loadingOverlay.classList.add('hidden');
      cameraError.style.display = 'flex';
    }
  }, 15000);

  startCamera();

  document.getElementById('retryBtn').addEventListener('click', () => {
    cameraError.style.display = 'none';
    loadingOverlay.classList.remove('hidden');
    location.reload();
  });

    log.info('HandTrace loaded ✦');

})();
