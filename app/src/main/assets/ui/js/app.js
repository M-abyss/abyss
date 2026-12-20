/* ==========================================================================
   app.js —— 主逻辑（V1 最终版）
   状态 → 渲染。UI 由 params.js / presets.js 的 schema 驱动。
   模块：调色(光影/色彩/HSL/曲线) · 预设库 · 皮肤引擎 · 液化 · 祛瑕 ·
         蒙版图层 · AI 选区 · 裁剪 · 滤镜 · 边框 · 联机拍摄 · 导出
   ========================================================================== */

const S = {
  view: 'home',
  tab: 'light',
  dock: 'adjust',
  sub: null,                  // 更多面板里的子工具
  selectedTile: null,
  img: null,
  layers: [],
  activeLayer: 0,
  history: [],
  future: [],
  compare: false,
  connected: false,
  deviceModel: '',
  objects: [],
  zoom: 1, panX: 0, panY: 0,
  tool: null,                 // brush | eyedropper | crop | liquify | heal | null
  brushSize: 40,
  brushMode: 'add',
  crop: null,
  skin: defaultSkin(),
  heal: { mask: null, key: null },
  liq: { mode: 'push', size: 60, strength: 0.6 },
  preset: { id: null, k: 1, theme: '全部' },
  filter: { id: 'none', k: 1 },
  border: { enabled: false, size: 6, color: '#ffffff', style: 'solid' },
  hslAxis: 'hue',            // HSL 子标签：色相/饱和度/明度
  histCh: 'rgb',             // 直方图通道
  mode: 'image',             // 图像 / 精修
  rail: 'tool',
  showMask: false
};

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isPortraitPhone = () => window.matchMedia('(max-width: 859px)').matches;

/* ==========================================================================
   工具函数
   ========================================================================== */
let toastTimer = null;
function toast(msg, ms = 1800) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-on'), ms);
}

function modal(title, body, actions) {
  $('#modal-title').textContent = title;
  $('#modal-body').textContent = body;
  const box = $('#modal-actions');
  box.innerHTML = '';
  (actions || [{ label: '知道了', primary: true }]).forEach(a => {
    const b = el('button', 'btn' + (a.primary ? ' is-primary' : ''), a.label);
    b.onclick = () => { closeModal(); a.onClick && a.onClick(); };
    box.appendChild(b);
  });
  $('#modal').classList.add('is-on');
  $('#sheet-mask').classList.add('is-on');
}
function closeModal() { $('#modal').classList.remove('is-on'); $('#sheet-mask').classList.remove('is-on'); }
$('#sheet-mask').onclick = closeModal;

function fmtVal(p, v) {
  if (p.unit === 'EV') return v === 0 ? '0' : (v > 0 ? '+' : '') + v.toFixed(2);
  return (v > 0 ? '+' : '') + Math.round(v);
}

function layer() { return S.layers[S.activeLayer]; }
function adjust() { return layer() ? layer().adjust : null; }

/* ==========================================================================
   历史（撤销 / 重做）
   ========================================================================== */
function snapshot() {
  return {
    snap: JSON.stringify({
      layers: S.layers.map(l => ({ a: l.adjust, s: l.strength, i: l.invert, v: l.visible, n: l.name, mk: l.maskKey })),
      skin: S.skin, preset: S.preset, filter: S.filter, border: S.border,
      healKey: S.heal.key
    }),
    liq: Liquify.isEmpty() ? null : Liquify.snapshot()
  };
}
function pushHistory() {
  const h = snapshot();
  const last = S.history[S.history.length - 1];
  if (last && last.snap === h.snap) return;
  S.history.push(h);
  if (S.history.length > 40) S.history.shift();
  S.future.length = 0;
  syncHistoryButtons();
}
function restore(h) {
  const d = JSON.parse(h.snap);
  const old = S.layers;
  S.layers = d.layers.map((x, i) => {
    const prev = old[i];
    return {
      adjust: x.a, strength: x.s, invert: x.i, visible: x.v, name: x.n,
      mask: (prev && prev.maskKey === x.mk) ? prev.mask : null, maskKey: x.mk
    };
  });
  S.activeLayer = Math.min(S.activeLayer, S.layers.length - 1);
  S.skin = d.skin;
  S.preset = d.preset; S.filter = d.filter; S.border = d.border;
  if (h.liq) Liquify.restore(h.liq); else Liquify.reset();
  syncHistoryButtons();
  renderPanel();
  requestRender();
}
function undo() { if (!S.history.length) return; S.future.push(snapshot()); restore(S.history.pop()); }
function redo() { if (!S.future.length) return; S.history.push(snapshot()); restore(S.future.pop()); }
function syncHistoryButtons() {
  $('#btn-undo').disabled = !S.history.length;
  $('#btn-redo').disabled = !S.future.length;
}

/* ==========================================================================
   入口页
   ========================================================================== */
function renderHome() {
  const box = $('#home-groups');
  box.innerHTML = '';
  HOME_GROUPS.forEach(g => {
    const card = el('div', 'group');
    card.appendChild(el('div', 'group-head',
      `<div><div class="group-title">${g.title}</div><div class="group-sub">${g.sub}</div></div>
       <div class="group-count">${g.count}</div>`));
    const tiles = el('div', 'tiles');
    g.tiles.forEach(t => {
      const item = el('button', 'tile' + (S.selectedTile === t.id ? ' is-on' : ''),
        `<span class="tile-ico ${t.grad}">${ICON[t.icon] || ''}</span>
         <span class="tile-label">${t.label}</span>`);
      item.onclick = () => onTile(g, t);
      tiles.appendChild(item);
    });
    card.appendChild(tiles);
    box.appendChild(card);
  });
}

const TILE_ROUTE = {
  light: ['adjust', 'light'], wb: ['adjust', 'color'], hsl: ['adjust', 'hsl'], curve: ['adjust', 'curve'],
  subject: ['select', 'subject'], pet: ['select', 'pet'], sky: ['select', 'sky'], plant: ['select', 'plant'],
  filter: ['filter', null], portrait: ['more', 'skin'], crop: ['crop', null], border: ['more', 'border'],
  layers: ['select', 'layers'], newmask: ['select', 'newmask'],
  brush: ['select', 'brush'], line: ['select', 'line'], shape: ['select', 'shape'], color: ['select', 'color'],
  preset: ['filter', 'preset'], skin: ['more', 'skin'], liquify: ['more', 'liquify'], heal: ['more', 'heal'],
  connect: ['more', 'shoot'], shoot: ['more', 'shoot'], import: ['more', 'shoot'], export: ['more', 'shoot']
};

function onTile(group, tile) {
  S.selectedTile = tile.id;
  renderHome();
  if (tile.id === 'shoot' && S.connected) { shoot(); return; }
  if (tile.id === 'export' && S.img) { saveImage(); return; }
  if (!S.img) {
    toast('请先拍摄或导入一张照片');
    openEditor();
    return;
  }
  openEditor();
  const r = TILE_ROUTE[tile.id];
  if (r) { S.dock = r[0]; S.sub = r[1]; if (r[0] === 'adjust' && r[1]) S.tab = r[1]; renderDock(); renderTabs(); renderPanel(); }
  if (tile.id === 'liquify' && isPortraitPhone()) toast('液化在横屏/平板上体验更佳');
}

/* ==========================================================================
   编辑器：顶栏 / Tab / 工具坞
   ========================================================================== */
function openEditor() {
  $('#view-home').classList.remove('is-active');
  $('#view-editor').classList.add('is-active');
  S.view = 'editor';
  if (!S.layers.length) addLayer('基础调整', false);
  renderTabs(); renderDock(); renderPanel();
  renderRibbon(); renderRail(); renderHistTabs(); renderFilm();
  const pn = $('#proj-name');
  if (pn) pn.textContent = S.img ? (S.img.name || '未命名') : '未载入照片';
  fitAndRender();
}
function backHome() {
  $('#view-editor').classList.remove('is-active');
  $('#view-home').classList.add('is-active');
  S.view = 'home';
  renderHome();
}

function renderTabs() {
  const box = $('#tabs');
  box.innerHTML = '';
  TABS.forEach(t => {
    const b = el('button', 'tab' + (S.tab === t.id && S.dock === 'adjust' ? ' is-on' : ''),
      `<span class="tab-ico">${ICON[t.icon]}</span>${t.label}`);
    b.onclick = () => { S.dock = 'adjust'; S.tab = t.id; S.sub = null; renderDock(); renderTabs(); renderPanel(); };
    box.appendChild(b);
  });
}

function renderDock() {
  const box = $('#dock');
  box.innerHTML = '';
  DOCK.forEach(d => {
    const dot = (d.id === 'filter' && S.preset.id) || (d.id === 'more' && (S.skin.enabled || S.border.enabled))
      ? '<span class="dock-dot"></span>' : '';
    const b = el('button', 'dock-item' + (S.dock === d.id ? ' is-on' : ''),
      `<span class="dock-ico">${ICON[d.icon]}${dot}</span><span class="dock-label">${d.label}</span>`);
    b.onclick = () => { S.dock = d.id; S.sub = null; setTool(null); renderDock(); renderTabs(); renderPanel(); };
    box.appendChild(b);
  });
}

