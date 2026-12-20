/* ==========================================================================
   tools.js —— 左侧工具栏、画布手势与各类工具
   工具：污点修复 / 修补 / 仿制图章 / 衣物平整 / 液化 / 裁剪 / 吸管 / 抓手 / 蒙版画笔
   ========================================================================== */

/* ---------- 左侧工具栏 ---------- */
function renderTools() {
  // 左工具栏（桌面/平板横屏）与窄屏工具条（手机/平板竖屏）渲染同一份工具
  ['#tools', '#tools-m'].forEach(sel => {
    const box = $(sel);
    if (box) fillTools(box);
  });
}

function fillTools(box) {
  box.innerHTML = '';
  TOOLS.forEach(t => {
    if (t.sep) { box.appendChild(el('div', 'tl-sep')); return; }
    const on = (t.tool && S.tool === t.tool) ||
      (t.id === 'guides' && !!S.guides) ||
      (t.module && S.module === t.module && !t.tool && S.page === 'edit');
    const b = el('button', 'tl' + (on ? ' is-on' : ''), `${ICON[t.icon] || ''}<span>${t.label}</span>`);
    b.onclick = () => {
      if (t.act === 'zoom-menu') { openZoomMenu(b); return; }
      if (t.act === 'toggle-guides') { S.guides = S.guides ? false : 'thirds'; renderGuides(); renderTools(); return; }
      if (t.act === 'reset-menu') { openResetMenu(b); return; }
      if (t.module) {
        S.module = t.module;
        setTool(t.tool || null);
        if (t.tool === 'heal' || t.tool === 'patch') ensureHealMask();
        renderModTabs(); renderPanel();
        if (S.page !== 'edit') setPage('edit');
        // 窄屏点了工具就把面板展开，否则看不到对应参数
        const side = $('#side');
        if (side && side.classList.contains('is-fold')) toggleSideFold();
        return;
      }
      setTool(S.tool === t.tool ? null : t.tool);
      renderTools();
    };
    box.appendChild(b);
  });
}

function toggleSideFold(force) {
  const side = $('#side');
  if (!side) return;
  const fold = force != null ? force : !side.classList.contains('is-fold');
  side.classList.toggle('is-fold', fold);
  // 面板高度变化后画布要重新适配
  setTimeout(() => { fitAndRender(); }, 60);
}

function openZoomMenu(anchor) {
  openMenu(anchor, [
    { label: '适应窗口', onClick: () => setZoom(1) },
    { label: '50%',  onClick: () => setZoom(0.5) },
    { label: '100%', onClick: () => setZoom(1) },
    { label: '200%', onClick: () => setZoom(2) },
    { label: '400%', onClick: () => setZoom(4) },
    { sep: true },
    { label: '放大', icon: 'plus', onClick: () => setZoom(clamp(S.zoom * 1.25, 0.25, 8)) },
    { label: '缩小', icon: 'minus', onClick: () => setZoom(clamp(S.zoom / 1.25, 0.25, 8)) }
  ]);
}

function setTool(t) {
  S.tool = t;
  const cv = $('#glcanvas');
  if (cv) cv.style.cursor = (t === 'hand') ? 'grab' : (t ? 'crosshair' : '');
  updateBrushCursor();
  const tools = $('#tools'); if (tools) renderTools();
}

function setZoom(v) {
  S.zoom = clamp(v, 0.25, 8);
  if (S.zoom <= 1) { S.panX = 0; S.panY = 0; }
  applyTransform();
  const b = $('#zoom-btn'); if (b) b.textContent = Math.round(S.zoom * 100) + '%';
}

function applyTransform() {
  const cv = $('#glcanvas');
  if (cv) cv.style.transform = `translate(${S.panX}px, ${S.panY}px) scale(${S.zoom})`;
  const bd = $('#border-ov'); if (bd) bd.style.transform = cv.style.transform;
  const cr = $('#crop-ov'); if (cr && S.cropDraft) drawCropOverlay();
  updateBrushCursor();
}

