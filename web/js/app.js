// WallSnap web app: Photo Estimate, Measure Assist, AR Tape, Results, History.
import {
  REF_PRESETS, scaleFromReference, measurePx, formatFtIn, combineWalls, roomFromCorners,
} from './math.js';
import { floorPlanSvg } from './plan.js';
import { loadHistory, saveRoom, deleteRoom, newId, roomToJson } from './storage.js';
import { createUpdater } from './updater.js';
import { APP_VERSION } from './version.js';
import { createInstaller } from './install.js';
import { shareApp, SHARE_URL } from './share.js';
import { openCamera, stopStream, attachStream, CameraError, cameraMessage } from './camera.js';

const $ = (id) => document.getElementById(id);
const COLORS = { ref: '#A78BFA', wall: '#22D3EE', height: '#F59E0B' };
const METHOD_LABEL = { 'photo-estimate': 'Photo Estimate', 'measure-assist': 'Measure Assist', 'ar-tape': 'AR Tape' };

const state = {
  screen: 'home',
  photo: { image: null, points: [], walls: [], stream: null },
  measure: { ref: [], seg: [], mode: 'scale', scale: null, frozen: null, stream: null, room: { lengthIn: null, widthIn: null, heightIn: null }, measurements: [] },
  ar: { session: null, corners: [], ceiling: null, nextIsCeiling: false, lastHit: null, hitSource: null, refSpace: null },
  result: null,
};

/* ---------- helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function fillRefSelect(sel) {
  sel.innerHTML = '';
  for (const p of REF_PRESETS) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.label;
    sel.appendChild(o);
  }
}

function refInches(prefix) {
  const id = $(prefix + '-ref').value;
  const preset = REF_PRESETS.find((p) => p.id === id);
  if (preset && preset.inches) return preset.inches;
  const v = parseFloat($(prefix + '-custom').value);
  const unit = $(prefix + '-custom-unit').value;
  if (!(v > 0)) return null;
  return unit === 'ft' ? v * 12 : unit === 'cm' ? v / 2.54 : v;
}

function refLabel(prefix) {
  const id = $(prefix + '-ref').value;
  const preset = REF_PRESETS.find((p) => p.id === id);
  if (preset && preset.inches) return preset.label;
  const inches = refInches(prefix);
  return inches ? 'Custom (' + formatFtIn(inches) + ')' : 'Custom';
}

function bindRefCustom(prefix) {
  const sel = $(prefix + '-ref');
  fillRefSelect(sel);
  sel.addEventListener('change', () => { $(prefix + '-custom-wrap').hidden = sel.value !== 'custom'; });
}

/* Map a pointer event on a canvas to the canvas's internal pixel coordinates. */
function canvasPoint(canvas, e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height) };
}

/* Draw image with "contain" into canvas; returns the transform {dx, dy, s}. */
function drawContain(ctx, img, cw, ch) {
  const s = Math.min(cw / img.width, ch / img.height);
  const dw = img.width * s, dh = img.height * s;
  const dx = (cw - dw) / 2, dy = (ch - dh) / 2;
  ctx.fillStyle = '#050914';
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(img, dx, dy, dw, dh);
  return { dx, dy, s };
}