function setTool(t) {
  S.tool = t;
  const cv = $('#glcanvas');
  if (cv) cv.style.cursor = t ? 'crosshair' : '';
  updateBrushCursor();
}

/* ==========================================================================
   面板路由
   ========================================================================== */
function renderPanel() {
  const p = $('#panel');
  p.innerHTML = '';
  if (!S.img) { p.appendChild(el('div', 'empty', '点击顶部相机图标拍摄，或在「更多 → 联机拍摄」导入照片')); return; }
  if (!layer()) { p.appendChild(el('div', 'empty', '没有图层')); return; }

  if (S.dock === 'adjust') {
    if (S.tab === 'light') panelLight(p);
    else if (S.tab === 'color') panelColor(p);
    else if (S.tab === 'hsl') panelHSL(p);
    else panelCurve(p);
  } else if (S.dock === 'select') panelSelect(p);
  else if (S.dock === 'crop') panelCrop(p);
  else if (S.dock === 'filter') panelFilter(p);
  else panelMore(p);
}

function panelHead(p, icon, title, sub, onReset) {
  return section(p, title, { reset: onReset, sub: sub });
}

/** 像素蛋糕式可折叠分区，返回 body 容器 */
function section(p, title, opt = {}) {
  const sec = el('div', 'sec' + (opt.collapsed ? ' is-collapsed' : ''));
  const head = el('button', 'sec-head',
    `<svg class="sec-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
     <span class="sec-title">${title}</span>`);
  if (opt.reset) {
    const r = el('span', 'sec-reset', `${ICON.reset}重置`);
    r.onclick = e => { e.stopPropagation(); opt.reset(); pushHistory(); requestRender(); renderPanel(); };
    head.appendChild(r);
  }
  const body = el('div', 'sec-body');
  if (opt.sub) body.appendChild(el('div', 'sec-label', opt.sub));
  head.onclick = () => sec.classList.toggle('is-collapsed');
  sec.appendChild(head);
  sec.appendChild(body);
  p.appendChild(sec);
  return body;
}

/* 通用滑杆：get/set 抽象，可绑任意数值 */
function addSlider(p, def, get, set, onDone) {
  const wrap = el('div', 'param');
  wrap.appendChild(el('span', 'param-name', def.label));
  const sl = el('div', 'slider', `<div class="slider-track ${def.track || ''}"></div><div class="slider-thumb"></div>`);
  wrap.appendChild(sl);
  const valEl = el('input', 'param-val');
  valEl.type = 'text';
  valEl.inputMode = 'decimal';
  wrap.appendChild(valEl);
  p.appendChild(wrap);

  const track = $('.slider-track', sl);
  if (def.trackStyle) track.style.background = def.trackStyle;
  const fill = el('div', 'slider-fill');
  sl.insertBefore(fill, sl.lastChild);
  if (def.track && def.track !== 'tr-gray') fill.style.background = 'transparent';
  const thumb = $('.slider-thumb', sl);

  const fmt = v => (def.fmt ? def.fmt(v) : fmtVal(def, v));
  const paint = v => {
    const t = (v - def.min) / (def.max - def.min);
    thumb.style.left = (t * 100) + '%';
    fill.style.width = (t * 100) + '%';
    if (document.activeElement !== valEl) valEl.value = fmt(v);
  };
  paint(get());

  valEl.addEventListener('change', () => {
    let v = parseFloat(valEl.value);
    if (isNaN(v)) { paint(get()); return; }
    v = clamp(Math.round(v / def.step) * def.step, def.min, def.max);
    set(v); paint(v); requestRender();
    onDone ? onDone() : pushHistory();
  });
  valEl.addEventListener('keydown', e => { if (e.key === 'Enter') valEl.blur(); });

  let startX = 0, startV = 0, moved = false;
  const onMove = e => {
    const rect = sl.getBoundingClientRect();
    let v = startV + ((e.clientX - startX) / rect.width) * (def.max - def.min);
    v = clamp(Math.round(v / def.step) * def.step, def.min, def.max);
    if (v !== get()) { set(v); paint(v); requestRender(); moved = true; }
  };
  const onUp = () => {
    sl.removeEventListener('pointermove', onMove);
    sl.removeEventListener('pointerup', onUp);
    sl.removeEventListener('pointercancel', onUp);
    if (moved) { onDone ? onDone() : pushHistory(); }
  };
  sl.addEventListener('pointerdown', e => {
    const rect = sl.getBoundingClientRect();
    startX = e.clientX;
    startV = clamp(def.min + ((e.clientX - rect.left) / rect.width) * (def.max - def.min), def.min, def.max);
    startV = Math.round(startV / def.step) * def.step;
    set(startV); paint(startV); requestRender();
    sl.setPointerCapture(e.pointerId);
    sl.addEventListener('pointermove', onMove);
    sl.addEventListener('pointerup', onUp);
    sl.addEventListener('pointercancel', onUp);
    e.preventDefault();
  });
  return { repaint: () => paint(get()) };
}

function addParamSlider(p, key) {
  const d = PARAM[key], a = adjust();
  return addSlider(p, d, () => a[key], v => { a[key] = v; });
}

function chipRow(p, items, cls) {
  const row = el('div', 'chips' + (cls ? ' ' + cls : ''));
  items.forEach(it => row.appendChild(it));
  p.appendChild(row);
  return row;
}
function chip(label, on, onClick, icon) {
  const b = el('button', 'chip' + (on ? ' is-on' : ''), (icon ? ICON[icon] : '') + label);
  b.onclick = onClick;
  return b;
}

/* ---------- 光影 ---------- */
function panelLight(p) {
  p = panelHead(p, ICON.sun, '光影', '曝光 · 对比 · 高光 · 阴影', () => {
    const a = adjust();
    ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'].forEach(k => a[k] = PARAM[k].def);
  });
  ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'].forEach(k => addParamSlider(p, k));
}

/* ---------- 色彩 / 白平衡 ---------- */
function panelColor(p) {
  const a = adjust();
  p = panelHead(p, ICON.wb, '白平衡', '自动、吸管或预设', () => {
    a.temp = 0; a.tint = 0; a.wbPreset = null;
  });
  chipRow(p, [
    chip('自动白平衡', false, () => { autoWB(); pushHistory(); renderPanel(); }, 'half'),
    chip('吸管', S.tool === 'eyedropper', () => {
      setTool(S.tool === 'eyedropper' ? null : 'eyedropper'); renderPanel();
      toast(S.tool ? '在照片上点一下取色' : '已取消吸管');
    }, 'eyedrop')
  ]);
  chipRow(p, WB_PRESETS.map(w => chip(w.label, a.wbPreset === w.id, () => {
    a.wbPreset = w.id; a.temp = w.temp; a.tint = w.tint;
    pushHistory(); renderPanel(); requestRender();
  })));
  ['temp', 'tint', 'saturation', 'vibrance'].forEach(k => addParamSlider(p, k));
}

/* ---------- HSL ---------- */
function panelHSL(p) {
  const a = adjust();
  p = panelHead(p, ICON.hsl, 'HSL 调整', '八通道 · 肤色', () => {
    HSL_CHANNELS.forEach(c => a.hsl[c.id] = { hue: 0, sat: 0, lum: 0 });
  });

  const skinBtn = chip('肤色保护', a.skinProtect, () => {
    a.skinProtect = !a.skinProtect; pushHistory(); renderPanel(); requestRender();
  }, 'person');
  if (a.skinProtect) skinBtn.classList.add('is-accent');
  chipRow(p, [
    skinBtn,
    chip('吸管', S.tool === 'eyedropper', () => {
      setTool(S.tool === 'eyedropper' ? null : 'eyedropper'); renderPanel();
      toast(S.tool ? '在照片上点一下选中该色通道' : '已取消');
    }, 'eyedrop')
  ]);

  const st = el('div', 'subtabs');
  HSL_AXES.forEach(ax => {
    const b = el('button', 'subtab' + (S.hslAxis === ax.id ? ' is-on' : ''), ax.label);
    b.onclick = () => { S.hslAxis = ax.id; renderPanel(); };
    st.appendChild(b);
  });
  p.appendChild(st);

  const axis = HSL_AXES.find(x => x.id === S.hslAxis) || HSL_AXES[0];
  HSL_CHANNELS.forEach(c => {
    const cur = a.hsl[c.id];
    const grad = axis.id === 'hue'
      ? `linear-gradient(90deg, ${c.color}, #b9b9c9 50%, ${c.color})`
      : axis.id === 'sat'
        ? `linear-gradient(90deg, #6b6f76, ${c.color})`
        : `linear-gradient(90deg, #111, ${c.color} 60%, #fff)`;
    addSlider(p,
      { label: c.label, min: -100, max: 100, step: 1, trackStyle: grad },
      () => cur[axis.id],
      v => { cur[axis.id] = v; });
  });
}

