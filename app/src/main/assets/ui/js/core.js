/* ==========================================================================
   core.js —— 状态、项目/照片模型、渲染、历史、导出
   像素蛋糕式操作逻辑：项目 → 图库（标记/筛选/排序）→ 精修（模块化）→ 同步 → 导出
   每张照片独立保存修图状态，可随时切换、撤销、同步到其它照片。
   ========================================================================== */

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = p => (p || 'k') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const isNarrow = () => window.matchMedia('(max-width: 899px)').matches;

/* ---------- 全局状态 ---------- */
const S = {
  page: 'edit',
  module: 'color',
  photos: [],
  cur: -1,
  connected: false,
  deviceModel: '',
  objects: [],
  zoom: 1, panX: 0, panY: 0,
  compare: false,
  guides: false,
  showHist: false,
  histCh: 'rgb',
  hslAxis: 'hue',
  tool: null,               // heal | patch | clone | cloth | liquify | crop | eyedropper | hand | brush | null
  brushSize: 40,
  brushMode: 'add',         // 蒙版画笔：add | sub | erase
  showMask: false,
  liqMode: 'push', liqSize: 60, liqStrength: 0.6,
  blemishK: 22,
  edgeBand: 0.06,
  cloneSrc: null,           // 仿制图章取样点（归一化）
  cropDraft: null,
  lib: { sort: 'time-desc', filter: { rating: 0, flag: 'all', color: 'all', state: 'all' }, fx: true, raw: false, sel: new Set(), batch: false },
  myPresets: [],
  lv: { on: false, grid: false, fps: 0 },
  device: 'desktop',         // 当前端：desktop | tablet | phone
  deviceMode: 'auto'         // auto | desktop | tablet | phone（手动指定后不再自动判断）
};

/* ---------- 提示 / 弹窗 / 菜单 ---------- */
let toastTimer = null;
function toast(msg, ms = 1900) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-on'), ms);
}

function modal(title, body, actions) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = body;
  const box = $('#modal-actions');
  box.innerHTML = '';
  (actions || [{ label: '知道了', primary: true }]).forEach(a => {
    const b = el('button', 'btn' + (a.primary ? ' is-primary' : ''), a.label);
    b.onclick = () => { closeModal(); a.onClick && a.onClick(); };
    box.appendChild(b);
  });
  $('#modal').classList.add('is-on');
  $('#mask').classList.add('is-on');
}
function closeModal() { $('#modal').classList.remove('is-on'); $('#mask').classList.remove('is-on'); closeMenu(); }

function closeMenu() { const m = $('#menu'); if (m) m.classList.remove('is-on'); }

/** items: [{label, icon, sub, on, sep, onClick}] */
function openMenu(anchor, items) {
  const m = $('#menu');
  m.innerHTML = '';
  items.forEach(it => {
    if (it.sep) { m.appendChild(el('div', 'mi-sep')); return; }
    const b = el('button', 'mi' + (it.on ? ' is-on' : ''),
      (it.icon ? ICON[it.icon] : '') + `<span>${it.label}</span>` + (it.sub ? `<span class="mi-sub">${it.sub}</span>` : ''));
    b.onclick = () => { closeMenu(); it.onClick && it.onClick(); };
    m.appendChild(b);
  });
  m.classList.add('is-on');
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  let left = Math.min(r.left, window.innerWidth - mw - 8);
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  m.style.left = Math.max(8, left) + 'px';
  m.style.top = top + 'px';
}

/* ==========================================================================
   照片模型
   ========================================================================== */
function newEdit() {
  return {
    layers: [{ name: '基础调整', adjust: defaultAdjust(), mask: null, maskKey: null, strength: 1, invert: false, visible: true }],
    activeLayer: 0,
    skin: defaultSkin(),
    preset: { id: null, k: 1, theme: '全部' },
    filter: { id: 'none', k: 1, base: null },
    border: { enabled: false, size: 6, color: '#ffffff', style: 'solid' },
    liq: null,                       // Float32Array，液化位移场
    heal: null,                      // { mask, key }
    clones: [],                      // [{ mask, key, dx, dy }]
    crop: null,
    maskStore: {},                   // key → canvas，历史记录靠它复原蒙版
    history: [],
    future: []
  };
}

function addPhoto(name, url, meta) {
  const p = Object.assign({
    id: uid('ph'),
    name: name || 'photo.jpg',
    url,
    imgEl: null,
    w: 0, h: 0,
    rating: 0, flag: 'none', color: 'none',
    edited: false, exported: false,
    time: Date.now(),
    edit: newEdit()
  }, meta || {});
  S.photos.push(p);
  return S.photos.length - 1;
}