/* ---------- 参考线 ---------- */
function renderGuides() {
  const box = $('#guides');
  if (!box) return;
  box.innerHTML = '';
  box.classList.toggle('is-on', !!S.guides);
  if (!S.guides) return;
  const add = (cls, style) => { const i = el('i', cls); Object.assign(i.style, style); box.appendChild(i); };
  if (S.guides === 'thirds') {
    add('h', { top: '33.33%' }); add('h', { top: '66.66%' });
    add('v', { left: '33.33%' }); add('v', { left: '66.66%' });
  } else if (S.guides === 'center') {
    add('h', { top: '50%' }); add('v', { left: '50%' });
  } else if (S.guides === 'diag') {
    add('d', { transform: 'rotate(45deg)' });
    add('d', { transform: 'rotate(-45deg)', transformOrigin: '100% 50%', left: '0' });
  }
  const btn = $('#guide-btn'); if (btn) btn.classList.toggle('is-on', !!S.guides);
}

/* ---------- 蒙版 ---------- */
function ensureLayerMask() {
  const e = E(); if (!e) return null;
  const L = curLayer();
  if (L.mask) return L.mask;
  const c = newMaskCanvas(1024);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  L.maskKey = regMask(e, uid('lm'), c);
  L.mask = c;
  Engine.dropMaskTexture(L.maskKey);
  return c;
}

function ensureHealMask() {
  const e = E(); if (!e) return null;
  if (e.heal && getMask(e, e.heal.key)) return getMask(e, e.heal.key);
  const c = newMaskCanvas(1024);
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
  e.heal = { key: regMask(e, uid('heal'), c), mask: c };
  return c;
}

function toImageXY(ev) {
  const cv = $('#glcanvas');
  const r = cv.getBoundingClientRect();
  return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height };
}

function strokeInto(canvas, a, b, color, mode, width) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.lineWidth = width;
  g.globalCompositeOperation = mode;
  g.strokeStyle = color;
  g.beginPath();
  g.moveTo(a.x * W, a.y * H); g.lineTo(b.x * W, b.y * H);
  g.stroke();
  g.globalCompositeOperation = 'source-over';
}

function brushWidthPx(canvas) {
  const { w } = Engine.size();
  return Math.max(1, S.brushSize * 2 * (canvas.width / w));
}

function paintLayerMask(a, b) {
  const L = curLayer();
  if (!L || !L.mask) return;
  const mode = S.brushMode === 'erase' ? 'destination-out' : 'source-over';
  const color = S.brushMode === 'sub' ? '#000' : '#fff';
  strokeInto(L.mask, a, b, color, mode, brushWidthPx(L.mask));
  Engine.dropMaskTexture(L.maskKey);
  requestRender();
}

function paintHeal(a, b, channel) {
  const e = E(); if (!e) return;
  const c = ensureHealMask(); if (!c) return;
  // R 通道 = 祛瑕/修补，G 通道 = 衣物平整；lighter 叠加，互不覆盖
  strokeInto(c, a, b, channel === 'g' ? '#00ff00' : '#ff0000', 'lighter', brushWidthPx(c));
  Engine.setHealMask(c);
  requestRender();
}

function paintClone(a, b) {
  const e = E(); if (!e || !S.cloneSrc) return;
  let cl = e.clones[e.clones.length - 1];
  if (!cl || !cl.fresh) {
    const c = newMaskCanvas(1024);
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
    cl = { key: regMask(e, uid('cl'), c), mask: c, dx: a.x - S.cloneSrc.x, dy: a.y - S.cloneSrc.y, fresh: true };
    e.clones.push(cl);
    if (e.clones.length > 24) e.clones.shift();
  }
  strokeInto(cl.mask, a, b, '#fff', 'source-over', brushWidthPx(cl.mask));
  Engine.dropMaskTexture(cl.key);
  requestRender();
}

function endStroke() {
  const e = E(); if (!e) return;
  if (e.clones.length) e.clones[e.clones.length - 1].fresh = false;
  if (S.tool === 'heal' || S.tool === 'patch' || S.tool === 'cloth' || S.tool === 'clone' || S.tool === 'brush' || S.tool === 'liquify') {
    pushHistory('手动修复');
  }
}