/* ---------- 曲线 ---------- */
function panelCurve(p) {
  const a = adjust();
  p = panelHead(p, ICON.curve, '曲线', 'RGB · 单通道', () => {
    a.curve = { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] };
  });
  chipRow(p, [['rgb', 'RGB'], ['r', '红'], ['g', '绿'], ['b', '蓝']].map(([id, label]) =>
    chip(label, a.curveChannel === id, () => { a.curveChannel = id; renderPanel(); })));

  const box = el('div', 'curve');
  const cv = el('canvas');
  box.appendChild(cv);
  p.appendChild(box);
  drawCurve(cv, a);

  const pts = a.curve[a.curveChannel];
  let dragIdx = -1;
  const toPt = e => {
    const r = box.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp(1 - (e.clientY - r.top) / r.height, 0, 1)];
  };
  box.addEventListener('pointerdown', e => {
    const [x, y] = toPt(e);
    let best = -1, bd = 1e9;
    pts.forEach((pt, i) => { const d = Math.hypot(pt[0] - x, pt[1] - y); if (d < bd) { bd = d; best = i; } });
    if (bd > 0.09) { pts.push([x, y]); pts.sort((m, n) => m[0] - n[0]); best = pts.findIndex(q => q[0] === x && q[1] === y); }
    dragIdx = best;
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  box.addEventListener('pointermove', e => {
    if (dragIdx < 0) return;
    const [x, y] = toPt(e);
    const lo = dragIdx > 0 ? pts[dragIdx - 1][0] + 0.02 : 0;
    const hi = dragIdx < pts.length - 1 ? pts[dragIdx + 1][0] - 0.02 : 1;
    pts[dragIdx] = [clamp(x, lo, hi), y];
    drawCurve(cv, a); requestRender();
  });
  const end = () => { if (dragIdx < 0) return; dragIdx = -1; pushHistory(); };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('dblclick', e => {
    const [x, y] = toPt(e);
    let best = -1, bd = 1e9;
    pts.forEach((pt, i) => { const d = Math.hypot(pt[0] - x, pt[1] - y); if (d < bd) { bd = d; best = i; } });
    if (best > 0 && best < pts.length - 1 && bd < 0.1) { pts.splice(best, 1); drawCurve(cv, a); requestRender(); pushHistory(); }
  });
}

function drawCurve(cv, a) {
  const r = cv.parentElement.getBoundingClientRect();
  if (!r.width) return;
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(2, r.width * dpr); cv.height = Math.max(2, r.height * dpr);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, cv.width, cv.height);
  g.save(); g.scale(dpr, dpr);
  const W = r.width, H = r.height;
  g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, H); g.lineTo(W, 0); g.stroke();
  const cols = { rgb: '#fff', r: '#ef4444', g: '#22c55e', b: '#3b82f6' };
  ['r', 'g', 'b'].forEach(k => { if (k !== a.curveChannel) strokeCurve(g, a.curve[k], W, H, cols[k], 1, 0.35); });
  strokeCurve(g, a.curve[a.curveChannel], W, H, cols[a.curveChannel], 2.2, 1);
  a.curve[a.curveChannel].forEach(pt => {
    g.beginPath(); g.arc(pt[0] * W, (1 - pt[1]) * H, 5, 0, Math.PI * 2);
    g.fillStyle = '#fff'; g.fill();
    g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 1; g.stroke();
  });
  g.restore();
}