function curPhoto() { return S.cur >= 0 ? S.photos[S.cur] : null; }
function E() { const p = curPhoto(); return p ? p.edit : null; }
function curLayer() { const e = E(); return e ? e.layers[e.activeLayer] : null; }
function adjust() { const l = curLayer(); return l ? l.adjust : null; }

/* 蒙版登记：所有蒙版画布都存进 maskStore，历史记录只记 key */
function regMask(edit, key, canvas) { edit.maskStore[key] = canvas; return key; }
function getMask(edit, key) { return key ? edit.maskStore[key] || null : null; }

function newMaskCanvas(scale) {
  const { w, h } = Engine.size();
  const k = Math.min(1, (scale || 1024) / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w * k));
  c.height = Math.max(2, Math.round(h * k));
  return c;
}

/* ---------- 载入 / 切换照片 ---------- */
function loadImageEl(url) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('图片载入失败'));
    img.src = url;
  });
}

async function selectPhoto(i, opts) {
  const p = S.photos[i];
  if (!p) return;
  S.cur = i;
  setTool(null);
  S.cropDraft = null;
  if (!p.imgEl) {
    toast('载入中…', 60000);
    try { p.imgEl = await loadImageEl(p.url); }
    catch (e) { toast('载入失败：' + e.message, 2600); return; }
  }
  p.w = p.imgEl.naturalWidth; p.h = p.imgEl.naturalHeight;
  Engine.clearCaches();
  Engine.setImage(p.imgEl);
  applyEditToEngine();
  S.zoom = 1; S.panX = 0; S.panY = 0;
  const ec = $('#empty-canvas'); if (ec) ec.style.display = 'none';
  $('#preview').classList.remove('is-empty');
  if (S.page !== 'edit' && !(opts && opts.stay)) setPage('edit');
  renderAll();
  fitAndRender();
  toast('已打开 ' + p.name, 1200);
}

/** 把当前照片的编辑状态装回引擎（切换照片 / 撤销后调用） */
function applyEditToEngine() {
  const e = E();
  if (!e) return;
  if (e.liq && e.liq.length) Liquify.restore(e.liq); else Liquify.reset();
  Engine.setHealMask(e.heal ? getMask(e, e.heal.key) : null);
  e.layers.forEach(l => { l.mask = getMask(e, l.maskKey); });
  e.clones.forEach(c => { c.mask = getMask(e, c.key); });
  if (e.skin.maskKey) e.skin.mask = getMask(e, e.skin.maskKey);
  else e.skin.mask = null;
  syncHistoryButtons();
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
  const e = E();
  const opt = { bypass: S.compare, liquify: !Liquify.isEmpty() };
  if (e) {
    const skin = { ...e.skin };
    if (e.skin.mask) skin.maskTex = Engine.maskTexture(e.skin.mask, e.skin.maskKey);
    opt.skin = skin;
    opt.clones = e.clones.filter(c => c.mask);
  }
  return Object.assign(opt, extra || {});
}

function doRender() {
  const e = E();
  if (!e || !curPhoto() || !curPhoto().imgEl) return;
  Liquify.sync();
  const healMask = e.heal ? getMask(e, e.heal.key) : null;
  Engine.setHealMask(healMask);
  const visible = e.layers.filter(l => l.visible);
  Engine.render(visible.length ? visible : e.layers, engineOpt());
  applyBorderPreview();
  scheduleHistogram();
}

function fitAndRender() {
  if (!curPhoto() || !curPhoto().imgEl) return;
  const box = $('#preview').getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  Engine.fitCanvas(Math.max(40, box.width - 8), Math.max(40, box.height - 8), dpr);
  requestRender();
}

window.addEventListener('resize', () => {
  if (S.page === 'edit') fitAndRender();
  const cv = $('.curve canvas'); if (cv && adjust()) drawCurve(cv, adjust());
});

/* ==========================================================================
   历史记录（每张照片独立）
   ========================================================================== */
function snapshot() {
  const e = E();
  const liq = Liquify.isEmpty() ? null : new Float32Array(Liquify.field);
  let sum = 0;
  if (liq) for (let i = 0; i < liq.length; i += 97) sum += liq[i];
  return {
    json: JSON.stringify({
      layers: e.layers.map(l => ({ name: l.name, adjust: l.adjust, strength: l.strength, invert: l.invert, visible: l.visible, maskKey: l.maskKey })),
      activeLayer: e.activeLayer,
      skin: { ...e.skin, mask: null },
      preset: e.preset, filter: e.filter, border: e.border,
      healKey: e.heal ? e.heal.key : null,
      clones: e.clones.map(c => ({ key: c.key, dx: c.dx, dy: c.dy })),
      crop: e.crop
    }),
    liq, sum
  };
}