function drawMarker(ctx, p, color, label) {
  ctx.save();
  ctx.lineWidth = 3;
  ctx.strokeStyle = color;
  ctx.fillStyle = 'rgba(11,18,32,.6)';
  ctx.beginPath(); ctx.arc(p.x, p.y, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(p.x - 18, p.y); ctx.lineTo(p.x + 18, p.y); ctx.moveTo(p.x, p.y - 18); ctx.lineTo(p.x, p.y + 18); ctx.stroke();
  if (label) {
    ctx.font = '600 15px "Space Grotesk", Inter, sans-serif';
    ctx.fillStyle = color;
    ctx.fillText(label, p.x + 16, p.y - 14);
  }
  ctx.restore();
}

function drawSegment(ctx, a, b, color, label) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 6]);
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  ctx.restore();
  if (label) {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    ctx.save();
    ctx.font = '600 18px "Space Grotesk", Inter, sans-serif';
    const w = ctx.measureText(label).width + 18;
    ctx.fillStyle = 'rgba(11,18,32,.85)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    roundRect(ctx, mx - w / 2, my - 32, w, 28, 8); ctx.fill(); ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(label, mx, my - 12);
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitCanvasToStage(canvas, stage) {
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

/* ---------- navigation ---------- */
const SCREENS = ['home', 'photo', 'measure', 'ar', 'results', 'history', 'about'];
function go(name) {
  if (!SCREENS.includes(name)) name = 'home';
  if (state.screen === 'measure' && name !== 'measure') stopCamera();
  if (state.screen === 'ar' && name !== 'ar') endAr();
  state.screen = name;
  for (const s of SCREENS) $('screen-' + s).classList.toggle('active', s === name);
  if (name === 'home') renderHomeHistory();
  if (name === 'history') renderHistory();
  if (name === 'photo') renderPhoto();
  if (name === 'measure') renderMeasure();
  if (name === 'results') renderResults();
  updateActionBar();
  window.scrollTo({ top: 0 });
}

/* ---------- sticky action bar (mobile) ---------- */
function updateActionBar() {
  const bar = $('actionbar');
  bar.innerHTML = '';
  let buttons = [];
  if (state.screen === 'photo') {
    buttons = [
      { label: 'Save wall', cls: 'primary', src: 'photo-add-wall' },
      { label: 'See results', cls: '', src: 'photo-finish' },
    ];
  } else if (state.screen === 'measure') {
    buttons = [{ label: 'See results', cls: 'primary', src: 'measure-finish' }];
  } else if (state.screen === 'ar') {
    buttons = [{ label: 'See results', cls: 'primary', src: 'ar-finish' }];
  } else if (state.screen === 'results') {
    buttons = [
      { label: 'Save', cls: 'primary', src: 'res-save' },
      { label: 'Share', cls: '', src: 'res-share' },
    ];
  }
  bar.classList.toggle('show', buttons.length > 0);
  for (const b of buttons) {
    const src = $(b.src);
    const btn = document.createElement('button');
    btn.className = 'btn ' + b.cls;
    btn.textContent = b.label;
    btn.disabled = src.disabled;
    btn.addEventListener('click', () => src.click());
    bar.appendChild(btn);
  }
}

/* ---------- Photo Estimate ---------- */
const PHOTO_STEPS = [
  'Step 1 · Add a wall photo',
  'Step 2 · Tap both ends of the reference object',
  'Step 3 · Tap the left and right edges of the wall',
  'Step 4 · Tap the floor line and the ceiling line',
  'Done · Save this wall or add another',
];

function photoStageIndex() {
  const n = state.photo.points.length;
  if (!state.photo.image) return 0;
  if (n < 2) return 1;
  if (n < 4) return 2;
  if (n < 6) return 3;
  return 4;
}

function photoScale() {
  const p = state.photo.points;
  const inches = refInches('photo');
  if (p.length < 2 || !inches) return null;
  try { return scaleFromReference(p[0], p[1], inches); } catch { return null; }
}

function photoWallEstimate() {
  const p = state.photo.points;
  const s = photoScale();
  if (!s) return { lengthIn: null, heightIn: null };
  return {
    lengthIn: p.length >= 4 ? measurePx(p[2], p[3], s) : null,
    heightIn: p.length >= 6 ? measurePx(p[4], p[5], s) : null,
  };
}

function renderPhoto() {
  const canvas = $('photo-canvas');
  const stage = $('photo-stage');
  fitCanvasToStage(canvas, stage);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  $('photo-empty').hidden = !!state.photo.image;
  if (state.photo.image) drawContain(ctx, state.photo.image, canvas.width, canvas.height);
  const p = state.photo.points;
  const s = photoScale();
  const groups = [
    { idx: [0, 1], color: COLORS.ref, label: refInches('photo') ? formatFtIn(refInches('photo')) : 'ref' },
    { idx: [2, 3], color: COLORS.wall, label: s && p.length >= 4 ? formatFtIn(measurePx(p[2], p[3], s)) : '' },
    { idx: [4, 5], color: COLORS.height, label: s && p.length >= 6 ? formatFtIn(measurePx(p[4], p[5], s)) : '' },
  ];
  for (const g of groups) {
    const a = p[g.idx[0]], b = p[g.idx[1]];
    if (a && b) drawSegment(ctx, a, b, g.color, g.label);
    if (a) drawMarker(ctx, a, g.color);
    if (b) drawMarker(ctx, b, g.color);
  }
  const si = photoStageIndex();
  $('photo-step-label').textContent = PHOTO_STEPS[si];
  const hint = $('photo-hint');
  hint.hidden = !state.photo.image || si === 4;
  hint.textContent = PHOTO_STEPS[si].replace(/^Step \d · /, '');
  const steps = $('photo-steps').children;
  for (let i = 0; i < steps.length; i++) {
    steps[i].className = i < si ? 'done' : i === si ? 'current' : '';
  }
  const est = photoWallEstimate();
  $('photo-wall-len').textContent = est.lengthIn ? formatFtIn(est.lengthIn) : '—';
  $('photo-wall-hgt').textContent = est.heightIn ? formatFtIn(est.heightIn) : '—';
  $('photo-add-wall').disabled = !(est.lengthIn || est.heightIn);
  $('photo-finish').disabled = state.photo.walls.length === 0;
  $('photo-wall-label').textContent = 'Wall ' + Math.min(state.photo.walls.length + 1, 4) + ' of up to 4';
  renderWallList();
  updateActionBar();
}

function renderWallList() {
  const ul = $('photo-walls');
  ul.innerHTML = '';
  if (!state.photo.walls.length) {
    ul.innerHTML = '<li class="sub" style="display:block">No walls saved yet. Two opposite pairs (4 walls) give the best estimate.</li>';
    return;
  }
  state.photo.walls.forEach((w, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<span>Wall ' + (i + 1) + (i % 2 === 0 ? ' · length side' : ' · width side') + '</span>' +
      '<span class="wv">' + (w.lengthIn ? formatFtIn(w.lengthIn) : '—') + ' × ' + (w.heightIn ? formatFtIn(w.heightIn) : '—') + ' high</span>';
    const del = document.createElement('button');
    del.textContent = '✕';
    del.setAttribute('aria-label', 'Remove wall ' + (i + 1));
    del.addEventListener('click', () => { state.photo.walls.splice(i, 1); renderPhoto(); });
    li.appendChild(del);
    ul.appendChild(li);
  });
}

async function loadImageFile(file) {
  if (!file) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    // Downscale very large photos to keep memory low.
    const max = 2000;
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}


/* ---------- shared camera UI (v0.2.1) ---------- */
function showCamError(prefix, msg) {
  const box = $(prefix + '-cam-error');
  $(prefix + '-cam-error-msg').textContent = msg;
  box.hidden = false;
  toast(msg);
  try { box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch {}
}
function hideCamError(prefix) { $(prefix + '-cam-error').hidden = true; }
function setBusy(btn, busy, label) {
  if (!btn.dataset.label) btn.dataset.label = btn.innerHTML;
  btn.classList.toggle('busy', busy);
  btn.innerHTML = busy ? label : btn.dataset.label;
}
function camErrMsg(err) {
  return err instanceof CameraError ? err.message : cameraMessage('unknown');
}

async function startPhotoCamera() {
  const btn = $('photo-camera-btn');
  hideCamError('photo');
  setBusy(btn, true, 'Starting camera…');
  try {
    stopStream(state.photo.stream);
    const stream = await openCamera();
    state.photo.stream = stream;
    $('photo-live').hidden = false;
    await attachStream($('photo-video'), stream);
  } catch (err) {
    stopPhotoCamera();
    showCamError('photo', camErrMsg(err));
  } finally {
    setBusy(btn, false);
  }
}
function stopPhotoCamera() {
  stopStream(state.photo.stream);
  state.photo.stream = null;
  $('photo-video').srcObject = null;
  $('photo-live').hidden = true;
}

function bindPhoto() {
  $('photo-camera-btn').addEventListener('click', startPhotoCamera);
  $('photo-cam-retry').addEventListener('click', startPhotoCamera);
  $('photo-live-cancel').addEventListener('click', stopPhotoCamera);
  $('photo-snap').addEventListener('click', () => {
    const v = $('photo-video');
    if (!v.videoWidth) { showCamError('photo', cameraMessage('timeout')); return; }
    const MAX = 2400;
    const s = Math.min(1, MAX / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    stopPhotoCamera();
    state.photo.image = c;
    state.photo.points = [];
    renderPhoto();
    toast('Photo captured.');
  });
  $('photo-upload-btn').addEventListener('click', () => $('photo-file').click());
  for (const id of ['photo-capture', 'photo-file']) {
    $(id).addEventListener('change', async (e) => {
      hideCamError('photo');
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        state.photo.image = await loadImageFile(file);
        state.photo.points = [];
        renderPhoto();
      } catch {
        toast('Could not open that photo.');
      }
    });
  }
  $('photo-canvas').addEventListener('pointerdown', (e) => {
    if (!state.photo.image || state.photo.points.length >= 6) return;
    state.photo.points.push(canvasPoint($('photo-canvas'), e));
    renderPhoto();
  });
  $('photo-undo').addEventListener('click', () => { state.photo.points.pop(); renderPhoto(); });
  $('photo-reset').addEventListener('click', () => { state.photo.points = []; renderPhoto(); });
  for (const id of ['photo-ref', 'photo-custom', 'photo-custom-unit']) $(id).addEventListener('input', renderPhoto);
  $('photo-add-wall').addEventListener('click', () => {
    const est = photoWallEstimate();
    if (!(est.lengthIn || est.heightIn)) return;
    if (state.photo.walls.length >= 4) { toast('You already saved 4 walls.'); return; }
    state.photo.walls.push({ ...est, reference: refLabel('photo') });
    state.photo.points = [];
    state.photo.image = null;
    toast('Wall ' + state.photo.walls.length + ' saved.');
    renderPhoto();
  });
  $('photo-finish').addEventListener('click', () => {
    if (!state.photo.walls.length) return;
    const c = combineWalls(state.photo.walls);
    setResult({
      method: 'photo-estimate',
      lengthIn: c.lengthIn, widthIn: c.widthIn, heightIn: c.heightIn, areaSqFt: c.areaSqFt,
      walls: state.photo.walls.map((w, i) => ({ ...w, label: 'Wall ' + (i + 1) })),
      notes: c.notes,
    });
    go('results');
  });
}

/* ---------- Measure Assist ---------- */
async function startCamera() {
  const btn = $('measure-start-cam');
  if (state.measure.stream) return;
  hideCamError('measure');
  setBusy(btn, true, 'Starting camera…');
  $('measure-empty-text').textContent = 'Starting camera…';
  try {
    const stream = await openCamera();
    state.measure.stream = stream;
    state.measure.frozen = null;
    const v = $('measure-video');
    v.style.visibility = '';
    await attachStream(v, stream);
    $('measure-empty').hidden = true;
    setBusy(btn, false);
    btn.textContent = 'Camera on';
    btn.disabled = true;
    renderMeasure();
  } catch (err) {
    setBusy(btn, false);
    $('measure-empty-text').textContent = 'Camera not started. Tap here to try again.';
    showCamError('measure', camErrMsg(err));
  }
}

function stopCamera() {
  if (state.measure.stream) {
    state.measure.stream.getTracks().forEach((t) => t.stop());
    state.measure.stream = null;
    $('measure-video').srcObject = null;
    $('measure-start-cam').innerHTML = $('measure-start-cam').dataset.label || 'Start camera';
    $('measure-start-cam').disabled = false;
    $('measure-empty').hidden = false;
  }
}

function drawVideoCover(ctx, src, cw, ch) {
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
  if (!sw || !sh) return;
  const s = Math.max(cw / sw, ch / sh);
  const dw = sw * s, dh = sh * s;
  ctx.drawImage(src, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
}

function measureCurrentScale() {
  const m = state.measure;
  const inches = refInches('measure');
  if (m.ref.length < 2 || !inches) return null;
  try { return scaleFromReference(m.ref[0], m.ref[1], inches); } catch { return null; }
}

function renderMeasure() {
  const canvas = $('measure-canvas');
  fitCanvasToStage(canvas, $('measure-stage'));
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (state.measure.frozen) drawVideoCover(ctx, state.measure.frozen, canvas.width, canvas.height);
  const m = state.measure;
  if (m.ref.length === 2) drawSegment(ctx, m.ref[0], m.ref[1], COLORS.ref, refInches('measure') ? formatFtIn(refInches('measure')) : '');
  m.ref.forEach((p) => drawMarker(ctx, p, COLORS.ref));
  const s = m.scale;
  if (m.seg.length === 2) drawSegment(ctx, m.seg[0], m.seg[1], COLORS.wall, s ? formatFtIn(measurePx(m.seg[0], m.seg[1], s)) : '');
  m.seg.forEach((p) => drawMarker(ctx, p, COLORS.wall));

  const last = s && m.seg.length === 2 ? measurePx(m.seg[0], m.seg[1], s) : null;
  $('measure-last').textContent = last ? formatFtIn(last) : '—';
  $('measure-scale-info').textContent = s ? 'Scale set from ' + refLabel('measure') : 'Scale not set';
  $('measure-do-measure').disabled = !s;
  document.querySelectorAll('[data-assign]').forEach((b) => { b.disabled = !last; });
  const hint = $('measure-hint');
  const live = !!m.stream || !!m.frozen;
  if (!live) hint.hidden = true;
  else if (m.mode === 'scale' && m.ref.length < 2) { hint.hidden = false; hint.textContent = 'Tap both ends of the reference object (' + (2 - m.ref.length) + ' left)'; }
  else if (m.mode === 'measure' && m.seg.length < 2) { hint.hidden = false; hint.textContent = 'Tap the two points to measure (' + (2 - m.seg.length) + ' left)'; }
  else hint.hidden = true;

  const ul = $('measure-room');
  ul.innerHTML = '';
  for (const k of ['length', 'width', 'height']) {
    const li = document.createElement('li');
    const v = m.room[k + 'In'];
    li.innerHTML = '<span>' + k[0].toUpperCase() + k.slice(1) + '</span><span class="wv">' + (v ? formatFtIn(v) : '—') + '</span>';
    ul.appendChild(li);
  }
  $('measure-finish').disabled = !(m.room.lengthIn || m.room.widthIn || m.room.heightIn);
  updateActionBar();
}

function bindMeasure() {
  $('measure-start-cam').addEventListener('click', startCamera);
  $('measure-empty').addEventListener('click', startCamera);
  $('measure-cam-retry').addEventListener('click', startCamera);
  $('measure-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const img = await loadImageFile(file);
      stopCamera();
      state.measure.frozen = img;
      $('measure-video').style.visibility = 'hidden';
      $('measure-empty').hidden = true;
      $('measure-freeze').textContent = 'Live view';
      hideCamError('measure');
      renderMeasure();
      toast('Photo loaded. Set the scale, then measure.');
    } catch { toast('Could not open that photo.'); }
  });
  $('measure-freeze').addEventListener('click', () => {
    const v = $('measure-video');
    const m = state.measure;
    if (m.frozen) {
      m.frozen = null;
      $('measure-freeze').textContent = 'Freeze frame';
      v.style.visibility = '';
      renderMeasure();
      return;
    }
    if (!v.videoWidth) { toast('Start the camera first.'); return; }
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    m.frozen = c;
    v.style.visibility = 'hidden';
    $('measure-freeze').textContent = 'Live view';
    renderMeasure();
  });
  $('measure-canvas').addEventListener('pointerdown', (e) => {
    const m = state.measure;
    if (!m.stream && !m.frozen) { toast('Start the camera first.'); return; }
    const p = canvasPoint($('measure-canvas'), e);
    if (m.mode === 'scale') {
      if (m.ref.length >= 2) m.ref = [];
      m.ref.push(p);
      if (m.ref.length === 2) {
        m.scale = measureCurrentScale();
        if (m.scale) { m.mode = 'measure'; toast('Scale set.'); }
      }
    } else {
      if (m.seg.length >= 2) m.seg = [];
      m.seg.push(p);
    }
    renderMeasure();
  });
  $('measure-set-scale').addEventListener('click', () => { state.measure.mode = 'scale'; state.measure.ref = []; state.measure.scale = null; renderMeasure(); });
  $('measure-do-measure').addEventListener('click', () => { state.measure.mode = 'measure'; state.measure.seg = []; renderMeasure(); });
  $('measure-undo').addEventListener('click', () => {
    const m = state.measure;
    if (m.mode === 'measure' && m.seg.length) m.seg.pop();
    else if (m.ref.length) { m.ref.pop(); m.scale = null; m.mode = 'scale'; }
    renderMeasure();
  });
  for (const id of ['measure-ref', 'measure-custom', 'measure-custom-unit']) {
    $(id).addEventListener('input', () => { state.measure.scale = measureCurrentScale(); renderMeasure(); });
  }
  document.querySelectorAll('[data-assign]').forEach((b) => b.addEventListener('click', () => {
    const m = state.measure;
    if (!m.scale || m.seg.length < 2) return;
    const inches = measurePx(m.seg[0], m.seg[1], m.scale);
    const k = b.dataset.assign;
    m.room[k + 'In'] = inches;
    m.measurements.push({ label: k[0].toUpperCase() + k.slice(1), inches });
    m.seg = [];
    toast(k[0].toUpperCase() + k.slice(1) + ' set to ' + formatFtIn(inches));
    renderMeasure();
  }));
  $('measure-finish').addEventListener('click', () => {
    const r = state.measure.room;
    let L = r.lengthIn, W = r.widthIn;
    if (L && W && W > L) { const t = L; L = W; W = t; }
    setResult({
      method: 'measure-assist',
      lengthIn: L, widthIn: W, heightIn: r.heightIn,
      areaSqFt: L && W ? (L * W) / 144 : null,
      measurements: state.measure.measurements.slice(),
      notes: [],
    });
    go('results');
  });
}

/* ---------- AR Tape (WebXR immersive-ar + hit-test) ---------- */
async function detectAr() {
  try {
    if (!navigator.xr || !navigator.xr.isSessionSupported) return false;
    return await navigator.xr.isSessionSupported('immersive-ar');
  } catch { return false; }
}

async function startAr() {
  const ar = state.ar;
  if (ar.session) return;
  const btn = $('ar-start');
  $('ar-error').hidden = true;
  $('ar-status').textContent = 'Starting AR… allow camera access if asked.';
  setBusy(btn, true, 'Starting AR…');
  try {
    if (!navigator.xr || !navigator.xr.requestSession) throw Object.assign(new Error('no xr'), { name: 'NotSupportedError' });
    const overlay = $('ar-overlay');
    overlay.hidden = false;
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'local-floor'],
      domOverlay: { root: overlay },
    });
    ar.session = session;
    const canvas = $('ar-gl');
    const gl = canvas.getContext('webgl', { xrCompatible: true, alpha: true });
    if (gl && typeof gl.makeXRCompatible === 'function') await gl.makeXRCompatible();
    session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
    try { ar.refSpace = await session.requestReferenceSpace('local-floor'); }
    catch { ar.refSpace = await session.requestReferenceSpace('local'); }
    const viewer = await session.requestReferenceSpace('viewer');
    ar.hitSource = await session.requestHitTestSource({ space: viewer });
    session.addEventListener('end', () => { overlay.hidden = true; ar.session = null; renderAr(); });
    session.addEventListener('select', () => placeArPoint());
    const onFrame = (time, frame) => {
      if (!ar.session) return;
      session.requestAnimationFrame(onFrame);
      const hits = ar.hitSource ? frame.getHitTestResults(ar.hitSource) : [];
      if (hits.length) {
        const pose = hits[0].getPose(ar.refSpace);
        if (pose) ar.lastHit = { x: pose.transform.position.x, y: pose.transform.position.y, z: pose.transform.position.z };
      } else {
        ar.lastHit = null;
      }
      const layer = session.renderState.baseLayer;
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    };
    session.requestAnimationFrame(onFrame);
    $('ar-status').textContent = 'AR session running.';
    setBusy(btn, false);
  } catch (err) {
    setBusy(btn, false);
    $('ar-overlay').hidden = true;
    if (ar.session) { try { ar.session.end(); } catch {} ar.session = null; }
    const n = err && err.name;
    const msg = n === 'NotAllowedError' || n === 'SecurityError'
      ? 'Camera or motion access is blocked. Allow Camera for this site in Chrome settings, then tap Retry AR.'
      : n === 'NotSupportedError'
        ? 'AR is not available on this phone or browser. Use Measure Assist or Photo Estimate instead.'
        : 'AR could not start (' + (n || 'error') + '). Tap Retry AR, or use another mode.';
    $('ar-status').textContent = 'AR did not start.';
    $('ar-error-msg').textContent = msg;
    $('ar-error').hidden = false;
    toast(msg);
  }
}