function strokeCurve(g, pts, W, H, color, lw, alpha) {
  const arr = Engine.curveToArray(pts, 128);
  g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = lw;
  g.beginPath();
  for (let i = 0; i < arr.length; i++) {
    const x = (i / (arr.length - 1)) * W, y = (1 - arr[i]) * H;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke(); g.globalAlpha = 1;
}

/* ---------- 滤镜 + 预设库 ---------- */
const FILTERS = [
  { id: 'none',  label: '原图', color: {} },
  { id: 'warm',  label: '暖调', color: { temp: 26, saturation: 8 } },
  { id: 'cool',  label: '冷调', color: { temp: -26, tint: 4 } },
  { id: 'film',  label: '胶片', color: { contrast: 18, saturation: -12, highlights: -18, shadows: 14, temp: 8 } },
  { id: 'mono',  label: '黑白', color: { saturation: -100, contrast: 22 } },
  { id: 'fade',  label: '褪色', color: { contrast: -22, blacks: 26, saturation: -16 } },
  { id: 'vivid', label: '鲜艳', color: { saturation: 34, vibrance: 26, contrast: 12 } },
  { id: 'matte', label: '哑光', color: { contrast: -12, blacks: 18, whites: -10 } }
];

function panelFilter(p) {
  const a = adjust();
  p = panelHead(p, ICON.filter, '滤镜与预设', '一键风格 · 可继续微调', () => {
    Object.assign(a, defaultAdjust());
    S.filter = { id: 'none', k: 1 };
    S.preset = { ...S.preset, id: null };
    Object.assign(S.skin, defaultSkin(), { enabled: false });
  });

  const grid = el('div', 'chip-grid');
  FILTERS.forEach(f => {
    const b = el('button', 'fchip' + (S.filter.id === f.id ? ' is-on' : ''),
      `<span class="fchip-swatch" style="background:${swatchOf(f.color)}"></span><span>${f.label}</span>`);
    b.onclick = () => applyFilter(f.id);
    grid.appendChild(b);
  });
  p.appendChild(grid);

  addSlider(p, { label: '滤镜强度', min: 0, max: 150, step: 1, track: 'tr-gray' },
    () => Math.round(S.filter.k * 100),
    v => { if (!S.filter.base) return; S.filter.k = v / 100; applyColorLayer(S.filter.base, S.filter.k); },
    () => { pushHistory(); });

  const ps = section(p, '预设库 · ' + PRESETS.length + ' 套');
  const themes = ['全部', ...PRESET_TAGS.theme];
  chipRow(ps, themes.map(t => chip(t, S.preset.theme === t, () => { S.preset.theme = t; renderPanel(); })));

  const list = PRESETS.filter(x => S.preset.theme === '全部' || x.theme === S.preset.theme);
  const cards = el('div', 'preset-grid');
  list.forEach(pr => {
    const on = S.preset.id === pr.id;
    const c = el('button', 'pcard' + (on ? ' is-on' : ''),
      `<span class="pcard-swatch" style="background:${swatchOf(pr.color)}"></span>
       <span class="pcard-name">${pr.name}</span>
       <span class="pcard-tags">${pr.strength} · ${pr.skin}${pr.skinLayer ? ' · 含皮肤' : ''}</span>`);
    c.onclick = () => applyPreset(pr.id);
    cards.appendChild(c);
  });
  ps.appendChild(cards);

  addSlider(ps, { label: '预设强度', min: 0, max: 150, step: 1, track: 'tr-gray' },
    () => Math.round(S.preset.k * 100),
    v => {
      const pr = presetById(S.preset.id);
      if (!pr) return;
      S.preset.k = v / 100;
      applyColorLayer(pr.color, S.preset.k);
      applySkinLayer(pr.skinLayer, S.preset.k);
    },
    () => pushHistory());
}

function swatchOf(color) {
  const t = clamp((color.temp || 0) / 60, -1, 1);
  const s = clamp((color.saturation == null ? 0 : color.saturation) / 60, -1, 1);
  const c = clamp((color.contrast || 0) / 60, -1, 1);
  const e = clamp((color.exposure || 0) / 1.2, -1, 1);
  const base = [128 + t * 60 + c * 20, 128 + s * 22 - t * 10 + c * 20, 128 - t * 60 - s * 10 + c * 20];
  const k = 1 + e * 0.35;
  const mono = (color.saturation || 0) <= -90;
  const v = base.map(x => Math.round(clamp(mono ? (x * 0.3 + 128 * 0.7) * k : x * k, 12, 245)));
  return `linear-gradient(135deg, rgb(${v[0]},${v[1]},${v[2]}), rgb(${Math.round(v[0] * .72)},${Math.round(v[1] * .72)},${Math.round(v[2] * .78)}))`;
}

function applyColorLayer(color, k) {
  const a = adjust();
  const keep = { hslChannel: a.hslChannel, curveChannel: a.curveChannel, skinProtect: a.skinProtect, wbPreset: null };
  Object.assign(a, defaultAdjust(), keep);
  const scaled = scaleColorLayer(color || {}, k);
  for (const key in scaled) {
    if (key === 'hsl') {
      for (const ch in scaled.hsl) Object.assign(a.hsl[ch], scaled.hsl[ch]);
    } else if (key === 'curve') {
      a.curve = JSON.parse(JSON.stringify(scaled.curve));
    } else {
      a[key] = scaled[key];
    }
  }
  a.exposure = Math.round(a.exposure * 100) / 100;
}

function applySkinLayer(sk, k) {
  if (!sk) { Object.assign(S.skin, defaultSkin(), { enabled: false }); return; }
  const s = scaleSkinLayer(sk, k);
  Object.assign(S.skin, defaultSkin(), s, { enabled: k > 0 });
}

function applyFilter(id) {
  const f = FILTERS.find(x => x.id === id) || FILTERS[0];
  S.filter = { id: f.id, k: 1, base: f.color };
  S.preset = { ...S.preset, id: null };
  applyColorLayer(f.color, 1);
  pushHistory(); renderPanel(); requestRender();
}

function applyPreset(id) {
  const pr = presetById(id);
  if (!pr) return;
  S.preset = { ...S.preset, id, k: 1 };
  S.filter = { id: 'none', k: 1, base: {} };
  applyColorLayer(pr.color, 1);
  applySkinLayer(pr.skinLayer, 1);
  pushHistory(); renderPanel(); requestRender();
  toast(`已套用「${pr.name}」`);
}

/* ---------- 选区 / 蒙版 / 图层 ---------- */
function panelSelect(p) {
  const L = layer();
  p = panelHead(p, ICON.layers, '蒙版与图层', 'AI 选区 · 手动涂抹 · 图层栈', null);

  p.appendChild(el('div', 'sec-label', 'AI 智能选区'));
  chipRow(p, [['subject', '主体', 'person'], ['pet', '宠物', 'pet'], ['sky', '天空', 'sky'], ['plant', '绿植', 'leaf']]
    .map(([id, label, ic]) => chip(label, false, () => runAISelect(id), ic)));

  p.appendChild(el('div', 'sec-label', '手动涂抹'));
  chipRow(p, [['add', '加选'], ['sub', '减选'], ['erase', '擦除']].map(([m, label]) =>
    chip(label, S.brushMode === m && S.tool === 'brush', () => {
      S.brushMode = m; ensureMask(); setTool('brush'); renderPanel();
    })));

  addSlider(p, { label: '画笔大小', min: 5, max: 120, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.brushSize, v => { S.brushSize = v; updateBrushCursor(); }, () => {});

  addSlider(p, { label: '蒙版浓度', min: 0, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => Math.round((L.strength ?? 1) * 100), v => { L.strength = v / 100; });

  chipRow(p, [
    chip('反相蒙版', L.invert, () => { L.invert = !L.invert; pushHistory(); renderPanel(); requestRender(); }),
    chip('清除蒙版', false, () => { L.mask = null; L.maskKey = null; pushHistory(); renderPanel(); requestRender(); }),
    chip('显示蒙版', S.showMask, () => { S.showMask = !S.showMask; renderPanel(); requestRender(); })
  ]);

  p.appendChild(el('div', 'sec-label', '图层'));
  chipRow(p, S.layers.map((l, i) => chip(`${i + 1} ${l.name}`, i === S.activeLayer, () => {
    S.activeLayer = i; renderPanel(); requestRender();
  })));
  chipRow(p, [
    chip('新建图层', false, () => { addLayer('图层 ' + (S.layers.length + 1), true); pushHistory(); renderPanel(); }, 'plus'),
    chip('删除图层', false, () => {
      if (S.layers.length <= 1) { toast('至少保留一个图层'); return; }
      S.layers.splice(S.activeLayer, 1);
      S.activeLayer = Math.max(0, S.activeLayer - 1);
      pushHistory(); renderPanel(); requestRender();
    })
  ]);
}

/* ---------- 裁剪 ---------- */
function panelCrop(p) {
  p = panelHead(p, ICON.crop, '裁剪', '比例 · 旋转', () => { S.crop = null; setTool(null); requestRender(); });
  const ratios = [['free', '自由'], ['1', '1:1'], ['4/3', '4:3'], ['3/2', '3:2'], ['16/9', '16:9'], ['3/4', '3:4'], ['2/3', '2:3']];
  chipRow(p, ratios.map(([id, label]) => chip(label, (S.crop && S.crop.ratio) === id, () => {
    S.crop = { ratio: id }; setTool('crop'); renderPanel();
    toast('在照片上拖动选择裁剪区域');
  })));
  chipRow(p, [
    chip('左转 90°', false, () => rotateImage(-90)),
    chip('右转 90°', false, () => rotateImage(90)),
    chip('应用裁剪', false, applyCrop)
  ]).lastChild.classList.add('is-accent');
}

function rotateImage(deg) {
  const src = $('#glcanvas');
  const { w, h } = Engine.size();
  const off = document.createElement('canvas');
  off.width = h; off.height = w;
  const g = off.getContext('2d');
  g.translate(off.width / 2, off.height / 2);
  g.rotate(deg * Math.PI / 180);
  g.drawImage(src, -w / 2, -h / 2);
  Engine.setImage(off);
  S.img = { ...S.img, width: off.width, height: off.height };
  S.layers.forEach(l => { l.mask = null; l.maskKey = null; });
  pushHistory(); fitAndRender(); renderPanel();
  toast('已旋转');
}

/* ---------- 更多（工具箱） ---------- */
function panelMore(p) {
  const tools = [
    { id: 'shoot',   label: '联机拍摄', icon: 'camera' },
    { id: 'skin',    label: '皮肤',     icon: 'skin'   },
    { id: 'liquify', label: '液化',     icon: 'liquify' },
    { id: 'heal',    label: '祛瑕',     icon: 'heal'   },
    { id: 'border',  label: '边框',     icon: 'border' }
  ];
  const box = el('div', 'toolbox');
  tools.forEach(t => {
    const b = el('button', 'tool' + (S.sub === t.id ? ' is-on' : ''),
      `<span class="tool-ico">${ICON[t.icon]}</span><span class="tool-label">${t.label}</span>`);
    b.onclick = () => { S.sub = S.sub === t.id ? null : t.id; setTool(null); renderPanel(); };
    box.appendChild(b);
  });
  p.appendChild(box);

  if (S.sub === 'skin') panelSkin(p);
  else if (S.sub === 'liquify') panelLiquify(p);
  else if (S.sub === 'heal') panelHeal(p);
  else if (S.sub === 'border') panelBorder(p);
  else panelShoot(p);
}

/* ---------- 皮肤引擎 ---------- */
function panelSkin(p) {
  p = panelHead(p, ICON.skin, '皮肤引擎', '频率分离磨皮 · 肤色统一 · 提亮', () => {
    Object.assign(S.skin, defaultSkin(), { enabled: false });
  });
  const sw = el('button', 'switch' + (S.skin.enabled ? ' is-on' : ''),
    `<span class="switch-knob"></span><span class="switch-text">${S.skin.enabled ? '已开启' : '未开启'}</span>`);
  sw.onclick = () => { S.skin.enabled = !S.skin.enabled; pushHistory(); renderPanel(); requestRender(); };
  p.appendChild(sw);

  ['smooth', 'unify', 'brighten', 'radius', 'targetHue', 'targetSat'].forEach(k => {
    const d = SKIN_PARAM[k];
    const isSat = k === 'targetSat';
    addSlider(p, d,
      () => (isSat ? Math.round(S.skin.targetSat * 100) : S.skin[k]),
      v => {
        if (isSat) S.skin.targetSat = v / 100; else S.skin[k] = v;
        S.skin.enabled = true;
      });
  });

  addSlider(p, { label: '细节保留', min: 0, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => Math.round(S.skin.detailKeep * 100), v => { S.skin.detailKeep = v / 100; });

  chipRow(p, [
    chip('识别皮肤区域', false, () => { runAISelect('skin', true); }),
    chip('清除皮肤蒙版', false, () => { S.skin.mask = null; S.skin.maskKey = null; pushHistory(); requestRender(); })
  ]);
}

/* ---------- 液化 ---------- */
function panelLiquify(p) {
  p = panelHead(p, ICON.liquify, '液化', '推 · 拉 · 旋转 · 膨胀 · 收缩', () => { Liquify.reset(); });
  if (isPortraitPhone()) {
    p.appendChild(el('div', 'notice', '方案要求：手机竖屏隐藏液化，横屏或平板上可用。'));
  }
  const grid = el('div', 'chip-grid');
  LIQUIFY_BRUSHES.forEach(b => {
    const c = el('button', 'fchip' + (S.liq.mode === b.id && S.tool === 'liquify' ? ' is-on' : ''),
      `<span class="fchip-swatch" style="background:linear-gradient(135deg,#8f7bd8,#3d2f6e)"></span><span>${b.label}</span>`);
    c.onclick = () => { S.liq.mode = b.id; ensureMaskless(); setTool('liquify'); renderPanel(); };
    grid.appendChild(c);
  });
  p.appendChild(grid);

  addSlider(p, { label: '笔刷大小', min: 10, max: 160, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.liq.size, v => { S.liq.size = v; updateBrushCursor(); }, () => {});
  addSlider(p, { label: '笔刷力度', min: 10, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => Math.round(S.liq.strength * 100), v => { S.liq.strength = v / 100; }, () => {});
  addSlider(p, { label: '整体强度', min: 0, max: 200, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => 100, v => { Liquify.scale(v / 100); requestRender(); }, () => { Liquify.scale(1); pushHistory(); });

  chipRow(p, [
    chip('全部还原', false, () => { Liquify.reset(); pushHistory(); requestRender(); toast('已还原液化'); })
  ]);
}
function ensureMaskless() { if (S.tool !== 'liquify') setTool('liquify'); }

/* ---------- 祛瑕 ---------- */
function panelHeal(p) {
  p = panelHead(p, ICON.heal, '祛瑕', '点涂瑕疵 · 低频填充', () => {
    S.heal.mask = null; S.heal.key = null; Engine.setHealMask(null); setTool(null);
  });
  chipRow(p, [
    chip('点涂祛瑕', S.tool === 'heal', () => {
      if (S.tool === 'heal') { setTool(null); } else { ensureHealMask(); setTool('heal'); }
      renderPanel();
    }, 'brush'),
    chip('清除', false, () => { S.heal.mask = null; S.heal.key = null; Engine.setHealMask(null); pushHistory(); requestRender(); })
  ]);
  addSlider(p, { label: '笔刷大小', min: 5, max: 120, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.brushSize, v => { S.brushSize = v; updateBrushCursor(); }, () => {});
  addSlider(p, { label: '修复强度', min: 0, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.skin.heal, v => { S.skin.heal = v; });
}

/* ---------- 边框 ---------- */
function panelBorder(p) {
  p = panelHead(p, ICON.border, '边框', '纯色 · 留白 · 暗角', () => {
    S.border = { enabled: false, size: 6, color: '#ffffff', style: 'solid' };
    applyBorderPreview();
  });
  const sw = el('button', 'switch' + (S.border.enabled ? ' is-on' : ''),
    `<span class="switch-knob"></span><span class="switch-text">${S.border.enabled ? '已开启' : '未开启'}</span>`);
  sw.onclick = () => { S.border.enabled = !S.border.enabled; applyBorderPreview(); pushHistory(); renderPanel(); };
  p.appendChild(sw);

  chipRow(p, [['solid', '纯色'], ['white', '留白'], ['vignette', '暗角']].map(([id, label]) =>
    chip(label, S.border.style === id, () => { S.border.style = id; S.border.enabled = true; applyBorderPreview(); pushHistory(); renderPanel(); })));

  addSlider(p, { label: '边框大小', min: 0, max: 30, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => S.border.size, v => { S.border.size = v; S.border.enabled = true; applyBorderPreview(); });

  const colors = ['#ffffff', '#000000', '#f7c948', '#e5e7eb', '#111827', '#b91c1c'];
  const row = el('div', 'chips');
  colors.forEach(c => {
    const b = el('button', 'color-dot' + (S.border.color === c ? ' is-on' : ''));
    b.style.background = c;
    b.onclick = () => { S.border.color = c; S.border.enabled = true; applyBorderPreview(); pushHistory(); renderPanel(); };
    row.appendChild(b);
  });
  p.appendChild(row);
}

/* ---------- 联机拍摄 ---------- */
function panelShoot(p) {
  p = panelHead(p, ICON.camera, '联机拍摄', '遥控快门 · 拍后自动导入', null);

  chipRow(p, [
    chip(S.connected ? '✓ 已连接 ' + (S.deviceModel || '相机') : '连接相机', S.connected,
      () => S.connected ? disconnectCamera() : connectCamera(), 'link'),
    chip('遥控快门', false, shoot, 'camera'),
    chip('刷新列表', false, async () => { await refreshObjects(); renderPanel(); })
  ]);

  chipRow(p, [
    chip('导入本地照片', false, pickLocalImage, 'import'),
    chip('导出到相册', false, saveImage, 'export')
  ]).lastChild.classList.add('is-accent');

  if (S.objects.length) {
    p.appendChild(el('div', 'sec-label', `相机内照片（${S.objects.length}）`));
    const film = el('div', 'film');
    S.objects.slice(0, 60).forEach(o => {
      const it = el('div', 'film-item', `<img loading="lazy" src="${Bridge.thumbUrl(o.handle)}"><span class="film-badge">${((o.size || 0) / 1048576).toFixed(1)}M</span>`);
      it.onclick = () => loadObject(o);
      film.appendChild(it);
    });
    p.appendChild(film);
  } else if (S.connected) {
    p.appendChild(el('div', 'empty', '相机内没有照片'));
  }
}

/* ==========================================================================
   图层 / 蒙版
   ========================================================================== */
function addLayer(name, withMask) {
  S.layers.push({ name: name || '图层', adjust: defaultAdjust(), mask: null, maskKey: null, strength: 1, invert: false, visible: true });
  S.activeLayer = S.layers.length - 1;
  if (withMask) ensureMask();
}

function ensureMask() {
  const L = layer();
  if (L.mask) return;
  const { w, h } = Engine.size();
  const k = Math.min(1, 1024 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w * k));
  c.height = Math.max(2, Math.round(h * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  L.mask = c;
  L.maskKey = 'm' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  Engine.dropMaskTexture(L.maskKey);
}

function ensureHealMask() {
  if (S.heal.mask) return;
  const { w, h } = Engine.size();
  const k = Math.min(1, 1024 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w * k));
  c.height = Math.max(2, Math.round(h * k));
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
  S.heal.mask = c;
  S.heal.key = 'h' + Date.now();
}

/* ==========================================================================
   渲染
   ========================================================================== */
let renderQueued = false;
function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; doRender(); });
}

function engineOpt(extra) {
  const skin = { ...S.skin };
  if (S.skin.mask) skin.maskTex = Engine.maskTexture(S.skin.mask, S.skin.maskKey);
  return { bypass: S.compare, skin, liquify: !Liquify.isEmpty(), ...(extra || {}) };
}

function doRender() {
  if (!S.img) return;
  Liquify.sync();
  if (S.heal.mask) Engine.setHealMask(S.heal.mask);
  const visible = S.layers.filter(l => l.visible);
  Engine.render(visible.length ? visible : S.layers, engineOpt());
  scheduleHistogram();
}

function fitAndRender() {
  if (!S.img) return;
  const box = $('#preview').getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  Engine.fitCanvas(Math.max(40, box.width - 8), Math.max(40, box.height - 8), dpr);
  applyBorderPreview();
  requestRender();
}
window.addEventListener('resize', () => {
  if (S.view !== 'editor') return;
  fitAndRender();
  const cv = $('.curve canvas'); if (cv && adjust()) drawCurve(cv, adjust());
});

/* ==========================================================================
   图片载入
   ========================================================================== */
async function loadImageFromUrl(url, name) {
  toast('载入中…', 60000);
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('图片载入失败')); img.src = url; });
    Engine.setImage(img);
    S.img = { name: name || 'photo.jpg', width: img.naturalWidth, height: img.naturalHeight };
    S.layers = []; S.history = []; S.future = []; S.activeLayer = 0;
    Liquify.reset();
    S.heal = { mask: null, key: null }; Engine.setHealMask(null);
    S.skin = defaultSkin();
    S.preset = { id: null, k: 1, theme: '全部' };
    S.filter = { id: 'none', k: 1 };
    addLayer('基础调整', false);
    syncHistoryButtons();
    $('#preview-hint').style.display = '';
    renderFilm();
    const pn = $('#proj-name');
    if (pn) pn.textContent = S.img.name || '未命名';
    if (S.view !== 'editor') openEditor(); else { renderPanel(); fitAndRender(); }
    toast('已载入 ' + (name || ''), 1200);
  } catch (e) {
    toast('载入失败: ' + e.message, 2600);
  }
}

function pickLocalImage() {
  const inp = el('input');
  inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) loadImageFromUrl(URL.createObjectURL(f), f.name); };
  inp.click();
}

/* ==========================================================================
   预览区手势：缩放 / 平移 / 长按对比 / 画笔 / 液化 / 祛瑕 / 吸管 / 裁剪
   ========================================================================== */
function initPreviewGestures() {
  const pv = $('#preview');
  const pts = new Map();
  let startDist = 0, startZoom = 1, startPan = null;
  let pressTimer = null, drawing = false, lastPos = null;

  const apply = () => {
    const cv = $('#glcanvas');
    cv.style.transform = `translate(${S.panX}px, ${S.panY}px) scale(${S.zoom})`;
    const b = $('#border-ov');
    if (b) b.style.transform = cv.style.transform;
    updateBrushCursor();
  };
  S.applyTransform = apply;

  pv.addEventListener('pointerdown', e => {
    if (!S.img || e.target.closest('.brush-cursor')) return;
    pv.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (S.tool) {
      handleToolDown(e); drawing = true; lastPos = { x: e.clientX, y: e.clientY };
      e.preventDefault(); return;
    }
    if (pts.size === 1) {
      pressTimer = setTimeout(() => { S.compare = true; requestRender(); }, 450);
      startPan = { x: e.clientX - S.panX, y: e.clientY - S.panY };
    } else if (pts.size === 2) {
      clearTimeout(pressTimer);
      const [a, b] = Array.from(pts.values());
      startDist = Math.hypot(a.x - b.x, a.y - b.y);
      startZoom = S.zoom;
    }
  });

  pv.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    updateBrushCursor(e);
    if (drawing) { handleToolMove(e, lastPos); lastPos = { x: e.clientX, y: e.clientY }; return; }
    if (pts.size === 2) {
      const [a, b] = Array.from(pts.values());
      S.zoom = clamp(startZoom * (Math.hypot(a.x - b.x, a.y - b.y) / startDist), 1, 8);
      apply();
    } else if (pts.size === 1 && S.zoom > 1 && startPan) {
      S.panX = e.clientX - startPan.x; S.panY = e.clientY - startPan.y;
      apply();
    }
  });

  const up = e => {
    pts.delete(e.pointerId);
    clearTimeout(pressTimer);
    if (drawing) { drawing = false; handleToolUp(); }
    if (S.compare && pts.size === 0) { S.compare = false; requestRender(); }
    if (S.zoom <= 1) { S.panX = 0; S.panY = 0; apply(); }
    startPan = null;
  };
  pv.addEventListener('pointerup', up);
  pv.addEventListener('pointercancel', up);
  pv.addEventListener('dblclick', () => { S.zoom = 1; S.panX = 0; S.panY = 0; apply(); });
  pv.addEventListener('wheel', e => {
    if (!S.img) return;
    e.preventDefault();
    S.zoom = clamp(S.zoom * (e.deltaY < 0 ? 1.1 : 0.9), 1, 8);
    if (S.zoom <= 1) { S.panX = 0; S.panY = 0; }
    apply();
  }, { passive: false });
}

