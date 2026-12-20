/* ==========================================================================
   panels.js —— 右侧功能区（像素蛋糕七大模块）
   预设 / 构图 / 色彩 / 人像 / 衣物 / 液化 / 修复
   所有面板由 schema 驱动，折叠分区 + 滑杆 + 数值框。
   ========================================================================== */

/* ---------- 通用构件 ---------- */
function fmtVal(p, v) {
  if (p.unit === 'EV') return v === 0 ? '0' : (v > 0 ? '+' : '') + v.toFixed(2);
  return (v > 0 ? '+' : '') + Math.round(v);
}

/** 可折叠分区，返回 body 容器 */
function section(p, title, opt = {}) {
  const sec = el('div', 'sec' + (opt.collapsed ? ' is-collapsed' : ''));
  const head = el('button', 'sec-head',
    `<svg class="sec-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
     <span class="sec-title">${title}</span>`);
  if (opt.reset) {
    const r = el('span', 'sec-reset', `${ICON.reset}重置`);
    r.onclick = e => { e.stopPropagation(); opt.reset(); pushHistory(title + '重置'); requestRender(); renderPanel(); };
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

/** 通用滑杆：get/set 抽象，可绑任意数值 */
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
    onDone ? onDone() : pushHistory(def.label);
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
    if (moved) { onDone ? onDone() : pushHistory(def.label); }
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
  if (!a) return;
  return addSlider(p, d, () => a[key], v => { a[key] = v; });
}

function chipRow(p, items) {
  const row = el('div', 'chips');
  items.forEach(it => row.appendChild(it));
  p.appendChild(row);
  return row;
}
function chip(label, on, onClick, icon) {
  const b = el('button', 'chip' + (on ? ' is-on' : ''), (icon ? ICON[icon] : '') + `<span>${label}</span>`);
  b.onclick = onClick;
  return b;
}
function switchEl(label, on, onClick) {
  const b = el('button', 'switch' + (on ? ' is-on' : ''),
    `<span class="switch-knob"></span><span>${label}</span>`);
  b.onclick = onClick;
  return b;
}
function note(p, text, kind) { p.appendChild(el('div', 'notice' + (kind ? ' is-' + kind : ''), text)); }

/* ---------- 模块 Tab ---------- */
function renderModTabs() {
  const box = $('#modtabs');
  if (!box) return;
  box.innerHTML = '';
  MODULES.forEach(m => {
    const b = el('button', 'mt' + (S.module === m.id ? ' is-on' : ''), `${ICON[m.icon] || ''}<span>${m.label}</span>`);
    b.onclick = () => { S.module = m.id; setTool(null); renderModTabs(); renderPanel(); };
    box.appendChild(b);
  });
}

function renderPanel() {
  const p = $('#panel');
  if (!p) return;
  p.innerHTML = '';
  if (!curPhoto() || !curPhoto().imgEl) {
    p.appendChild(el('div', 'empty', '<div class="empty-s">打开一张照片后，这里会出现对应的精修功能</div>'));
    return;
  }
  switch (S.module) {
    case 'preset':   panelPreset(p); break;
    case 'compose':  panelCompose(p); break;
    case 'color':    panelColor(p); break;
    case 'portrait': panelPortrait(p); break;
    case 'cloth':    panelCloth(p); break;
    case 'liquify':  panelLiquify(p); break;
    case 'repair':   panelRepair(p); break;
    default:         panelColor(p);
  }
  renderTools();
}

/* ==========================================================================
   预设
   ========================================================================== */
function loadMyPresets() {
  try { S.myPresets = JSON.parse(localStorage.getItem('mabyss.presets') || '[]'); }
  catch (e) { S.myPresets = []; }
}
function saveMyPresets() {
  try { localStorage.setItem('mabyss.presets', JSON.stringify(S.myPresets)); } catch (e) {}
}

function panelPreset(p) {
  const e = E();
  const s = section(p, '我的预设', { sub: '把当前照片的全部效果存成预设（不含手动修复与液化）' });
  chipRow(s, [
    chip('保存为新预设', false, () => {
      const name = '我的预设 ' + (S.myPresets.length + 1);
      S.myPresets.unshift({
        id: uid('my'), name,
        color: cloneAdjust(e.layers[0].adjust),
        skinLayer: e.skin.enabled ? { smooth: e.skin.smooth, unify: e.skin.unify, brighten: e.skin.brighten, detailKeep: e.skin.detailKeep, targetHue: e.skin.targetHue, targetSat: e.skin.targetSat, radius: e.skin.radius } : null
      });
      saveMyPresets(); renderPanel(); toast('已保存「' + name + '」');
    }, 'plus')
  ]);
  if (S.myPresets.length) {
    const grid = el('div', 'preset-grid');
    S.myPresets.forEach(pr => {
      const c = el('button', 'pcard', `<span class="pcard-swatch" style="background:${swatchOf(pr.color)}"></span><span class="pcard-name">${pr.name}</span><span class="pcard-tags">我的预设</span>`);
      c.onclick = () => applyPresetObj(pr);
      c.oncontextmenu = ev => {
        ev.preventDefault();
        S.myPresets = S.myPresets.filter(x => x !== pr);
        saveMyPresets(); renderPanel(); toast('已删除预设');
      };
      grid.appendChild(c);
    });
    s.appendChild(grid);
    s.appendChild(el('div', 'sec-note', '长按 / 右键卡片可删除'));
  } else {
    s.appendChild(el('div', 'sec-note', '还没有自定义预设'));
  }

  const o = section(p, '官方预设 · ' + PRESETS.length + ' 套', { sub: '调色层 + 皮肤层，可分别调强度' });
  const themes = ['全部', ...PRESET_TAGS.theme];
  chipRow(o, themes.map(t => chip(t, e.preset.theme === t, () => { e.preset.theme = t; renderPanel(); })));
  const list = PRESETS.filter(x => e.preset.theme === '全部' || x.theme === e.preset.theme);
  const cards = el('div', 'preset-grid');
  list.forEach(pr => {
    const c = el('button', 'pcard' + (e.preset.id === pr.id ? ' is-on' : ''),
      `<span class="pcard-swatch" style="background:${swatchOf(pr.color)}"></span>
       <span class="pcard-name">${pr.name}</span>
       <span class="pcard-tags">${pr.strength} · ${pr.skin}${pr.skinLayer ? ' · 含皮肤' : ''}</span>`);
    c.onclick = () => applyPresetObj(pr);
    cards.appendChild(c);
  });
  o.appendChild(cards);

  addSlider(o, { label: '预设强度', min: 0, max: 150, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => Math.round(e.preset.k * 100),
    v => {
      const pr = presetById(e.preset.id) || S.myPresets.find(x => x.id === e.preset.id);
      if (!pr) return;
      e.preset.k = v / 100;
      applyColorLayer(pr.color, e.preset.k);
      applySkinLayer(pr.skinLayer, e.preset.k);
    },
    () => pushHistory('预设强度'));

  const y = section(p, '同步');
  chipRow(y, [
    chip('同步到全部照片', false, () => syncToPhotos(S.photos.map((_, i) => i).filter(i => i !== S.cur), 'all'), 'sync'),
    chip('仅同步色彩', false, () => syncToPhotos(S.photos.map((_, i) => i).filter(i => i !== S.cur), 'color')),
    chip('仅同步人像', false, () => syncToPhotos(S.photos.map((_, i) => i).filter(i => i !== S.cur), 'portrait'))
  ]);
  y.appendChild(el('div', 'sec-note', '在「图库」页批量选中后，也可以用底部批量栏同步。'));
}

/* ---------- 预设套用 ---------- */
function swatchOf(color) {
  const t = clamp((color.temp || 0) / 60, -1, 1);
  const s = clamp((color.saturation == null ? 0 : color.saturation) / 60, -1, 1);
  const c = clamp((color.contrast || 0) / 60, -1, 1);
  const ex = clamp((color.exposure || 0) / 1.2, -1, 1);
  const base = [128 + t * 60 + c * 20, 128 + s * 22 - t * 10 + c * 20, 128 - t * 60 - s * 10 + c * 20];
  const k = 1 + ex * 0.35;
  const mono = (color.saturation || 0) <= -90;
  const v = base.map(x => Math.round(clamp(mono ? (x * 0.3 + 128 * 0.7) * k : x * k, 12, 245)));
  return `linear-gradient(135deg, rgb(${v[0]},${v[1]},${v[2]}), rgb(${Math.round(v[0] * .72)},${Math.round(v[1] * .72)},${Math.round(v[2] * .78)}))`;
}

function applyColorLayer(color, k) {
  const a = adjust();
  const keep = { hslChannel: a.hslChannel, curveChannel: a.curveChannel, skinProtect: a.skinProtect };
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
  const e = E();
  if (!sk) { Object.assign(e.skin, defaultSkin(), { enabled: false }); return; }
  const s = scaleSkinLayer(sk, k);
  Object.assign(e.skin, defaultSkin(), s, { enabled: k > 0 });
}

function applyPresetObj(pr) {
  const e = E();
  if (!pr) return;
  e.preset = { ...e.preset, id: pr.id, k: 1 };
  e.filter = { id: 'none', k: 1, base: null };
  applyColorLayer(pr.color, 1);
  applySkinLayer(pr.skinLayer, 1);
  pushHistory('套用预设 ' + (pr.name || ''));
  renderPanel(); requestRender();
  toast(`已套用「${pr.name || '预设'}」`);
}

/* ==========================================================================
   构图
   ========================================================================== */
function panelCompose(p) {
  const e = E();
  const c = section(p, '裁剪', { sub: '选比例后在照片上拖出区域' });
  const ratios = [['free', '自由'], ['1', '1:1'], ['4/3', '4:3'], ['3/2', '3:2'], ['16/9', '16:9'], ['3/4', '3:4'], ['2/3', '2:3']];
  chipRow(c, ratios.map(([id, label]) => chip(label, (S.cropDraft && S.cropDraft.ratio) === id, () => {
    S.cropDraft = { ratio: id }; setTool('crop'); renderPanel();
    toast('在照片上拖动选择裁剪区域');
  })));
  chipRow(c, [
    chip('应用裁剪', false, applyCrop, 'check'),
    chip('取消', false, () => { S.cropDraft = null; setTool(null); hideCropOverlay(); renderPanel(); })
  ]).firstChild.classList.add('is-accent');

  const r = section(p, '旋转与翻转');
  chipRow(r, [
    chip('左转 90°', false, () => rotateImage(-90)),
    chip('右转 90°', false, () => rotateImage(90)),
    chip('水平翻转', false, () => flipImage('h')),
    chip('垂直翻转', false, () => flipImage('v'))
  ]);

  const z = section(p, '显示比例');
  chipRow(z, [['fit', '适应'], ['0.5', '50%'], ['1', '100%'], ['2', '200%'], ['4', '400%']].map(([id, label]) =>
    chip(label, false, () => setZoom(id === 'fit' ? 1 : parseFloat(id)))));

  const b = section(p, '边框与留白', { reset: () => { e.border = { enabled: false, size: 6, color: '#ffffff', style: 'solid' }; requestRender(); } });
  b.appendChild(switchEl(e.border.enabled ? '已开启' : '未开启', e.border.enabled, () => {
    e.border.enabled = !e.border.enabled; pushHistory('边框'); renderPanel(); requestRender();
  }));
  chipRow(b, [['solid', '纯色'], ['white', '留白']].map(([id, label]) =>
    chip(label, e.border.style === id, () => { e.border.style = id; e.border.enabled = true; pushHistory('边框样式'); renderPanel(); requestRender(); })));
  addSlider(b, { label: '边框大小', min: 0, max: 30, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => e.border.size, v => { e.border.size = v; e.border.enabled = true; });
  const colors = ['#ffffff', '#000000', '#f7c948', '#e5e7eb', '#111827', '#b91c1c'];
  const row = el('div', 'chips');
  colors.forEach(col => {
    const d = el('button', 'color-dot' + (e.border.color === col ? ' is-on' : ''));
    d.style.background = col;
    d.onclick = () => { e.border.color = col; e.border.enabled = true; pushHistory('边框颜色'); renderPanel(); requestRender(); };
    row.appendChild(d);
  });
  b.appendChild(row);
}

/* ==========================================================================
   色彩
   ========================================================================== */
function panelColor(p) {
  const e = E(), a = adjust();

  const l = section(p, '光影', { sub: '曝光 · 对比 · 高光 · 阴影', reset: () => {
    ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'clarity', 'sharpen'].forEach(k => a[k] = PARAM[k].def);
  } });
  ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'clarity', 'sharpen'].forEach(k => addParamSlider(l, k));

  const w = section(p, '白平衡', { sub: '自动、吸管或预设', reset: () => { a.temp = 0; a.tint = 0; a.wbPreset = null; } });
  chipRow(w, [
    chip('自动白平衡', false, () => { autoWB(); pushHistory('自动白平衡'); renderPanel(); }, 'half'),
    chip('吸管', S.tool === 'eyedropper', () => {
      setTool(S.tool === 'eyedropper' ? null : 'eyedropper'); renderPanel();
      toast(S.tool ? '在照片上点一下取色' : '已取消吸管');
    }, 'eyedrop')
  ]);
  chipRow(w, WB_PRESETS.map(x => chip(x.label, a.wbPreset === x.id, () => {
    a.wbPreset = x.id; a.temp = x.temp; a.tint = x.tint;
    pushHistory('白平衡 ' + x.label); renderPanel(); requestRender();
  })));
  ['temp', 'tint'].forEach(k => addParamSlider(w, k));

  const h = section(p, 'HSL 调整', { sub: '八通道 · 色相 / 饱和度 / 明度', reset: () => {
    HSL_CHANNELS.forEach(c => a.hsl[c.id] = { hue: 0, sat: 0, lum: 0 });
  } });
  chipRow(h, [
    chip('肤色保护', a.skinProtect, () => { a.skinProtect = !a.skinProtect; pushHistory('肤色保护'); renderPanel(); requestRender(); }, 'person'),
    chip('吸管选通道', S.tool === 'eyedropper', () => {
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
  h.appendChild(st);
  const axis = HSL_AXES.find(x => x.id === S.hslAxis) || HSL_AXES[0];
  HSL_CHANNELS.forEach(c => {
    const cur = a.hsl[c.id];
    const grad = axis.id === 'hue'
      ? `linear-gradient(90deg, ${c.color}, #b9b9c9 50%, ${c.color})`
      : axis.id === 'sat' ? `linear-gradient(90deg, #6b6f76, ${c.color})`
      : `linear-gradient(90deg, #111, ${c.color} 60%, #fff)`;
    addSlider(h, { label: c.label, min: -100, max: 100, step: 1, trackStyle: grad },
      () => cur[axis.id], v => { cur[axis.id] = v; }, () => pushHistory('HSL ' + c.label));
  });

  const cv = section(p, '曲线', { sub: 'RGB · 单通道', reset: () => {
    a.curve = { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] };
  } });
  chipRow(cv, [['rgb', 'RGB'], ['r', '红'], ['g', '绿'], ['b', '蓝']].map(([id, label]) =>
    chip(label, a.curveChannel === id, () => { a.curveChannel = id; renderPanel(); })));
  const box = el('div', 'curve');
  const cvs = el('canvas');
  box.appendChild(cvs);
  cv.appendChild(box);
  requestAnimationFrame(() => drawCurve(cvs, a));
  bindCurve(box, cvs, a);

  const s = section(p, '饱和度与质感', { reset: () => {
    ['saturation', 'vibrance', 'vignette', 'grain', 'fade'].forEach(k => a[k] = PARAM[k].def);
  } });
  ['saturation', 'vibrance', 'vignette', 'grain', 'fade'].forEach(k => addParamSlider(s, k));

  const m = section(p, 'AI 追色', { sub: '选一张样片图，自动把当前照片的色彩往样片靠' });
  chipRow(m, [chip('选择样片图…', false, pickReferenceImage, 'import')]);
  m.appendChild(el('div', 'sec-note', '本地算法：按样片的亮度均值、对比度、色温与饱和度换算成调色参数，不改动构图与人像。'));

  const k = section(p, '局部调色', { sub: '图层 + 蒙版，只对选中区域生效', collapsed: false });
  chipRow(k, e.layers.map((ly, i) => chip(`${i + 1} ${ly.name}`, i === e.activeLayer, () => {
    e.activeLayer = i; renderPanel(); requestRender();
  })));
  chipRow(k, [
    chip('新建图层', false, () => {
      e.layers.push({ name: '图层 ' + (e.layers.length + 1), adjust: defaultAdjust(), mask: null, maskKey: null, strength: 1, invert: false, visible: true });
      e.activeLayer = e.layers.length - 1;
      pushHistory('新建图层'); renderPanel(); requestRender();
    }, 'plus'),
    chip('删除图层', false, () => {
      if (e.layers.length <= 1) { toast('至少保留一个图层'); return; }
      e.layers.splice(e.activeLayer, 1);
      e.activeLayer = Math.max(0, e.activeLayer - 1);
      pushHistory('删除图层'); renderPanel(); requestRender();
    }),
    chip('显示蒙版', S.showMask, () => { S.showMask = !S.showMask; renderPanel(); requestRender(); })
  ]);
  chipRow(k, [['subject', '主体', 'person'], ['sky', '天空', 'sky'], ['plant', '绿植', 'leaf'], ['skin', '皮肤', 'skin']].map(([id, label, ic]) =>
    chip(label, false, () => runAISelect(id), ic)));
  chipRow(k, [['add', '加选'], ['sub', '减选'], ['erase', '擦除']].map(([md, label]) =>
    chip(label, S.brushMode === md && S.tool === 'brush', () => {
      S.brushMode = md; ensureLayerMask(); setTool('brush'); renderPanel();
    })));
  addSlider(k, { label: '画笔大小', min: 5, max: 120, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.brushSize, v => { S.brushSize = v; updateBrushCursor(); }, () => {});
  addSlider(k, { label: '蒙版浓度', min: 0, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => Math.round((curLayer().strength ?? 1) * 100), v => { curLayer().strength = v / 100; });
  chipRow(k, [
    chip('反相蒙版', curLayer().invert, () => { curLayer().invert = !curLayer().invert; pushHistory('反相蒙版'); renderPanel(); requestRender(); }),
    chip('清除蒙版', false, () => { curLayer().mask = null; curLayer().maskKey = null; pushHistory('清除蒙版'); renderPanel(); requestRender(); })
  ]);
}

function bindCurve(box, cv, a) {
  const pts = a.curve[a.curveChannel];
  let dragIdx = -1;
  const toPt = ev => {
    const r = box.getBoundingClientRect();
    return [clamp((ev.clientX - r.left) / r.width, 0, 1), clamp(1 - (ev.clientY - r.top) / r.height, 0, 1)];
  };
  box.addEventListener('pointerdown', ev => {
    const [x, y] = toPt(ev);
    let best = -1, bd = 1e9;
    pts.forEach((pt, i) => { const d = Math.hypot(pt[0] - x, pt[1] - y); if (d < bd) { bd = d; best = i; } });
    if (bd > 0.09) { pts.push([x, y]); pts.sort((m, n) => m[0] - n[0]); best = pts.findIndex(q => q[0] === x && q[1] === y); }
    dragIdx = best;
    box.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  });
  box.addEventListener('pointermove', ev => {
    if (dragIdx < 0) return;
    const [x, y] = toPt(ev);
    const lo = dragIdx > 0 ? pts[dragIdx - 1][0] + 0.02 : 0;
    const hi = dragIdx < pts.length - 1 ? pts[dragIdx + 1][0] - 0.02 : 1;
    pts[dragIdx] = [clamp(x, lo, hi), y];
    drawCurve(cv, a); requestRender();
  });
  const end = () => { if (dragIdx < 0) return; dragIdx = -1; pushHistory('曲线'); };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('dblclick', ev => {
    const [x, y] = toPt(ev);
    let best = -1, bd = 1e9;
    pts.forEach((pt, i) => { const d = Math.hypot(pt[0] - x, pt[1] - y); if (d < bd) { bd = d; best = i; } });
    if (best > 0 && best < pts.length - 1 && bd < 0.1) { pts.splice(best, 1); drawCurve(cv, a); requestRender(); pushHistory('曲线'); }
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

/* ---------- AI 追色（本地） ---------- */
function colorStats(src) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.drawImage(src, 0, 0, 64, 64);
  const d = g.getImageData(0, 0, 64, 64).data;
  let r = 0, gg = 0, b = 0, n = 0, sat = 0, m = 0, v = 0;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    sat += mx ? (mx - mn) / mx : 0;
    const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    m += l; v += l * l;
  }
  r /= n; gg /= n; b /= n; sat /= n; m /= n;
  return { r, g: gg, b, sat, mean: m, sd: Math.sqrt(Math.max(0, v / n - m * m)) };
}

function pickReferenceImage() {
  const inp = el('input');
  inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    const im = new Image();
    im.onload = () => {
      const cur = colorStats($('#glcanvas')), ref = colorStats(im);
      const a = adjust();
      a.exposure = Math.round(clamp(Math.log2((ref.mean + 4) / (cur.mean + 4)), -1, 1) * 100) / 100;
      a.contrast = clamp(Math.round((ref.sd / (cur.sd || 1) - 1) * 90), -50, 50);
      a.temp = clamp(Math.round(((ref.r - ref.b) - (cur.r - cur.b)) / 2.2), -60, 60);
      a.tint = clamp(Math.round((ref.g - (ref.r + ref.b) / 2 - (cur.g - (cur.r + cur.b) / 2)) / 2.5), -40, 40);
      a.saturation = clamp(Math.round((ref.sat - cur.sat) * 120), -50, 50);
      pushHistory('AI 追色'); renderPanel(); requestRender();
      toast('已按样片追色');
    };
    im.src = URL.createObjectURL(f);
  };
  inp.click();
}

/* ==========================================================================
   人像
   ========================================================================== */
function panelPortrait(p) {
  const e = E();
  const s = section(p, '皮肤引擎', { sub: '频率分离磨皮 · 肤色统一 · 提亮', reset: () => {
    Object.assign(e.skin, defaultSkin(), { enabled: false });
  } });
  s.appendChild(switchEl(e.skin.enabled ? '已开启' : '未开启', e.skin.enabled, () => {
    e.skin.enabled = !e.skin.enabled; pushHistory('皮肤引擎'); renderPanel(); requestRender();
  }));
  ['smooth', 'unify', 'brighten', 'radius', 'targetHue', 'targetSat'].forEach(k => {
    const d = SKIN_PARAM[k];
    const isSat = k === 'targetSat';
    addSlider(s, d,
      () => (isSat ? Math.round(e.skin.targetSat * 100) : e.skin[k]),
      v => { if (isSat) e.skin.targetSat = v / 100; else e.skin[k] = v; e.skin.enabled = true; },
      () => pushHistory('皮肤 ' + d.label));
  });
  addSlider(s, { label: '细节保留', min: 0, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => Math.round(e.skin.detailKeep * 100), v => { e.skin.detailKeep = v / 100; e.skin.enabled = true; },
    () => pushHistory('细节保留'));
  chipRow(s, [
    chip('识别皮肤区域', false, () => runAISelect('skin', true), 'person'),
    chip('清除皮肤蒙版', false, () => { e.skin.mask = null; e.skin.maskKey = null; pushHistory('清除皮肤蒙版'); requestRender(); })
  ]);

  const h = section(p, '祛瑕', { sub: '点涂瑕疵 · 低频填充', reset: () => { e.heal = null; Engine.setHealMask(null); setTool(null); } });
  chipRow(h, [
    chip('污点修复画笔', S.tool === 'heal', () => {
      setTool(S.tool === 'heal' ? null : 'heal'); if (S.tool) ensureHealMask(); renderPanel();
    }, 'spot'),
    chip('清除', false, () => { e.heal = null; Engine.setHealMask(null); pushHistory('清除祛瑕'); requestRender(); })
  ]);
  addSlider(h, { label: '笔刷大小', min: 5, max: 120, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.brushSize, v => { S.brushSize = v; updateBrushCursor(); }, () => {});
  addSlider(h, { label: '修复强度', min: 0, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => e.skin.heal, v => { e.skin.heal = v; }, () => pushHistory('祛瑕强度'));

  const f = section(p, '面部', { collapsed: true });
  note(f, '面部提拉、完美表情、双眼皮、牙齿修复等功能依赖人脸骨骼点模型，本版本未接入。已接入的磨皮、肤色统一、祛瑕在上方。', 'info');
}

/* ==========================================================================
   衣物
   ========================================================================== */
function panelCloth(p) {
  const e = E();
  const s = section(p, '衣物平整', { sub: '涂抹褶皱区域，用低频填充抹平（本地近似，非 AI）' });
  chipRow(s, [
    chip('涂抹褶皱', S.tool === 'cloth', () => {
      setTool(S.tool === 'cloth' ? null : 'cloth'); if (S.tool) ensureHealMask(); renderPanel();
    }, 'brush'),
    chip('清除', false, () => { e.heal = null; Engine.setHealMask(null); pushHistory('清除衣物'); requestRender(); })
  ]);
  addSlider(s, { label: '笔刷大小', min: 10, max: 200, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.brushSize, v => { S.brushSize = v; updateBrushCursor(); }, () => {});
  addSlider(s, { label: '平整强度', min: 0, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => (e.skin.cloth == null ? 100 : e.skin.cloth), v => { e.skin.cloth = v; }, () => pushHistory('衣物平整'));
  note(s, '与「人像 → 祛瑕」共用同一张修复蒙版的不同通道，互不覆盖。');
}

/* ==========================================================================
   液化
   ========================================================================== */
const LIQUIFY_TOOLS = [
  { id: 'push',    label: '向前变形' },
  { id: 'restore', label: '重建' },
  { id: 'pull',    label: '拉' },
  { id: 'twirl',   label: '旋转' },
  { id: 'bulge',   label: '膨胀' },
  { id: 'shrink',  label: '收缩' }
];

function panelLiquify(p) {
  const grid = el('div', 'chip-grid');
  LIQUIFY_TOOLS.forEach(b => {
    const c = el('button', 'fchip' + (S.liqMode === b.id && S.tool === 'liquify' ? ' is-on' : ''),
      `<span class="fchip-swatch" style="background:linear-gradient(135deg,#8f7bd8,#3d2f6e)"></span><span>${b.label}</span>`);
    c.onclick = () => { S.liqMode = b.id; setTool('liquify'); renderPanel(); };
    grid.appendChild(c);
  });
  p.appendChild(grid);

  const s = section(p, '画笔');
  addSlider(s, { label: '笔刷大小', min: 10, max: 160, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.liqSize, v => { S.liqSize = v; updateBrushCursor(); }, () => {});
  addSlider(s, { label: '笔刷力度', min: 10, max: 100, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => Math.round(S.liqStrength * 100), v => { S.liqStrength = v / 100; }, () => {});
  addSlider(s, { label: '整体强度', min: 0, max: 200, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => 100, v => { Liquify.scale(v / 100); requestRender(); }, () => { Liquify.scale(1); pushHistory('液化强度'); });
  chipRow(s, [chip('全部还原', false, () => { Liquify.reset(); pushHistory('还原液化'); requestRender(); toast('已还原液化'); })]);

  const g = section(p, '参考线', { collapsed: true });
  chipRow(g, [
    chip('三分线', S.guides === 'thirds', () => { S.guides = S.guides === 'thirds' ? false : 'thirds'; renderGuides(); renderPanel(); }, 'guides'),
    chip('中心十字', S.guides === 'center', () => { S.guides = S.guides === 'center' ? false : 'center'; renderGuides(); renderPanel(); }, 'guides'),
    chip('对角线', S.guides === 'diag', () => { S.guides = S.guides === 'diag' ? false : 'diag'; renderGuides(); renderPanel(); }, 'line'),
    chip('关闭', !S.guides, () => { S.guides = false; renderGuides(); renderPanel(); })
  ]);
  if (isNarrow()) note(p, '提示：液化在横屏或平板上操作更顺手。', 'info');
}

/* ==========================================================================
   修复
   ========================================================================== */
function panelRepair(p) {
  const e = E();

  const t = section(p, '修复工具');
  const grid = el('div', 'chip-grid');
  [
    { id: 'heal',  label: '污点修复', icon: 'spot' },
    { id: 'patch', label: '修补',     icon: 'patch' },
    { id: 'clone', label: '仿制图章', icon: 'stamp' },
    { id: 'magic', label: '智能消除', icon: 'magic' }
  ].forEach(x => {
    const c = el('button', 'fchip' + (S.tool === x.id ? ' is-on' : ''), `${ICON[x.icon]}<span>${x.label}</span>`);
    c.onclick = () => {
      if (x.id === 'magic') { autoBlemish(); return; }
      setTool(S.tool === x.id ? null : x.id);
      if (S.tool && (x.id === 'heal' || x.id === 'patch')) ensureHealMask();
      renderPanel();
    };
    grid.appendChild(c);
  });
  t.appendChild(grid);
  addSlider(t, { label: '笔刷大小', min: 5, max: 200, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => S.brushSize, v => { S.brushSize = v; updateBrushCursor(); }, () => {});

  const c = section(p, '仿制图章', { sub: '先取样，再涂抹' });
  chipRow(c, [
    chip('取样点', !!S.cloneSrc, () => { setTool('clone'); toast('在照片上点一下作为取样点'); }, 'eyedrop'),
    chip('清除图章', false, () => { e.clones = []; pushHistory('清除图章'); requestRender(); })
  ]);
  c.appendChild(el('div', 'sec-note', S.cloneSrc
    ? '取样点已设置，切换到「仿制图章」后在目标位置涂抹。'
    : '点「取样点」后在照片上点一下要复制的位置。'));

  const m = section(p, '智能消除', { sub: '自动找出与周围差异明显的小瑕疵并修复（本地算法）' });
  chipRow(m, [
    chip('立即检测', false, autoBlemish, 'magic'),
    chip('清除全部修复', false, () => { e.heal = null; e.clones = []; Engine.setHealMask(null); pushHistory('清除修复'); requestRender(); })
  ]);
  addSlider(m, { label: '检测灵敏度', min: 5, max: 60, step: 1, track: 'tr-gray', fmt: v => Math.round(v) },
    () => (S.blemishK || 22), v => { S.blemishK = v; }, () => {});

  const b = section(p, '祛边', { sub: '把画面四周的穿帮区域做低频填充（本地近似）' });
  chipRow(b, [
    chip('生成边缘选区', false, () => { edgeBandMask(0.06); pushHistory('祛边'); requestRender(); toast('已生成边缘修复区'); }, 'border'),
    chip('清除', false, () => { e.heal = null; Engine.setHealMask(null); pushHistory('清除祛边'); requestRender(); })
  ]);
  addSlider(b, { label: '边缘宽度', min: 2, max: 20, step: 1, track: 'tr-gray', fmt: v => Math.round(v) + '%' },
    () => Math.round((S.edgeBand || 0.06) * 100), v => { S.edgeBand = v / 100; }, () => {});
}