function placeArPoint() {
  const ar = state.ar;
  if (!ar.lastHit) { toast('No surface found yet. Move the phone slowly.'); return; }
  if (ar.nextIsCeiling) {
    ar.ceiling = { ...ar.lastHit };
    ar.nextIsCeiling = false;
    toast('Ceiling point set.');
  } else {
    if (ar.corners.length >= 8) { toast('Up to 8 floor corners.'); return; }
    ar.corners.push({ ...ar.lastHit });
  }
  renderAr();
}

function endAr() {
  const ar = state.ar;
  if (ar.session) { try { ar.session.end(); } catch { /* ignore */ } }
  $('ar-overlay').hidden = true;
}

function renderAr() {
  const ar = state.ar;
  const ul = $('ar-points');
  ul.innerHTML = '';
  if (!ar.corners.length && !ar.ceiling) {
    ul.innerHTML = '<li class="sub" style="display:block">No points yet.</li>';
  }
  ar.corners.forEach((c, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<span>Floor corner ' + (i + 1) + '</span><span class="wv">' + c.x.toFixed(2) + ', ' + c.z.toFixed(2) + ' m</span>';
    ul.appendChild(li);
  });
  if (ar.ceiling) {
    const li = document.createElement('li');
    li.innerHTML = '<span>Ceiling point</span><span class="wv">' + ar.ceiling.y.toFixed(2) + ' m high</span>';
    ul.appendChild(li);
  }
  const room = roomFromCorners(ar.corners, ar.ceiling);
  if (room.edgesIn && room.edgesIn.length) {
    room.edgesIn.forEach((e, i) => {
      const li = document.createElement('li');
      li.innerHTML = '<span>Edge ' + (i + 1) + '</span><span class="wv">' + formatFtIn(e) + '</span>';
      ul.appendChild(li);
    });
  }
  $('ar-ceiling').disabled = ar.corners.length < 1;
  $('ar-undo').disabled = !(ar.corners.length || ar.ceiling);
  $('ar-finish').disabled = ar.corners.length < 2;
  $('ar-hud-text').textContent = ar.nextIsCeiling ? 'Aim at the ceiling line on a wall, then tap' : 'Aim the circle at a floor corner, then tap (' + ar.corners.length + ' placed)';
  updateActionBar();
}