function toImageXY(e) {
  const cv = $('#glcanvas');
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}

function handleToolDown(e) {
  const pos = toImageXY(e);
  if (S.tool === 'eyedropper') { pickColor(pos); return; }
  if (S.tool === 'crop') { S.crop = S.crop || { ratio: 'free' }; S.crop.x0 = pos.x; S.crop.y0 = pos.y; S.crop.x1 = pos.x; S.crop.y1 = pos.y; return; }
  if (S.tool === 'brush') { ensureMask(); paintMask(pos, pos); return; }
  if (S.tool === 'heal') { ensureHealMask(); paintHeal(pos, pos); return; }
  if (S.tool === 'liquify') { S._liqLast = pos; }
}
function handleToolMove(e, last) {
  const pos = toImageXY(e);
  if (S.tool === 'crop' && S.crop) { S.crop.x1 = pos.x; S.crop.y1 = pos.y; drawCropOverlay(); return; }
  if (S.tool === 'brush') { paintMask(last ? toImageXY(last) : pos, pos); return; }
  if (S.tool === 'heal') { paintHeal(last ? toImageXY(last) : pos, pos); return; }
  if (S.tool === 'liquify') {
    const p0 = S._liqLast || pos;
    const size = Engine.size();
    const r = S.liq.size / Math.min(size.w, size.h) * 1.6;
    Liquify.apply(S.liq.mode, pos.x, pos.y, pos.x - p0.x, pos.y - p0.y, r, S.liq.strength);
    S._liqLast = pos;
    requestRender();
  }
}
function handleToolUp() {
  if (S.tool === 'brush' || S.tool === 'liquify' || S.tool === 'heal') pushHistory();
  if (S.tool === 'crop') drawCropOverlay();
}