/* ---------- 笔刷光标 ---------- */
function updateBrushCursor(ev) {
  let c = $('#brush-cursor');
  const need = ['heal', 'patch', 'cloth', 'clone', 'liquify', 'brush'].includes(S.tool);
  if (!need) { if (c) c.style.display = 'none'; return; }
  if (!c) { c = el('div', 'brush-cursor'); c.id = 'brush-cursor'; $('#preview').appendChild(c); }
  const cv = $('#glcanvas');
  const r = cv.getBoundingClientRect();
  const size = Engine.size();
  const base = S.tool === 'liquify' ? S.liqSize * 1.6 : S.brushSize * 2;
  const px = base / Math.min(size.w, size.h) * Math.min(r.width, r.height) * S.zoom;
  c.style.display = 'block';
  c.style.width = c.style.height = px + 'px';
  if (ev) {
    const pv = $('#preview').getBoundingClientRect();
    c.style.left = (ev.clientX - pv.left - px / 2) + 'px';
    c.style.top = (ev.clientY - pv.top - px / 2) + 'px';
  }
}

/* ---------- 画布手势 ---------- */
function initPreviewGestures() {
  const pv = $('#preview');
  const pts = new Map();
  let startDist = 0, startZoom = 1, startPan = null;
  let pressTimer = null, drawing = false, lastPos = null;

  pv.addEventListener('pointerdown', ev => {
    if (!curPhoto() || !curPhoto().imgEl) return;
    if (ev.target.closest('.brush-cursor')) return;
    pv.setPointerCapture(ev.pointerId);
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (S.tool && S.tool !== 'hand') {
      handleToolDown(ev); drawing = true; lastPos = { x: ev.clientX, y: ev.clientY };
      ev.preventDefault(); return;
    }
    if (pts.size === 1) {
      pressTimer = setTimeout(() => { S.compare = true; requestRender(); }, 450);
      startPan = { x: ev.clientX - S.panX, y: ev.clientY - S.panY };
    } else if (pts.size === 2) {
      clearTimeout(pressTimer);
      const [a, b] = Array.from(pts.values());
      startDist = Math.hypot(a.x - b.x, a.y - b.y);
      startZoom = S.zoom;
    }
  });

  pv.addEventListener('pointermove', ev => {
    if (!pts.has(ev.pointerId)) return;
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    updateBrushCursor(ev);
    if (drawing) { handleToolMove(ev, lastPos); lastPos = { x: ev.clientX, y: ev.clientY }; return; }
    if (pts.size === 2) {
      const [a, b] = Array.from(pts.values());
      if (startDist) setZoom(startZoom * (Math.hypot(a.x - b.x, a.y - b.y) / startDist));
    } else if (pts.size === 1 && startPan && (S.zoom !== 1 || S.tool === 'hand')) {
      S.panX = ev.clientX - startPan.x; S.panY = ev.clientY - startPan.y;
      applyTransform();
    }
  });

  const up = ev => {
    pts.delete(ev.pointerId);
    clearTimeout(pressTimer);
    if (drawing) { drawing = false; handleToolUp(); }
    if (S.compare && pts.size === 0) { S.compare = false; requestRender(); }
    if (S.zoom <= 1) { S.panX = 0; S.panY = 0; applyTransform(); }
    startPan = null;
  };
  pv.addEventListener('pointerup', up);
  pv.addEventListener('pointercancel', up);
  pv.addEventListener('dblclick', () => setZoom(1));
  pv.addEventListener('wheel', ev => {
    if (!curPhoto() || !curPhoto().imgEl) return;
    ev.preventDefault();
    setZoom(S.zoom * (ev.deltaY < 0 ? 1.1 : 0.9));
  }, { passive: false });
}

function handleToolDown(ev) {
  const pos = toImageXY(ev);
  if (S.tool === 'eyedropper') { pickColor(pos); return; }
  if (S.tool === 'crop') {
    S.cropDraft = S.cropDraft || { ratio: 'free' };
    S.cropDraft.x0 = pos.x; S.cropDraft.y0 = pos.y; S.cropDraft.x1 = pos.x; S.cropDraft.y1 = pos.y;
    return;
  }
  if (S.tool === 'brush') { ensureLayerMask(); paintLayerMask(pos, pos); return; }
  if (S.tool === 'heal' || S.tool === 'patch') { ensureHealMask(); paintHeal(pos, pos, 'r'); return; }
  if (S.tool === 'cloth') { ensureHealMask(); paintHeal(pos, pos, 'g'); return; }
  if (S.tool === 'clone') {
    if (!S.cloneSrc) {
      S.cloneSrc = pos; renderPanel();
      toast('取样点已设置，现在涂抹要覆盖的位置');
      drawing = false; return;
    }
    paintClone(pos, pos); return;
  }
  if (S.tool === 'liquify') { S._liqLast = pos; }
}