function bindAr() {
  $('ar-start').addEventListener('click', startAr);
  $('ar-retry').addEventListener('click', startAr);
  $('ar-place').addEventListener('click', placeArPoint);
  for (const id of ['ar-ceiling', 'ar-hud-ceiling']) $(id).addEventListener('click', () => { state.ar.nextIsCeiling = true; renderAr(); });
  $('ar-undo').addEventListener('click', () => {
    const ar = state.ar;
    if (ar.ceiling) ar.ceiling = null; else ar.corners.pop();
    renderAr();
  });
  $('ar-exit').addEventListener('click', endAr);
  const finish = () => {
    const ar = state.ar;
    if (ar.corners.length < 2) return;
    endAr();
    const room = roomFromCorners(ar.corners, ar.ceiling);
    let polygon = null;
    if (room.corners.length >= 3) {
      // Rotate so the longest edge is horizontal for a tidy plan.
      polygon = alignPolygon(room.corners.map((p) => ({ x: p.x, z: p.z })));
    }
    setResult({
      method: 'ar-tape',
      lengthIn: room.lengthIn, widthIn: room.widthIn, heightIn: room.heightIn, areaSqFt: room.areaSqFt,
      polygon,
      notes: ar.corners.length !== 4 ? ['Tapped ' + ar.corners.length + ' floor corners. Four corners give a rectangular room.'] : [],
    });
    go('results');
  };
  $('ar-finish').addEventListener('click', finish);
  $('ar-hud-done').addEventListener('click', finish);
}