function paintMask(a, b) {
  const L = layer();
  if (!L.mask) return;
  const g = L.mask.getContext('2d');
  const W = L.mask.width, H = L.mask.height;
  const k = L.mask.width / Engine.size().w;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.lineWidth = S.brushSize * k * (W / 1000) * 2;
  g.globalCompositeOperation = S.brushMode === 'erase' ? 'destination-out' : 'source-over';
  g.strokeStyle = S.brushMode === 'sub' ? '#000' : '#fff';
  g.beginPath();
  g.moveTo(a.x * W, a.y * H); g.lineTo(b.x * W, b.y * H);
  g.stroke();
  g.globalCompositeOperation = 'source-over';
  Engine.dropMaskTexture(L.maskKey);
  requestRender();
}

function paintHeal(a, b) {
  if (!S.heal.mask) return;
  const g = S.heal.mask.getContext('2d');
  const W = S.heal.mask.width, H = S.heal.mask.height;
  const k = W / Engine.size().w;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.lineWidth = S.brushSize * k * (W / 1000) * 2;
  g.strokeStyle = '#fff';
  g.beginPath();
  g.moveTo(a.x * W, a.y * H); g.lineTo(b.x * W, b.y * H);
  g.stroke();
  requestRender();
}

/* 笔刷光标 */
function updateBrushCursor(e) {
  let c = $('#brush-cursor');
  const need = S.tool === 'brush' || S.tool === 'heal' || S.tool === 'liquify';
  if (!need) { if (c) c.style.display = 'none'; return; }
  if (!c) {
    c = el('div', 'brush-cursor'); c.id = 'brush-cursor';
    $('#preview').appendChild(c);
  }
  const cv = $('#glcanvas');
  const r = cv.getBoundingClientRect();
  const size = Engine.size();
  const base = S.tool === 'liquify' ? S.liq.size * 1.6 : S.brushSize * 2;
  const px = base / Math.min(size.w, size.h) * Math.min(r.width, r.height);
  c.style.display = 'block';
  c.style.width = c.style.height = px + 'px';
  if (e) {
    const pv = $('#preview').getBoundingClientRect();
    c.style.left = (e.clientX - pv.left - px / 2) + 'px';
    c.style.top = (e.clientY - pv.top - px / 2) + 'px';
  }
}

function drawCropOverlay() {
  let ov = $('#crop-ov');
  if (!ov) {
    ov = el('div'); ov.id = 'crop-ov';
    ov.style.cssText = 'position:absolute;border:2px solid #f7c948;box-shadow:0 0 0 9999px rgba(0,0,0,.5);pointer-events:none;border-radius:2px;z-index:5';
    $('#preview').appendChild(ov);
  }
  const c = S.crop;
  if (!c || c.x0 == null) { ov.style.display = 'none'; return; }
  const cv = $('#glcanvas').getBoundingClientRect();
  const pv = $('#preview').getBoundingClientRect();
  let x0 = Math.min(c.x0, c.x1), x1 = Math.max(c.x0, c.x1);
  let y0 = Math.min(c.y0, c.y1), y1 = Math.max(c.y0, c.y1);
  if (c.ratio && c.ratio !== 'free') {
    const [rw, rh] = c.ratio.split('/').map(Number);
    const want = rw / rh;
    let w = x1 - x0, h = y1 - y0;
    const cur = (w * cv.width) / (h * cv.height);
    if (cur > want) w = (h * cv.height * want) / cv.width; else h = (w * cv.width) / (want * cv.height);
    x1 = x0 + w; y1 = y0 + h;
  }
  ov.style.display = 'block';
  ov.style.left = (cv.left - pv.left + x0 * cv.width) + 'px';
  ov.style.top = (cv.top - pv.top + y0 * cv.height) + 'px';
  ov.style.width = ((x1 - x0) * cv.width) + 'px';
  ov.style.height = ((y1 - y0) * cv.height) + 'px';
}

function applyCrop() {
  const c = S.crop;
  if (!c || c.x0 == null) { toast('请先在照片上拖出裁剪区域'); return; }
  const src = $('#glcanvas');
  const { w, h } = Engine.size();
  let x0 = Math.min(c.x0, c.x1), x1 = Math.max(c.x0, c.x1);
  let y0 = Math.min(c.y0, c.y1), y1 = Math.max(c.y0, c.y1);
  if (x1 - x0 < 0.02 || y1 - y0 < 0.02) { toast('区域太小'); return; }
  const sx = Math.round(x0 * w), sy = Math.round(y0 * h);
  const sw = Math.max(1, Math.round((x1 - x0) * w)), sh = Math.max(1, Math.round((y1 - y0) * h));
  const off = document.createElement('canvas');
  off.width = sw; off.height = sh;
  off.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  Engine.setImage(off);
  S.img = { ...S.img, width: sw, height: sh };
  S.crop = null; setTool(null);
  const ov = $('#crop-ov'); if (ov) ov.style.display = 'none';
  S.layers.forEach(l => { l.mask = null; l.maskKey = null; });
  S.heal = { mask: null, key: null }; Engine.setHealMask(null);
  Liquify.reset();
  pushHistory(); renderPanel(); fitAndRender();
  toast('已裁剪');
}