function pushHistory(label) {
  const e = E();
  if (!e) return;
  const h = snapshot();
  const last = e.history[e.history.length - 1];
  if (last && last.json === h.json && last.sum === h.sum) return;
  h.label = label || '调整';
  h.t = Date.now();
  e.history.push(h);
  if (e.history.length > 40) e.history.shift();
  e.future.length = 0;
  const p = curPhoto(); if (p) p.edited = true;
  syncHistoryButtons();
}

function restore(h) {
  const e = E();
  const d = JSON.parse(h.json);
  e.layers = d.layers.map(x => ({ name: x.name, adjust: x.adjust, strength: x.strength, invert: x.invert, visible: x.visible, maskKey: x.maskKey, mask: null }));
  e.activeLayer = Math.min(d.activeLayer, e.layers.length - 1);
  e.skin = d.skin;
  e.preset = d.preset; e.filter = d.filter; e.border = d.border;
  e.heal = d.healKey ? { key: d.healKey, mask: null } : null;
  e.clones = d.clones.map(c => ({ key: c.key, dx: c.dx, dy: c.dy, mask: null }));
  e.crop = d.crop;
  if (h.liq) Liquify.restore(h.liq); else Liquify.reset();
  applyEditToEngine();
  renderPanel();
  requestRender();
}

function undo() {
  const e = E(); if (!e || !e.history.length) return;
  e.future.push(snapshot());
  restore(e.history.pop());
}
function redo() {
  const e = E(); if (!e || !e.future.length) return;
  e.history.push(snapshot());
  restore(e.future.pop());
}
function syncHistoryButtons() {
  const e = E();
  const u = $('#btn-undo'), r = $('#btn-redo');
  if (u) u.disabled = !e || !e.history.length;
  if (r) r.disabled = !e || !e.future.length;
}

/** 历史记录面板：跳到任意一步 */
function jumpHistory(idx) {
  const e = E(); if (!e) return;
  while (e.history.length - 1 > idx) { e.future.push(snapshot()); restore(e.history.pop()); }
  while (e.history.length - 1 < idx && e.future.length) { e.history.push(snapshot()); restore(e.future.pop()); }
}

/* ==========================================================================
   重置效果（像素蛋糕：全部 / 人像 / 色彩）
   ========================================================================== */
function resetEffects(kind) {
  const e = E(); if (!e) return;
  if (kind === 'all' || kind === 'color') {
    e.layers = [{ name: '基础调整', adjust: defaultAdjust(), mask: null, maskKey: null, strength: 1, invert: false, visible: true }];
    e.activeLayer = 0;
    e.preset = { id: null, k: 1, theme: '全部' };
    e.filter = { id: 'none', k: 1, base: null };
    e.border = { enabled: false, size: 6, color: '#ffffff', style: 'solid' };
  }
  if (kind === 'all' || kind === 'portrait') {
    e.skin = defaultSkin();
    e.heal = null;
    e.clones = [];
    Liquify.reset();
  }
  applyEditToEngine();
  pushHistory(kind === 'all' ? '重置所有效果' : kind === 'portrait' ? '重置人像效果' : '重置色彩效果');
  renderPanel(); requestRender();
  toast('已' + (kind === 'all' ? '重置所有效果' : kind === 'portrait' ? '重置人像效果' : '重置色彩效果'));
}

/* ==========================================================================
   同步到其它照片（像素蛋糕「同步」）
   ========================================================================== */
function syncToPhotos(indices, scope) {
  const src = E();
  if (!src) { toast('当前没有可同步的效果'); return; }
  const n = indices.length;
  if (!n) { toast('没有选中照片'); return; }
  indices.forEach(i => {
    const p = S.photos[i];
    if (!p || p === curPhoto()) return;
    const t = p.edit;
    if (scope === 'color' || scope === 'all') {
      t.layers = src.layers.map(l => ({ name: l.name, adjust: cloneAdjust(l.adjust), mask: null, maskKey: null, strength: l.strength, invert: l.invert, visible: l.visible }));
      t.activeLayer = 0;
      t.preset = { ...src.preset };
      t.filter = { ...src.filter };
      t.border = { ...src.border };
    }
    if (scope === 'portrait' || scope === 'all') {
      t.skin = { ...src.skin, mask: null, maskKey: null };
    }
    p.edited = true;
  });
  toast(`已同步到 ${n} 张照片`);
  if (S.page === 'lib') renderLib();
}