function alignPolygon(pts) {
  let best = 0, bestLen = -1;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    if (l > bestLen) { bestLen = l; best = i; }
  }
  const a = pts[best], b = pts[(best + 1) % pts.length];
  const ang = -Math.atan2(b.z - a.z, b.x - a.x);
  const cos = Math.cos(ang), sin = Math.sin(ang);
  return pts.map((p) => ({ x: p.x * cos - p.z * sin, z: p.x * sin + p.z * cos }));
}

/* ---------- Results ---------- */
function setResult(r) {
  state.result = {
    id: r.id || newId(),
    name: r.name || '',
    createdAt: r.createdAt || new Date().toISOString(),
    appVersion: APP_VERSION,
    ...r,
  };
}

function renderResults() {
  const r = state.result;
  if (!r) {
    $('res-length').textContent = $('res-width').textContent = $('res-height').textContent = $('res-area').textContent = '—';
    $('results-plan').innerHTML = floorPlanSvg({}, { version: APP_VERSION });
    return;
  }
  $('results-name').value = r.name || '';
  $('results-method').textContent = 'Measured with ' + (METHOD_LABEL[r.method] || 'WallSnap');
  $('res-length').textContent = r.lengthIn ? formatFtIn(r.lengthIn) : '—';
  $('res-width').textContent = r.widthIn ? formatFtIn(r.widthIn) : '—';
  $('res-height').textContent = r.heightIn ? formatFtIn(r.heightIn) : '—';
  $('res-area').textContent = r.areaSqFt ? String(Math.round(r.areaSqFt)) : '—';
  $('results-plan').innerHTML = floorPlanSvg({ ...r, name: r.name || 'Room' }, { version: APP_VERSION });
  const ul = $('results-walls');
  ul.innerHTML = '';
  (r.walls || []).forEach((w, i) => {
    const li = document.createElement('li');
    li.innerHTML = '<span>' + (w.label || 'Wall ' + (i + 1)) + (w.reference ? ' · ref: ' + w.reference : '') + '</span><span class="wv">' + (w.lengthIn ? formatFtIn(w.lengthIn) : '—') + ' long · ' + (w.heightIn ? formatFtIn(w.heightIn) : '—') + ' high</span>';
    ul.appendChild(li);
  });
  (r.measurements || []).forEach((m) => {
    const li = document.createElement('li');
    li.innerHTML = '<span>' + m.label + '</span><span class="wv">' + formatFtIn(m.inches) + '</span>';
    ul.appendChild(li);
  });
  if (!ul.children.length) ul.innerHTML = '<li class="sub" style="display:block">No per-wall details for this method.</li>';
  const notes = $('results-notes');
  notes.innerHTML = '';
  (r.notes || []).forEach((n) => { const li = document.createElement('li'); li.textContent = n; notes.appendChild(li); });
  updateActionBar();
}