function handleToolMove(ev, last) {
  const pos = toImageXY(ev);
  const lp = last ? toImageXY(last) : pos;
  if (S.tool === 'crop' && S.cropDraft) { S.cropDraft.x1 = pos.x; S.cropDraft.y1 = pos.y; drawCropOverlay(); return; }
  if (S.tool === 'brush') { paintLayerMask(lp, pos); return; }
  if (S.tool === 'heal' || S.tool === 'patch') { paintHeal(lp, pos, 'r'); return; }
  if (S.tool === 'cloth') { paintHeal(lp, pos, 'g'); return; }
  if (S.tool === 'clone') { if (S.cloneSrc) paintClone(lp, pos); return; }
  if (S.tool === 'liquify') {
    const p0 = S._liqLast || pos;
    const size = Engine.size();
    const r = S.liqSize / Math.min(size.w, size.h) * 1.6;
    Liquify.apply(S.liqMode, pos.x, pos.y, pos.x - p0.x, pos.y - p0.y, r, S.liqStrength);
    S._liqLast = pos;
    requestRender();
  }
}

function handleToolUp() { endStroke(); if (S.tool === 'crop') drawCropOverlay(); }

/* ---------- 裁剪 ---------- */
function cropRect() {
  const c = S.cropDraft;
  if (!c || c.x0 == null) return null;
  let x0 = Math.min(c.x0, c.x1), x1 = Math.max(c.x0, c.x1);
  let y0 = Math.min(c.y0, c.y1), y1 = Math.max(c.y0, c.y1);
  if (c.ratio && c.ratio !== 'free') {
    const [rw, rh] = c.ratio.split('/').map(Number);
    const want = rw / rh;
    const sz = Engine.size();
    let w = x1 - x0, h = y1 - y0;
    const cur = (w * sz.w) / (h * sz.h);
    if (cur > want) w = (h * sz.h * want) / sz.w; else h = (w * sz.w) / (want * sz.h);
    x1 = x0 + w; y1 = y0 + h;
  }
  return { x0, y0, x1, y1 };
}

function drawCropOverlay() {
  let ov = $('#crop-ov');
  if (!ov) { ov = el('div', 'crop-ov'); ov.id = 'crop-ov'; $('#preview').appendChild(ov); }
  const r = cropRect();
  if (!r) { ov.style.display = 'none'; return; }
  const cv = $('#glcanvas').getBoundingClientRect();
  const pv = $('#preview').getBoundingClientRect();
  ov.style.display = 'block';
  ov.style.left = (cv.left - pv.left + r.x0 * cv.width) + 'px';
  ov.style.top = (cv.top - pv.top + r.y0 * cv.height) + 'px';
  ov.style.width = ((r.x1 - r.x0) * cv.width) + 'px';
  ov.style.height = ((r.y1 - r.y0) * cv.height) + 'px';
}
function hideCropOverlay() { const ov = $('#crop-ov'); if (ov) ov.style.display = 'none'; }

function applyCrop() {
  const r = cropRect();
  if (!r) { toast('请先在照片上拖出裁剪区域'); return; }
  if (r.x1 - r.x0 < 0.02 || r.y1 - r.y0 < 0.02) { toast('区域太小'); return; }
  const { w, h } = Engine.size();
  const sx = Math.round(r.x0 * w), sy = Math.round(r.y0 * h);
  const sw = Math.max(1, Math.round((r.x1 - r.x0) * w)), sh = Math.max(1, Math.round((r.y1 - r.y0) * h));
  const off = document.createElement('canvas');
  off.width = sw; off.height = sh;
  off.getContext('2d').drawImage($('#glcanvas'), sx, sy, sw, sh, 0, 0, sw, sh);
  replaceImage(off);
  S.cropDraft = null; setTool(null); hideCropOverlay();
  toast('已裁剪');
}

function replaceImage(canvas) {
  const p = curPhoto(); if (!p) return;
  p.imgEl = canvas; p.w = canvas.width; p.h = canvas.height;
  const e = E();
  e.layers.forEach(l => { l.mask = null; l.maskKey = null; });
  e.heal = null; e.clones = [];
  if (e.skin) { e.skin.mask = null; e.skin.maskKey = null; }
  Liquify.reset();
  Engine.clearCaches();
  Engine.setImage(canvas);
  applyEditToEngine();
  setZoom(1);
  fitAndRender(); renderPanel();
}

