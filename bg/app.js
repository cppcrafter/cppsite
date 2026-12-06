const CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm',
  'https://esm.sh/@imgly/background-removal@1.7.0'
];

const MAX_INPUT_SIDE = 1600;

const dropCard = document.getElementById('dropCard');
const headerStatus = document.getElementById('headerStatus');
const viewStart = document.getElementById('viewStart');
const viewProcessing = document.getElementById('viewProcessing');
const viewResult = document.getElementById('viewResult');

const demoPreviewBox = document.getElementById('demoPreviewBox');
const demoImage = document.getElementById('demoImage');
const btnPickFile = document.getElementById('btnPickFile');
const btnTryDemo = document.getElementById('btnTryDemo');
const modelSelect = document.getElementById('modelSelect');
const startError = document.getElementById('startError');
const fileInput = document.getElementById('fileInput');

const progressLabel = document.getElementById('progressLabel');
const progressFill = document.getElementById('progressFill');
const progressBar = document.getElementById('progressBar');
const progressSub = document.getElementById('progressSub');

const stageWrap = document.getElementById('stageWrap');
const originalLayer = document.getElementById('originalLayer');
const originalImg = document.getElementById('originalImg');
const resultCanvas = document.getElementById('resultCanvas');
const compareDivider = document.getElementById('compareDivider');
const dimensionsInfo = document.getElementById('dimensionsInfo');

const btnNewFile = document.getElementById('btnNewFile');
const btnCopyPng = document.getElementById('btnCopyPng');
const btnDownloadPng = document.getElementById('btnDownloadPng');
const customBgInput = document.getElementById('customBgInput');
const toastEl = document.getElementById('toast');

let imglyModulePromise = null;
let preferredDevicePromise = null;
let preloadedModels = new Set();

let currentMode = 'compare';
let currentBg = 'transparent';
let splitPercent = 50;
let isDraggingSplit = false;

let cutoutBitmap = null;
let originalObjectUrl = null;
let outputFileName = 'cutout.png';
let toastTimer = null;

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2400);
}

function setView(name) {
  viewStart.classList.toggle('hidden', name !== 'start');
  viewProcessing.classList.toggle('hidden', name !== 'processing');
  viewResult.classList.toggle('hidden', name !== 'result');

  if (name === 'start') headerStatus.textContent = '';
  if (name === 'processing') headerStatus.textContent = 'обработка';
  if (name === 'result') headerStatus.textContent = 'готово';
}

function setProgress(pct, label, sub) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  progressFill.style.width = `${clamped}%`;
  progressBar.setAttribute('aria-valuenow', String(clamped));
  if (label) progressLabel.textContent = label;
  if (sub !== undefined) progressSub.textContent = sub;
}

function showError(msg) {
  startError.textContent = msg;
  startError.classList.remove('hidden');
}

function clearError() {
  startError.textContent = '';
  startError.classList.add('hidden');
}

async function detectDevice() {
  if (preferredDevicePromise) return preferredDevicePromise;
  preferredDevicePromise = (async () => {
    try {
      if (navigator.gpu) {
        const adapter = await navigator.gpu.requestAdapter();
        if (adapter) return 'gpu';
      }
    } catch (_) {
      // Fallback to CPU WASM
    }
    return 'cpu';
  })();
  return preferredDevicePromise;
}

async function loadImglyModule() {
  if (imglyModulePromise) return imglyModulePromise;
  imglyModulePromise = (async () => {
    for (const url of CDN_URLS) {
      try {
        const mod = await import(url);
        const removeBackground = mod.removeBackground || mod.default;
        if (typeof removeBackground === 'function') {
          return { removeBackground, preload: mod.preload };
        }
      } catch (_) {
        // Try next CDN
      }
    }
    imglyModulePromise = null;
    throw new Error('Не удалось загрузить модуль нейросети. Проверьте подключение к интернету.');
  })();
  return imglyModulePromise;
}

async function warmUpModel(model) {
  if (preloadedModels.has(model)) return;
  try {
    const [{ preload }, device] = await Promise.all([loadImglyModule(), detectDevice()]);
    if (typeof preload === 'function') {
      await preload({ model, device });
      preloadedModels.add(model);

    }
  } catch (_) {
    // Silent preload failure is fine; main call will handle errors
  }
}