function currentSvg() {
  const r = state.result || {};
  return floorPlanSvg({ ...r, name: r.name || 'Room' }, { version: APP_VERSION });
}

function svgToPngBlob(svg, scale = 2) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 800 * scale; c.height = 600 * scale;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('svg')); };
    img.src = url;
  });
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function fileBase() {
  const n = (state.result && state.result.name) || 'room';
  return 'wallsnap-' + n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'wallsnap-room';
}

function resultJsonBlob() {
  return new Blob([JSON.stringify(roomToJson(state.result, formatFtIn), null, 2)], { type: 'application/json' });
}

function bindResults() {
  $('results-name').addEventListener('input', (e) => {
    if (state.result) { state.result.name = e.target.value; $('results-plan').innerHTML = currentSvg(); }
  });
  $('res-save').addEventListener('click', () => {
    if (!state.result) return;
    saveRoom(JSON.parse(JSON.stringify(state.result)));
    toast('Saved to History.');
  });
  $('res-png').addEventListener('click', async () => {
    if (!state.result) return;
    try { download(await svgToPngBlob(currentSvg()), fileBase() + '-plan.png'); } catch { toast('Could not make the PNG.'); }
  });
  $('res-json').addEventListener('click', () => {
    if (!state.result) return;
    download(resultJsonBlob(), fileBase() + '.json');
  });
  $('res-share').addEventListener('click', async () => {
    const r = state.result;
    if (!r) return;
    const text = 'WallSnap · ' + (r.name || 'Room') + '\nLength ' + formatFtIn(r.lengthIn) + ' · Width ' + formatFtIn(r.widthIn) +
      ' · Height ' + formatFtIn(r.heightIn) + (r.areaSqFt ? ' · ' + Math.round(r.areaSqFt) + ' sq ft' : '') + '\n(Estimate)';
    try {
      const png = await svgToPngBlob(currentSvg());
      const file = new File([png], fileBase() + '-plan.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: 'WallSnap floor plan', text, files: [file] });
        return;
      }
      if (navigator.share) { await navigator.share({ title: 'WallSnap room', text }); return; }
      download(png, fileBase() + '-plan.png');
      toast('Sharing is not available here, so the floor plan was downloaded.');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      toast('Could not share.');
    }
  });
}