function rotateImage(deg) {
  const { w, h } = Engine.size();
  const off = document.createElement('canvas');
  off.width = h; off.height = w;
  const g = off.getContext('2d');
  g.translate(off.width / 2, off.height / 2);
  g.rotate(deg * Math.PI / 180);
  g.drawImage($('#glcanvas'), -w / 2, -h / 2);
  replaceImage(off);
  toast('已旋转');
}

function flipImage(dir) {
  const { w, h } = Engine.size();
  const off = document.createElement('canvas');
  off.width = w; off.height = h;
  const g = off.getContext('2d');
  if (dir === 'h') { g.translate(w, 0); g.scale(-1, 1); }
  else { g.translate(0, h); g.scale(1, -1); }
  g.drawImage($('#glcanvas'), 0, 0);
  replaceImage(off);
  toast(dir === 'h' ? '已水平翻转' : '已垂直翻转');
}

/* ---------- 边框预览 ---------- */
function applyBorderPreview() {
  let b = $('#border-ov');
  if (!b) { b = el('div'); b.id = 'border-ov'; b.style.cssText = 'position:absolute;display:none;pointer-events:none;z-index:4;'; $('#preview').appendChild(b); }
  const e = E();
  const cv = $('#glcanvas');
  if (!e || !e.border.enabled || !curPhoto() || !curPhoto().imgEl) { b.style.display = 'none'; return; }
  const r = cv.getBoundingClientRect();
  const pv = $('#preview').getBoundingClientRect();
  const px = e.border.size / 100 * Math.min(r.width, r.height);
  b.style.display = 'block';
  b.style.left = (r.left - pv.left) + 'px';
  b.style.top = (r.top - pv.top) + 'px';
  b.style.width = r.width + 'px';
  b.style.height = r.height + 'px';
  b.style.transform = cv.style.transform;
  b.style.boxShadow = `inset 0 0 0 ${px}px ${e.border.style === 'white' ? '#ffffff' : e.border.color}`;
}

/* ---------- 直方图 ---------- */
let histTimer = null;
function scheduleHistogram() {
  if (!S.showHist) return;
  if (histTimer) return;
  histTimer = setTimeout(() => { histTimer = null; drawHistogram(); }, 140);
}

function drawHistogram() {
  const cv = $('#hist-canvas');
  if (!cv || !curPhoto() || !curPhoto().imgEl) return;
  const src = $('#glcanvas');
  const W = 128, H = 64;
  const tmp = document.createElement('canvas');
  tmp.width = W; tmp.height = H;
  const g = tmp.getContext('2d');
  g.drawImage(src, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;
  const hr = new Float32Array(256), hg = new Float32Array(256), hb = new Float32Array(256), hl = new Float32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    hr[d[i]]++; hg[d[i + 1]]++; hb[d[i + 2]]++;
    hl[Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])]++;
  }
  const rect = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(2, rect.width * dpr);
  cv.height = Math.max(2, rect.height * dpr);
  const c = cv.getContext('2d');
  c.clearRect(0, 0, cv.width, cv.height);
  c.save(); c.scale(dpr, dpr);
  const w = rect.width, h = rect.height;
  const draw = (arr, color, fill) => {
    let max = 1;
    for (let i = 2; i < 254; i++) if (arr[i] > max) max = arr[i];
    c.beginPath(); c.moveTo(0, h);
    for (let i = 0; i < 256; i++) c.lineTo((i / 255) * w, h - Math.min(1, arr[i] / max) * (h - 4));
    c.lineTo(w, h); c.closePath();
    c.fillStyle = fill; c.fill();
    c.strokeStyle = color; c.lineWidth = 1; c.stroke();
  };
  c.globalCompositeOperation = 'lighter';
  draw(hr, '#ff5a5a', 'rgba(255,90,90,.35)');
  draw(hg, '#4ade80', 'rgba(74,222,128,.35)');
  draw(hb, '#5b8cff', 'rgba(91,140,255,.35)');
  c.globalCompositeOperation = 'source-over';
  c.restore();
}

function toggleHist() {
  S.showHist = !S.showHist;
  $('#hist-canvas').classList.toggle('is-on', S.showHist);
  $('#hist-btn').classList.toggle('is-on', S.showHist);
  if (S.showHist) drawHistogram();
}