/* 边框预览（CSS 叠加，导出时用 2D canvas 合成） */
function applyBorderPreview() {
  let b = $('#border-ov');
  if (!b) {
    b = el('div'); b.id = 'border-ov';
    $('#preview').appendChild(b);
  }
  const cv = $('#glcanvas');
  if (!S.border.enabled || !S.img) { b.style.display = 'none'; return; }
  const r = cv.getBoundingClientRect();
  const pv = $('#preview').getBoundingClientRect();
  const px = S.border.size / 100 * Math.min(r.width, r.height);
  b.style.display = 'block';
  b.style.left = (r.left - pv.left) + 'px';
  b.style.top = (r.top - pv.top) + 'px';
  b.style.width = r.width + 'px';
  b.style.height = r.height + 'px';
  b.style.transform = cv.style.transform;
  b.style.setProperty('--bw', px + 'px');
  b.style.setProperty('--bc', S.border.style === 'white' ? '#ffffff' : S.border.color);
  b.className = 'border-ov style-' + S.border.style;
}

/* ==========================================================================
   吸管 / 自动白平衡
   ========================================================================== */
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

function pickColor(pos) {
  const [r, g, b] = readPixel(pos);
  const a = adjust();
  if (S.dock === 'adjust' && S.tab === 'hsl') {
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
  pushHistory(); renderPanel(); requestRender();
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

/* ==========================================================================
   AI 智能选区
   ========================================================================== */
async function runAISelect(kind, toSkin) {
  if (!S.img) return;
  toast('识别中…', 8000);
  await new Promise(r => setTimeout(r, 30));
  try {
    const mask = selectByModel(kind);
    if (toSkin) {
      S.skin.mask = mask;
      S.skin.maskKey = 'skin_' + Date.now();
      Engine.dropMaskTexture(S.skin.maskKey);
      S.skin.enabled = true;
    } else {
      const L = layer();
      L.mask = mask;
      L.maskKey = 'ai_' + kind + '_' + Date.now();
      Engine.dropMaskTexture(L.maskKey);
      L.invert = false;
    }
    pushHistory(); renderPanel(); requestRender();
    toast(toSkin ? '已识别皮肤区域' : '已生成选区，可继续手动涂抹修整');
  } catch (e) {
    toast('识别失败: ' + e.message, 2600);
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
  if (kind === 'subject' || kind === 'pet') {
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
        m = Math.min(1, m * 1.2);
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

/* ==========================================================================
   联机
   ========================================================================== */
async function connectCamera() {
  const dl = await Bridge.call('listDevices');
  if (!dl || !dl.ok) { modal('无法枚举相机', (dl && dl.error) || '未知错误'); return; }
  const devs = dl.devices || [];
  if (!devs.length) {
    modal('未检测到尼康相机', '请确认：\n① 相机已开机\n② OTG 转接头 / 数据线已插好\n③ 相机 USB 模式设为 MTP/PTP\n④ 已授予 USB 访问权限');
    return;
  }
  toast('连接中…', 20000);
  const r = await Bridge.call('connect', { deviceId: devs[0].id });
  if (!r || !r.ok) { modal('连接失败', (r && r.error) || '未知错误'); return; }
  S.connected = true;
  S.deviceModel = r.model || devs[0].name || '相机';
  toast('已连接 ' + S.deviceModel);
  Bridge.startPoll(2000);
  await refreshObjects();
  renderPanel();
}

async function disconnectCamera() {
  await Bridge.call('disconnect');
  S.connected = false; S.deviceModel = '';
  Bridge.stopPoll();
  renderPanel();
  toast('已断开');
}

async function refreshObjects() {
  const r = await Bridge.call('objects');
  if (r && r.ok) S.objects = r.objects || [];
  return r;
}

async function loadObject(o) {
  await loadImageFromUrl(Bridge.objectUrl(o.handle), o.filename || ('DSC_' + o.handle));
}

async function shoot() {
  if (!S.connected) { await connectCamera(); if (!S.connected) return; }
  toast('拍摄中…', 15000);
  const r = await Bridge.call('capture');
  if (!r || !r.ok) { modal('快门失败', (r && r.error) || '未知错误'); return; }
  toast('已拍摄，等待相机写卡…', 2500);
  const before = S.objects.length;
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    await new Promise(res => setTimeout(res, 900));
    const rr = await refreshObjects();
    if (rr && rr.ok && S.objects.length > before) {
      await loadObject(S.objects[0]);
      renderPanel();
      return;
    }
  }
  toast('未检测到新照片，请检查相机是否写卡', 3000);
}

Bridge.on('objectsAdded', async ({ objects }) => {
  if (S.view === 'editor' && S.dock === 'more' && S.sub === 'shoot') renderPanel();
  if (objects && objects.length) toast('相机新增 ' + objects.length + ' 张照片');
});

/* ==========================================================================
   保存 / 导出
   ========================================================================== */
async function saveImage() {
  if (!S.img) { toast('没有可保存的照片'); return; }
  toast('导出中…', 60000);
  try {
    let blob = await Engine.exportBlob(S.layers.filter(l => l.visible), 'image/jpeg', 0.95, engineOpt());
    if (S.border.enabled) blob = await composeBorder(blob);
    const name = (S.img.name || 'photo').replace(/\.[^.]+$/, '') + '_edited.jpg';
    if (Bridge.env === 'android' && window.TetherNative) {
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      const r = JSON.parse(window.TetherNative.call('saveImage', JSON.stringify({ name, data: btoa(bin) })));
      if (r && r.ok) toast('已保存到相册 ' + (r.path || '')); else toast('保存失败: ' + ((r && r.error) || '未知'));
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('已导出 ' + name);
    }
  } catch (e) {
    toast('导出失败: ' + e.message, 3000);
  }
}

async function composeBorder(blob) {
  const url = URL.createObjectURL(blob);
  const bmp = await new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('边框合成失败'));
    im.src = url;
  });
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  const pad = Math.round(S.border.size / 100 * Math.min(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = bmp.width + pad * 2;
  c.height = bmp.height + pad * 2;
  const g = c.getContext('2d');
  g.fillStyle = S.border.style === 'white' ? '#ffffff' : S.border.color;
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, pad, pad);
  if (S.border.style === 'white') {
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = Math.max(1, pad / 24);
    g.strokeRect(pad, pad, bmp.width, bmp.height);
  } else if (S.border.style === 'vignette') {
    const gr = g.createRadialGradient(c.width / 2, c.height / 2, Math.min(c.width, c.height) * 0.35,
      c.width / 2, c.height / 2, Math.max(c.width, c.height) * 0.72);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(0,0,0,.62)');
    g.fillStyle = gr;
    g.fillRect(0, 0, c.width, c.height);
  }
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.95));
}

/* ==========================================================================
   顶栏动作
   ========================================================================== */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'close-home' || act === 'back-home') backHome();
  else if (act === 'undo') undo();
  else if (act === 'redo') redo();
  else if (act === 'compare') { S.compare = !S.compare; b.classList.toggle('is-on', S.compare); requestRender(); }
  else if (act === 'save') saveImage();
  else if (act === 'shoot') shoot();
  else if (act === 'more') { S.dock = 'more'; S.sub = null; renderDock(); renderTabs(); renderPanel(); }
});


/* ==========================================================================
   像素蛋糕式外围：左侧工具栏 / 右侧图标轨 / 直方图 / 胶片条 / 缩放与模式
   ========================================================================== */
const RIBBON = [
  { id: 'fit',     label: '缩放', icon: 'select' },
  { id: 'compare', label: '对比', icon: 'half'   },
  { id: 'full',    label: '全屏', icon: 'more'   },
  { id: 'pan',     label: '抓手', icon: 'brush'  },
  { id: 'zoomIn',  label: '放大', icon: 'plus'   },
  { id: 'liquify', label: '液化', icon: 'liquify'},
  { id: 'more',    label: '更多', icon: 'layers' }
];

function renderRibbon() {
  const box = $('#ribbon');
  if (!box) return;
  box.innerHTML = '';
  RIBBON.forEach(r => {
    const on = (r.id === 'compare' && S.compare) || (r.id === 'liquify' && S.dock === 'more' && S.sub === 'liquify');
    const b = el('button', 'rb-item' + (on ? ' is-on' : ''), `${ICON[r.icon]}<span>${r.label}</span>`);
    b.onclick = () => ribbonAct(r.id);
    box.appendChild(b);
  });
}

function ribbonAct(id) {
  if (id === 'fit') { S.zoom = 1; S.panX = 0; S.panY = 0; S.applyTransform && S.applyTransform(); syncZoomUI(); }
  else if (id === 'compare') { S.compare = !S.compare; requestRender(); }
  else if (id === 'full') {
    const el2 = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el2.requestFullscreen) el2.requestFullscreen().catch(() => {});
  }
  else if (id === 'pan') { setTool(null); toast('放大后单指拖动可平移画面'); }
  else if (id === 'zoomIn') { S.zoom = clamp(S.zoom * 1.25, 1, 8); S.applyTransform && S.applyTransform(); syncZoomUI(); }
  else if (id === 'liquify') { S.dock = 'more'; S.sub = 'liquify'; setTool('liquify'); renderDock(); renderTabs(); renderPanel(); }
  else if (id === 'more') { S.dock = 'more'; S.sub = null; renderDock(); renderTabs(); renderPanel(); }
  renderRibbon();
}