/* ---------- History ---------- */
function historyItem(r) {
  const li = document.createElement('li');
  const d = new Date(r.createdAt);
  const when = isNaN(d) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  li.innerHTML = '<div><div class="hn"></div><div class="hd">' + (METHOD_LABEL[r.method] || '') + (when ? ' · ' + when : '') + '</div></div>' +
    '<div style="display:flex;align-items:center;gap:8px"><span class="hv">' + formatFtIn(r.lengthIn) + ' × ' + formatFtIn(r.widthIn) + '</span></div>';
  li.querySelector('.hn').textContent = r.name || 'Room';
  const open = document.createElement('button');
  open.className = 'btn';
  open.textContent = 'Open';
  open.addEventListener('click', () => { setResult({ ...r }); go('results'); });
  const del = document.createElement('button');
  del.className = 'btn danger';
  del.textContent = 'Delete';
  del.setAttribute('aria-label', 'Delete ' + (r.name || 'room'));
  del.addEventListener('click', () => { deleteRoom(r.id); renderHistory(); renderHomeHistory(); });
  li.lastElementChild.append(open, del);
  return li;
}

function renderHistory() {
  const list = loadHistory();
  const ul = $('history-list');
  ul.innerHTML = '';
  list.forEach((r) => ul.appendChild(historyItem(r)));
  $('history-empty').hidden = list.length > 0;
}