/* ---------- 吸管 / 自动白平衡 ---------- */
function readPixel(pos) {
  const cv = $('#glcanvas');
  const c = document.createElement('canvas');
  c.width = cv.width; c.height = cv.height;
  const g = c.getContext('2d');
  g.drawImage(cv, 0, 0);
  const x = clamp(Math.round(pos.x * c.width), 0, c.width - 1);
  const y = clamp(Math.round(pos.y * c.height), 0, c.height - 1);
  return Array.from(g.getImageData(x, y, 1, 1).data);
}

function rgbToHsl(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2; let h = 0, s = 0;
  const d = mx - mn;
  if (d > 1e-5) {
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}

function pickColor(pos) {
  const [r, g, b] = readPixel(pos);
  const a = adjust(); if (!a) return;
  if (S.module === 'color' && S.hslAxis) {
    const hsl = rgbToHsl(r / 255, g / 255, b / 255);
    let best = HSL_CHANNELS[0], bd = 1e9;
    HSL_CHANNELS.forEach(c => {
      const d = Math.abs(((hsl[0] * 360 - c.hue + 540) % 360) - 180);
      if (d < bd) { bd = d; best = c; }
    });
    a.hslChannel = best.id;
    setTool(null); renderPanel();
    toast(`已选中「${best.label}」通道`);
    return;
  }
  const avg = (r + g + b) / 3 || 1;
  a.temp = clamp(Math.round((avg - b) / avg * 180 - (avg - r) / avg * 60), -100, 100);
  a.tint = clamp(Math.round((avg - g) / avg * 160), -100, 100);
  a.wbPreset = null;
  setTool(null);
  pushHistory('白平衡吸管'); renderPanel(); requestRender();
  toast('已按取样点校正白平衡');
}

function autoWB() {
  const cv = $('#glcanvas');
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.drawImage(cv, 0, 0, 64, 64);
  const d = g.getImageData(0, 0, 64, 64).data;
  let r = 0, gg = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    if (mx - mn > 40) continue;
    r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++;
  }
  if (!n) { toast('画面过于鲜艳，无法自动判定'); return; }
  r /= n; gg /= n; b /= n;
  const a = adjust();
  a.temp = clamp(Math.round((gg - b) / gg * 160), -100, 100);
  a.tint = clamp(Math.round((r - gg) / gg * 120), -100, 100);
  a.wbPreset = null;
  requestRender();
  toast('已自动白平衡');
}

/* ---------- AI 智能选区（本地经典算法） ---------- */
async function runAISelect(kind, toSkin) {
  const e = E(); if (!e || !curPhoto()) return;
  toast('识别中…', 8000);
  await new Promise(r => setTimeout(r, 30));
  try {
    const mask = selectByModel(kind);
    const key = regMask(e, uid('ai'), mask);
    Engine.dropMaskTexture(key);
    if (toSkin) {
      e.skin.mask = mask; e.skin.maskKey = key; e.skin.enabled = true;
    } else {
      const L = curLayer();
      L.mask = mask; L.maskKey = key; L.invert = false;
    }
    pushHistory('AI 选区 ' + kind); renderPanel(); requestRender();
    toast(toSkin ? '已识别皮肤区域' : '已生成选区，可继续手动涂抹修整');
  } catch (err) {
    toast('识别失败：' + err.message, 2600);
  }
}