async function prepareFastInput(blob) {
  const bitmap = await createImageBitmap(blob);
  const maxDim = Math.max(bitmap.width, bitmap.height);
  if (maxDim <= MAX_INPUT_SIDE) {
    return { inputBlob: blob, previewUrl: URL.createObjectURL(blob), bitmap };
  }

  const scale = MAX_INPUT_SIDE / maxDim;
  const targetW = Math.round(bitmap.width * scale);
  const targetH = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  bitmap.close();

  const resizedBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return {
    inputBlob: resizedBlob || blob,
    previewUrl: URL.createObjectURL(resizedBlob || blob),
    bitmap: null
  };
}

function renderResultCanvas() {
  if (!cutoutBitmap) return;
  const w = cutoutBitmap.width;
  const h = cutoutBitmap.height;
  resultCanvas.width = w;
  resultCanvas.height = h;
  const ctx = resultCanvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  if (currentBg !== 'transparent') {
    ctx.fillStyle = currentBg;
    ctx.fillRect(0, 0, w, h);
    stageWrap.classList.remove('checkerboard');
    stageWrap.style.backgroundColor = currentBg;
  } else {
    stageWrap.classList.add('checkerboard');
    stageWrap.style.backgroundColor = '#1d1c1a';
  }

  ctx.drawImage(cutoutBitmap, 0, 0);
}

function updateCompareUI() {
  if (currentMode === 'compare') {
    originalLayer.classList.remove('hidden');
    compareDivider.classList.remove('hidden');
    originalLayer.style.clipPath = `inset(0 ${100 - splitPercent}% 0 0)`;
    compareDivider.style.left = `${splitPercent}%`;
  } else if (currentMode === 'original') {
    originalLayer.classList.remove('hidden');
    compareDivider.classList.add('hidden');
    originalLayer.style.clipPath = 'inset(0 0 0 0)';
  } else {
    originalLayer.classList.add('hidden');
    compareDivider.classList.add('hidden');
  }
}

async function runRemovalWithFallback(removeBackground, inputBlob, model, device, onProgress) {
  const baseConfig = {
    model,
    device,
    output: { format: 'image/png', quality: 1.0, type: 'foreground' },
    progress: onProgress
  };

  try {
    return await removeBackground(inputBlob, baseConfig);
  } catch (err) {
    if (device === 'gpu') {
      return await removeBackground(inputBlob, { ...baseConfig, device: 'cpu' });
    }
    throw err;
  }
}

async function processBlob(blob, baseName = 'image') {
  clearError();
  setView('processing');
  const model = modelSelect.value || 'isnet_quint8';
  const isCached = preloadedModels.has(model);
  setProgress(
    isCached ? 25 : 8,
    isCached ? 'Обработка изображения...' : 'Загрузка нейросети...',
    isCached ? 'Используется кэшированная модель' : 'При первом запуске модель кэшируется в браузере'
  );

  try {
    const [{ removeBackground }, device, prepared] = await Promise.all([
      loadImglyModule(),
      detectDevice(),
      prepareFastInput(blob)
    ]);

    if (prepared.bitmap) prepared.bitmap.close();
    if (originalObjectUrl) URL.revokeObjectURL(originalObjectUrl);
    originalObjectUrl = prepared.previewUrl;
    originalImg.src = originalObjectUrl;

    let lastPct = isCached ? 30 : 12;
    const accelLabel = device === 'gpu' ? 'WebGPU' : 'WASM';

    const resultBlob = await runRemovalWithFallback(
      removeBackground,
      prepared.inputBlob,
      model,
      device,
      (key, current, total) => {
        if (total > 0) {
          const ratio = current / total;
          if (key.includes('fetch')) {
            const pct = 12 + ratio * 50;
            lastPct = Math.max(lastPct, pct);
            setProgress(lastPct, 'Загрузка весов модели...', `${Math.round(ratio * 100)}%`);
          } else {
            const pct = 62 + ratio * 34;
            lastPct = Math.max(lastPct, pct);
            setProgress(lastPct, `Удаление фона (${accelLabel})...`, 'Выделяем объект и края');
          }
        }
      }
    );

    preloadedModels.add(model);
    setProgress(98, 'Финализация PNG...', '');
    cutoutBitmap = await createImageBitmap(resultBlob);
    outputFileName = `${baseName.replace(/\.[^/.]+$/, '')}-no-bg.png`;
    dimensionsInfo.textContent = `${cutoutBitmap.width} × ${cutoutBitmap.height} px · ${accelLabel}`;

    currentMode = 'compare';
    splitPercent = 50;
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      const active = btn.dataset.mode === 'compare';
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    renderResultCanvas();
    updateCompareUI();
    setView('result');
  } catch (err) {
    setView('start');
    showError(err?.message || 'Ошибка при обработке изображения.');
  }
}

function handleFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showError('Пожалуйста, выберите изображение (PNG, JPG, WebP).');
    return;
  }
  processBlob(file, file.name);
}

btnPickFile.addEventListener('click', () => fileInput.click());
demoPreviewBox.addEventListener('click', () => fileInput.click());

btnTryDemo.addEventListener('click', async () => {
  try {
    const res = await fetch(demoImage.src);
    const blob = await res.blob();
    await processBlob(blob, 'demo-cat');
  } catch (_) {
    showError('Не удалось загрузить пример изображения.');
  }
});

modelSelect.addEventListener('change', () => {
  warmUpModel(modelSelect.value);
});

fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleFile(file);
  fileInput.value = '';
});

['dragenter', 'dragover'].forEach((evt) => {
  dropCard.addEventListener(evt, (e) => {
    e.preventDefault();
    dropCard.classList.add('is-dragover');
  });
});

['dragleave', 'drop'].forEach((evt) => {
  dropCard.addEventListener(evt, (e) => {
    e.preventDefault();
    dropCard.classList.remove('is-dragover');
  });
});

dropCard.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleFile(file);
});

window.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) handleFile(file);
      break;
    }
  }
});

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentMode = btn.dataset.mode;
    document.querySelectorAll('.seg-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    updateCompareUI();
  });
});

function updateSplitFromClientX(clientX) {
  const rect = stageWrap.getBoundingClientRect();
  if (!rect.width) return;
  splitPercent = Math.max(2, Math.min(98, ((clientX - rect.left) / rect.width) * 100));
  updateCompareUI();
}

stageWrap.addEventListener('pointerdown', (e) => {
  if (currentMode !== 'compare') return;
  isDraggingSplit = true;
  stageWrap.setPointerCapture(e.pointerId);
  updateSplitFromClientX(e.clientX);
});

stageWrap.addEventListener('pointermove', (e) => {
  if (!isDraggingSplit) return;
  updateSplitFromClientX(e.clientX);
});

stageWrap.addEventListener('pointerup', () => {
  isDraggingSplit = false;
});

document.querySelectorAll('.swatch').forEach((swatch) => {
  swatch.addEventListener('click', () => {
    currentBg = swatch.dataset.bg;
    document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('is-active'));
    swatch.classList.add('is-active');
    renderResultCanvas();
  });
});

customBgInput.addEventListener('input', (e) => {
  currentBg = e.target.value;
  document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('is-active'));
  renderResultCanvas();
});

btnNewFile.addEventListener('click', () => {
  setView('start');
});

btnDownloadPng.addEventListener('click', () => {
  resultCanvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outputFileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('PNG сохранён');
  }, 'image/png');
});

btnCopyPng.addEventListener('click', async () => {
  try {
    const blob = await new Promise((resolve) => resultCanvas.toBlob(resolve, 'image/png'));
    if (!blob || !navigator.clipboard?.write) {
      throw new Error('Clipboard API недоступен');
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    showToast('Скопировано в буфер обмена');
  } catch (_) {
    showToast('Копирование недоступно — используйте «Скачать PNG»');
  }
});

// Background preload after initial paint so first run feels instant
setTimeout(() => warmUpModel(modelSelect.value || 'isnet_quint8'), 700);