function renderHomeHistory() {
  const list = loadHistory().slice(0, 3);
  $('home-history').hidden = list.length === 0;
  const ul = $('home-history-list');
  ul.innerHTML = '';
  list.forEach((r) => ul.appendChild(historyItem(r)));
}

/* ---------- hero deco ---------- */
function renderHero() {
  $('hero-plan').innerHTML = floorPlanSvg({ name: 'Sample room', lengthIn: 14 * 12 + 6, widthIn: 11 * 12 + 2, heightIn: 8 * 12, areaSqFt: (174 * 134) / 144 }, { version: APP_VERSION, note: 'Sample floor plan. Yours is built from your photos.' });
}

/* ---------- init ---------- */
async function init() {
  document.querySelectorAll('[data-version]').forEach((el) => { el.textContent = APP_VERSION; });
  document.querySelectorAll('[data-go]').forEach((el) => el.addEventListener('click', () => go(el.dataset.go)));
  bindRefCustom('photo');
  bindRefCustom('measure');
  bindPhoto();
  bindMeasure();
  bindAr();
  bindResults();
  renderHero();
  renderHomeHistory();

  detectAr().then((ok) => { $('mode-ar').hidden = !ok; });

  window.addEventListener('resize', () => {
    if (state.screen === 'photo') renderPhoto();
    if (state.screen === 'measure') renderMeasure();
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  const updater = createUpdater({
    currentVersion: APP_VERSION,
    onStatus: (s) => { $('update-pill').hidden = s !== 'updating'; },
  });
  updater.start();

  // Install button (header + About). Hidden when already installed.
  const installer = createInstaller({ button: $('install-btn'), sheet: $('install-sheet'), sheetBody: $('install-sheet-body') });
  const installAbout = $('install-btn-about');
  const syncAboutInstall = () => { installAbout.hidden = installer.installed; };
  installAbout.addEventListener('click', async () => {
    if (installer.hasPrompt) { $('install-btn').click(); setTimeout(syncAboutInstall, 500); }
    else installer.openSheet();
  });
  window.addEventListener('appinstalled', syncAboutInstall);
  syncAboutInstall();

  // Share button (header): Web Share -> copy link with toast -> select-the-link sheet.
  const shareBtn = $('share-btn');
  const shareSheet = $('share-sheet');
  const shareUrl = $('share-url');
  const closeShareSheet = () => { shareSheet.hidden = true; shareBtn.focus(); };
  shareBtn.addEventListener('click', async () => {
    const result = await shareApp({ nav: navigator });
    if (result === 'copied') toast('Link copied');
    if (result === 'manual') {
      shareUrl.value = SHARE_URL;
      shareSheet.hidden = false;
      shareUrl.focus();
      shareUrl.select();
    }
  });
  shareSheet.querySelectorAll('[data-close-sheet]').forEach((el) => el.addEventListener('click', closeShareSheet));
  shareSheet.addEventListener('click', (e) => { if (e.target === shareSheet) closeShareSheet(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !shareSheet.hidden) closeShareSheet(); });

  // Visible "Check for updates" button.
  const updateBtn = $('update-btn');
  const updateStatus = $('update-status');
  updateBtn.addEventListener('click', async () => {
    updateBtn.disabled = true;
    updateBtn.classList.add('busy');
    updateStatus.classList.remove('ok', 'warn');
    updateStatus.textContent = 'Checking for updates…';
    const result = await updater.checkNow();
    updateBtn.classList.remove('busy');
    if (result === 'updating') {
      updateStatus.textContent = 'New version found. Updating…';
      return; // the page reloads
    }
    updateBtn.disabled = false;
    if (result === 'error') {
      updateStatus.classList.add('warn');
      updateStatus.textContent = 'Could not check for updates. Check your connection and try again.';
    } else {
      updateStatus.classList.add('ok');
      updateStatus.textContent = 'Up to date v' + APP_VERSION;
    }
  });

  const hash = location.hash.replace('#', '');
  if (hash && SCREENS.includes(hash)) go(hash);
}

init();