function selectByModel(kind) {
  const { w, h } = Engine.size();
  const k = Math.min(1, 512 / Math.max(w, h));
  const W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k));
  const src = document.createElement('canvas');
  src.width = W; src.height = H;
  const sg = src.getContext('2d');
  sg.drawImage($('#glcanvas'), 0, 0, W, H);
  const d = sg.getImageData(0, 0, W, H).data;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const og = out.getContext('2d');
  const od = og.createImageData(W, H);

  let mr = 0, mg = 0, mb = 0;
  if (kind === 'subject') {
    for (let i = 0; i < d.length; i += 4) { mr += d[i]; mg += d[i + 1]; mb += d[i + 2]; }
    const n = d.length / 4; mr /= n; mg /= n; mb /= n;
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      const [hh, ss, ll] = rgbToHsl(r, g, b);
      let m = 0;
      if (kind === 'sky') {
        const blue = Math.max(0, b - Math.max(r, g) * 0.9);
        const up = 1 - y / H;
        m = blue * 3.2 * (0.35 + up * 1.4) + (ll > 0.72 ? 0.25 * up : 0);
      } else if (kind === 'plant') {
        const green = g - Math.max(r, b);
        m = green * 4.5 + (hh > 0.2 && hh < 0.45 ? 0.25 * ss : 0);
      } else if (kind === 'skin') {
        const deg = hh * 360;
        m = (deg > 4 && deg < 55 ? 1 : 0) * (ss > 0.08 && ss < 0.85 ? 1 : 0) * (ll > 0.12 && ll < 0.98 ? 1 : 0);
      } else {
        const dist = Math.hypot(r - mr / 255, g - mg / 255, b - mb / 255);
        const cx = (x / W - 0.5) * 2, cy = (y / H - 0.5) * 2;
        const center = 1 - Math.min(1, Math.hypot(cx, cy) * 0.85);
        m = dist * 2.2 * (0.4 + center);
      }
      m = clamp(m, 0, 1);
      m = m * m * (3 - 2 * m);
      const v = Math.round(m * 255);
      od.data[i] = v; od.data[i + 1] = v; od.data[i + 2] = v; od.data[i + 3] = 255;
    }
  }
  og.putImageData(od, 0, 0);
  return out;
}

/* ---------- 智能消除：自动找瑕疵 ---------- */
function boxBlur(src, W, H, r) {
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * W + clamp(x, 0, W - 1)];
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = acc / (2 * r + 1);
      acc += src[y * W + clamp(x + r + 1, 0, W - 1)] - src[y * W + clamp(x - r, 0, W - 1)];
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, H - 1) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = acc / (2 * r + 1);
      acc += tmp[clamp(y + r + 1, 0, H - 1) * W + x] - tmp[clamp(y - r, 0, H - 1) * W + x];
    }
  }
  return out;
}

function autoBlemish() {
  const e = E(); if (!e || !curPhoto() || !curPhoto().imgEl) { toast('请先打开一张照片'); return; }
  toast('检测中…', 8000);
  setTimeout(() => {
    const src = $('#glcanvas');
    const W = 384, H = Math.max(2, Math.round(384 * src.height / src.width));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); g.drawImage(src, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;
    const lum = new Float32Array(W * H);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) lum[j] = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    const bl = boxBlur(lum, W, H, 4);
    const thr = S.blemishK || 22;

    const det = document.createElement('canvas'); det.width = W; det.height = H;
    const dg = det.getContext('2d');
    const dd = dg.createImageData(W, H);
    let hits = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const j = y * W + x, i = j * 4;
        const [hh, ss, ll] = rgbToHsl(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255);
        const deg = hh * 360;
        const skin = deg > 4 && deg < 55 && ss > 0.08 && ss < 0.85 && ll > 0.12 && ll < 0.98;
        const diff = Math.abs(lum[j] - bl[j]);
        if (skin && diff > thr) { dd.data[i] = 255; dd.data[i + 3] = 255; hits++; }
      }
    }
    dg.putImageData(dd, 0, 0);

    const m = ensureHealMask();
    const tmp = document.createElement('canvas'); tmp.width = m.width; tmp.height = m.height;
    tmp.getContext('2d').drawImage(det, 0, 0, m.width, m.height);
    const td = tmp.getContext('2d').getImageData(0, 0, m.width, m.height).data;
    const mg = m.getContext('2d');
    const md = mg.getImageData(0, 0, m.width, m.height);
    for (let i = 0; i < td.length; i += 4) md.data[i] = Math.max(md.data[i], td[i]);
    mg.putImageData(md, 0, 0);
    Engine.setHealMask(m);
    pushHistory('智能消除');
    renderPanel(); requestRender();
    toast(hits ? `已标记并修复 ${hits} 处瑕疵像素` : '没有检测到明显瑕疵，可调高灵敏度');
  }, 40);
}

/* ---------- 祛边：边缘带状修复 ---------- */
function edgeBandMask(k) {
  const e = E(); if (!e) return;
  const m = ensureHealMask();
  const g = m.getContext('2d');
  const W = m.width, H = m.height;
  const bw = W * k, bh = H * k;
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = '#ff0000';
  g.fillRect(0, 0, W, bh); g.fillRect(0, H - bh, W, bh);
  g.fillRect(0, 0, bw, H); g.fillRect(W - bw, 0, bw, H);
  g.globalCompositeOperation = 'source-over';
  Engine.setHealMask(m);
}