function renderRail() {
  const box = $('#rail');
  if (!box) return;
  const items = [
    { id: 'tool',  label: '工具', icon: 'more'   },
    { id: 'hist',  label: '历史', icon: 'reset'  },
    { id: 'batch', label: '批量', icon: 'layers' },
    { id: 'help',  label: '帮助', icon: 'star'   }
  ];
  box.innerHTML = '';
  items.forEach(it => {
    const b = el('button', 'rail-item' + (S.rail === it.id ? ' is-on' : ''), `${ICON[it.icon]}<span>${it.label}</span>`);
    b.onclick = () => {
      S.rail = it.id;
      if (it.id === 'hist') toast(`可撤销 ${S.history.length} 步 / 可重做 ${S.future.length} 步`);
      else if (it.id === 'batch') toast('批量处理将在下一版开放');
      else if (it.id === 'help') modal('操作提示',
        '· 双指/滚轮缩放，双击复位，长按对比原图\n· 顶部「图像 / 精修」快速切换调色与精修模块\n· 左侧工具栏：缩放 / 对比 / 全屏 / 抓手 / 放大 / 液化\n· 右侧面板：可折叠分区，滑杆右侧可直接输入数值');
      renderRail();
    };
    box.appendChild(b);
  });
}

/* ---------- 直方图 ---------- */
const HIST_TABS = [['rgb', 'RGB'], ['lum', '亮度'], ['r', '红'], ['g', '绿'], ['b', '蓝']];

function renderHistTabs() {
  const box = $('#hist-tabs');
  if (!box) return;
  box.innerHTML = '';
  HIST_TABS.forEach(([id, label]) => {
    const b = el('button', 'hist-tab' + (S.histCh === id ? ' is-on' : ''), label);
    b.onclick = () => { S.histCh = id; renderHistTabs(); drawHistogram(); };
    box.appendChild(b);
  });
}

let histTimer = null;
function scheduleHistogram() {
  if (histTimer) return;
  histTimer = setTimeout(() => { histTimer = null; drawHistogram(); }, 120);
}

function drawHistogram() {
  const cv = $('#hist-canvas');
  if (!cv || !S.img || isPortraitPhone()) return;
  const src = $('#glcanvas');
  const W = 128, H = 64;
  const tmp = document.createElement('canvas');
  tmp.width = W; tmp.height = H;
  const g = tmp.getContext('2d');
  g.drawImage(src, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;

  const hr = new Float32Array(256), hg = new Float32Array(256), hb = new Float32Array(256), hl = new Float32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    hr[r]++; hg[gg]++; hb[b]++;
    hl[Math.round(0.2126 * r + 0.7152 * gg + 0.0722 * b)]++;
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
    c.beginPath();
    c.moveTo(0, h);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * w;
      const y = h - Math.min(1, arr[i] / max) * (h - 4);
      c.lineTo(x, y);
    }
    c.lineTo(w, h); c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    c.strokeStyle = color; c.lineWidth = 1; c.stroke();
  };

  if (S.histCh === 'rgb') {
    c.globalCompositeOperation = 'lighter';
    draw(hr, '#ff5a5a', 'rgba(255,90,90,.35)');
    draw(hg, '#4ade80', 'rgba(74,222,128,.35)');
    draw(hb, '#5b8cff', 'rgba(91,140,255,.35)');
    c.globalCompositeOperation = 'source-over';
  } else if (S.histCh === 'lum') draw(hl, '#e9e9ec', 'rgba(233,233,236,.4)');
  else if (S.histCh === 'r') draw(hr, '#ff5a5a', 'rgba(255,90,90,.4)');
  else if (S.histCh === 'g') draw(hg, '#4ade80', 'rgba(74,222,128,.4)');
  else draw(hb, '#5b8cff', 'rgba(91,140,255,.4)');
  c.restore();
}

/* ---------- 胶片条 ---------- */
function renderFilm() {
  const box = $('#film');
  if (!box) return;
  const cnt = $('#film-count'), nm = $('#film-name');
  box.innerHTML = '';
  const objs = S.objects || [];
  if (cnt) cnt.textContent = objs.length ? `1/${objs.length}` : '0/0';
  if (nm) nm.textContent = S.img ? (S.img.name || '—') : '—';

  if (!objs.length) {
    const hint = el('div', 'film-item is-empty', S.connected ? '相机内无照片' : '未连接');
    box.appendChild(hint);
    return;
  }
  objs.slice(0, 60).forEach((o, i) => {
    const it = el('div', 'film-item' + (i === 0 && S.img && S.img.name === o.filename ? ' is-on' : ''),
      `<img loading="lazy" src="${Bridge.thumbUrl(o.handle)}"><span class="film-badge">${((o.size || 0) / 1048576).toFixed(1)}M</span>`);
    it.onclick = () => loadObject(o);
    box.appendChild(it);
  });
}

/* ---------- 缩放 / 模式 ---------- */
function syncZoomUI() {
  const v = $('#zoom-val'), r = $('#zoom-range');
  if (v) v.textContent = Math.round(S.zoom * 100) + '%';
  if (r && document.activeElement !== r) r.value = Math.round(S.zoom * 100);
}

function initTopbarExtras() {
  const r = $('#zoom-range');
  if (r) {
    r.addEventListener('input', () => {
      S.zoom = clamp(parseInt(r.value, 10) / 100, 1, 8);
      if (S.zoom <= 1) { S.panX = 0; S.panY = 0; }
      S.applyTransform && S.applyTransform();
      syncZoomUI();
    });
  }
  $$('.mt').forEach(b => {
    b.onclick = () => {
      S.mode = b.dataset.mode;
      $$('.mt').forEach(x => x.classList.toggle('is-on', x === b));
      if (S.mode === 'retouch') { S.dock = 'more'; S.sub = S.sub || 'skin'; }
      else { S.dock = 'adjust'; S.sub = null; }
      setTool(null);
      renderDock(); renderTabs(); renderPanel(); renderRibbon();
    };
  });
}

/* ==========================================================================
   演示模式
   ========================================================================== */
function makeDemoImage() {
  const W = 1600, H = 1067;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, H * 0.62);
  sky.addColorStop(0, '#1e3a6e'); sky.addColorStop(0.6, '#5b86c4'); sky.addColorStop(1, '#c9d8ea');
  g.fillStyle = sky; g.fillRect(0, 0, W, H * 0.62);
  g.fillStyle = '#33485e';
  g.beginPath(); g.moveTo(0, H * 0.62);
  for (let x = 0; x <= W; x += 40) g.lineTo(x, H * 0.62 - 90 * Math.abs(Math.sin(x / 210)) - 30 * Math.sin(x / 67));
  g.lineTo(W, H * 0.62); g.closePath(); g.fill();
  const gr = g.createLinearGradient(0, H * 0.62, 0, H);
  gr.addColorStop(0, '#6d8a4a'); gr.addColorStop(1, '#2f4426');
  g.fillStyle = gr; g.fillRect(0, H * 0.62, W, H * 0.38);
  g.fillStyle = '#c9793f';
  g.beginPath(); g.ellipse(W * 0.52, H * 0.66, 120, 150, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#e8b48a';
  g.beginPath(); g.arc(W * 0.52, H * 0.47, 78, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#3f7d3c';
  for (let i = 0; i < 26; i++) {
    const x = W * 0.08 + Math.random() * W * 0.26, y = H * 0.72 + Math.random() * H * 0.2;
    g.beginPath(); g.ellipse(x, y, 26 + Math.random() * 30, 60 + Math.random() * 50, Math.random(), 0, Math.PI * 2); g.fill();
  }
  return c;
}

/* ==========================================================================
   启动
   ========================================================================== */
function boot() {
  try {
    Engine.init($('#glcanvas'));
  } catch (e) {
    modal('无法初始化图形引擎', e.message + '\n\n请确认设备支持 WebGL。');
    return;
  }
  renderHome();
  renderTabs(); renderDock();
  renderRibbon(); renderRail(); renderHistTabs(); renderFilm();
  initTopbarExtras();
  syncHistoryButtons();
  initPreviewGestures();

  const q = new URLSearchParams(location.search);
  if (q.get('demo')) {
    Engine.setImage(makeDemoImage());
    S.img = { name: 'demo.jpg', width: 1600, height: 1067 };
    addLayer('基础调整', false);
    if (q.get('demo') === 'editor') {
      S.dock = q.get('dock') || 'adjust';
      S.tab = q.get('tab') || 'hsl';
      S.sub = q.get('sub') || null;
      openEditor();
    }
  }

  if (Bridge.env === 'desktop' && !q.get('demo')) {
    Bridge.call('objects').then(r => {
      if (r && r.ok && (r.objects || []).length) { S.objects = r.objects; S.connected = true; }
      if (S.view === 'editor') renderPanel();
    }).catch(() => {});
  }
  window.addEventListener('tether:ready', () => { renderPanel(); });
}

boot();