/* ==========================================================================
   标记（星标 / 旗标 / 色标）
   ========================================================================== */
function setRating(i, n) {
  const p = S.photos[i]; if (!p) return;
  p.rating = (p.rating === n) ? 0 : n;
  renderFilm(); if (S.page === 'lib') renderLib();
}
function cycleFlag(i) {
  const p = S.photos[i]; if (!p) return;
  const order = ['none', 'pick', 'reject'];
  p.flag = order[(order.indexOf(p.flag) + 1) % order.length];
  renderFilm(); if (S.page === 'lib') renderLib();
}
function cycleColor(i) {
  const p = S.photos[i]; if (!p) return;
  const order = COLOR_MARKS.map(c => c.id);
  p.color = order[(order.indexOf(p.color) + 1) % order.length];
  renderFilm(); if (S.page === 'lib') renderLib();
}

/* ---------- 筛选 / 排序 ---------- */
function photoPass(p, f) {
  if (!f) return true;
  if (f.rating && p.rating < f.rating) return false;
  if (f.flag !== 'all' && p.flag !== f.flag) return false;
  if (f.color !== 'all' && p.color !== f.color) return false;
  if (f.state === 'edited' && !p.edited) return false;
  if (f.state === 'exported' && !p.exported) return false;
  if (f.state === 'raw' && !/\.(nef|raw|arw|cr2|cr3|raf|dng)$/i.test(p.name)) return false;
  return true;
}
function sortedPhotos() {
  const f = S.lib.filter;
  const list = S.photos.filter(p => photoPass(p, f));
  const dir = S.lib.sort === 'time-asc' ? 1 : -1;
  if (S.lib.sort === 'rating') list.sort((a, b) => (b.rating - a.rating) || ((a.time - b.time) * dir));
  else if (S.lib.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
  else list.sort((a, b) => (a.time - b.time) * dir);
  return list;
}

/* ==========================================================================
   导出
   ========================================================================== */
async function exportBlobOf(photo) {
  const e = photo.edit;
  const visible = e.layers.filter(l => l.visible);
  const opt = { bypass: false, liquify: false };
  const skin = { ...e.skin };
  if (e.skin.mask) skin.maskTex = Engine.maskTexture(e.skin.mask, e.skin.maskKey);
  opt.skin = skin;
  opt.clones = e.clones.filter(c => getMask(e, c.key));
  let blob = await Engine.exportBlob(visible.length ? visible : e.layers, 'image/jpeg', 0.95, opt);
  if (e.border.enabled) blob = await composeBorder(blob, e.border);
  return blob;
}

async function saveImage(photo) {
  const p = photo || curPhoto();
  if (!p || !p.imgEl) { toast('没有可导出的照片'); return; }
  toast('导出中…', 60000);
  try {
    if (p !== curPhoto()) await selectPhoto(S.photos.indexOf(p), { stay: true });
    const blob = await exportBlobOf(p);
    const name = p.name.replace(/\.[^.]+$/, '') + '_edited.jpg';
    if (Bridge.env === 'android' && window.TetherNative) {
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      const r = JSON.parse(window.TetherNative.call('saveImage', JSON.stringify({ name, data: btoa(bin) })));
      if (r && r.ok) toast('已保存到相册 ' + (r.path || '')); else toast('保存失败：' + ((r && r.error) || '未知'));
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('已导出 ' + name);
    }
    p.exported = true;
    renderFilm();
  } catch (e) {
    toast('导出失败：' + e.message, 3000);
  }
}

async function composeBorder(blob, border) {
  const url = URL.createObjectURL(blob);
  const bmp = await new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('边框合成失败'));
    im.src = url;
  });
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  const pad = Math.round(border.size / 100 * Math.min(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = bmp.width + pad * 2; c.height = bmp.height + pad * 2;
  const g = c.getContext('2d');
  g.fillStyle = border.style === 'white' ? '#ffffff' : border.color;
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, pad, pad);
  if (border.style === 'white') {
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = Math.max(1, pad / 24);
    g.strokeRect(pad, pad, bmp.width, bmp.height);
  }
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.95));
}

/* ---------- 导入本地照片 ---------- */
function pickLocalImages() {
  const inp = el('input');
  inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
  inp.onchange = async () => {
    const files = Array.from(inp.files || []);
    if (!files.length) return;
    let first = -1;
    for (const f of files) {
      const i = addPhoto(f.name, URL.createObjectURL(f));
      if (first < 0) first = i;
    }
    renderFilm(); renderLib();
    toast(`已导入 ${files.length} 张`);
    if (first >= 0) selectPhoto(first);
  };
  inp.click();
}
