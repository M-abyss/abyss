/* ==========================================================================
   library.js —— 底部缩略图区 + 图库页 + 创意页
   像素蛋糕图库逻辑：星级 / 旗标 / 色标、筛选、排序、批量、AI 挑图
   ========================================================================== */

function thumbOf(p) { return p.thumb || p.url; }

function starText(n) { return n ? '★'.repeat(n) : ''; }

function markBar(p) {
  const c = COLOR_MARKS.find(x => x.id === p.color);
  const dot = (c && c.id !== 'none') ? `<span class="ph-color" style="background:${c.color}"></span>` : '<span></span>';
  const flag = p.flag === 'pick' ? '<span class="ph-flag">⚑</span>' : (p.flag === 'reject' ? '<span class="ph-flag" style="color:#e5484d">✕</span>' : '');
  return `<div class="ph-marks">${dot}<span class="ph-star">${starText(p.rating)}</span>${flag}</div>`;
}

function stateTags(p) {
  let t = '';
  if (S.lib.raw && /\.(nef|raw|arw|cr2|cr3|raf|dng)$/i.test(p.name)) t += '<span class="ph-tag">RAW</span>';
  if (S.lib.fx && p.edited) t += '<span class="ph-tag is-ed">已编辑</span>';
  if (p.exported) t += '<span class="ph-tag is-ex">已导出</span>';
  return t;
}

/* ---------- 底部缩略图区 ---------- */
function renderFilm() {
  const box = $('#film');
  if (!box) return;
  const list = sortedPhotos();
  const cnt = $('#film-count');
  if (cnt) {
    const idx = list.indexOf(curPhoto());
    cnt.textContent = list.length ? `${idx >= 0 ? idx + 1 : '-'} / ${list.length}` : '0 / 0';
  }
  box.innerHTML = '';
  if (!list.length) {
    box.appendChild(el('div', 'ph', '<div class="ph-empty">无照片</div>'));
    return;
  }
  list.forEach(p => {
    const it = el('div', 'ph' + (p === curPhoto() ? ' is-on' : ''),
      `<img loading="lazy" src="${thumbOf(p)}" alt="">${stateTags(p)}${markBar(p)}`);
    it.onclick = () => selectPhoto(S.photos.indexOf(p));
    it.oncontextmenu = ev => { ev.preventDefault(); openMarkMenu(it, S.photos.indexOf(p)); };
    let timer = null;
    it.addEventListener('pointerdown', () => { timer = setTimeout(() => openMarkMenu(it, S.photos.indexOf(p)), 520); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(n => it.addEventListener(n, () => clearTimeout(timer)));
    box.appendChild(it);
  });
}

function openMarkMenu(anchor, i) {
  const p = S.photos[i];
  if (!p) return;
  openMenu(anchor, [
    { label: '星级', sub: p.rating ? p.rating + ' 星' : '未评', sep: false },
    ...[0, 1, 2, 3, 4, 5].map(n => ({ label: n ? '★'.repeat(n) : '清除星级', on: p.rating === n, onClick: () => setRating(i, n) })),
    { sep: true },
    ...FLAGS.map(f => ({ label: '旗标：' + f.label, on: p.flag === f.id, onClick: () => { p.flag = f.id; renderFilm(); renderLib(); } })),
    { sep: true },
    ...COLOR_MARKS.map(c => ({ label: '色标：' + c.label, on: p.color === c.id, onClick: () => { p.color = c.id; renderFilm(); renderLib(); } })),
    { sep: true },
    { label: '在精修页打开', icon: 'brush', onClick: () => selectPhoto(i) },
    { label: '从项目移除', icon: 'reset', onClick: () => {
      S.photos.splice(i, 1);
      if (S.cur === i) { S.cur = Math.min(S.cur, S.photos.length - 1); if (S.cur >= 0) selectPhoto(S.cur); }
      renderFilm(); renderLib(); toast('已从项目移除');
    } }
  ]);
}

/* ---------- 筛选 / 排序菜单 ---------- */
function openFilterMenu(anchor) {
  const f = S.lib.filter;
  openMenu(anchor, [
    { label: '筛选条件', sub: '当前' },
    { sep: true },
    ...[0, 1, 2, 3, 4, 5].map(n => ({ label: n ? `星级 ≥ ${n}` : '不限星级', on: f.rating === n, onClick: () => { f.rating = n; refreshLists(); } })),
    { sep: true },
    { label: '旗标：全部', on: f.flag === 'all', onClick: () => { f.flag = 'all'; refreshLists(); } },
    ...FLAGS.filter(x => x.id !== 'none').map(x => ({ label: '旗标：' + x.label, on: f.flag === x.id, onClick: () => { f.flag = x.id; refreshLists(); } })),
    { sep: true },
    { label: '色标：全部', on: f.color === 'all', onClick: () => { f.color = 'all'; refreshLists(); } },
    ...COLOR_MARKS.filter(x => x.id !== 'none').map(x => ({ label: '色标：' + x.label, on: f.color === x.id, onClick: () => { f.color = x.id; refreshLists(); } })),
    { sep: true },
    { label: '状态：全部', on: f.state === 'all', onClick: () => { f.state = 'all'; refreshLists(); } },
    { label: '状态：已编辑', on: f.state === 'edited', onClick: () => { f.state = 'edited'; refreshLists(); } },
    { label: '状态：已导出', on: f.state === 'exported', onClick: () => { f.state = 'exported'; refreshLists(); } },
    { label: '状态：RAW', on: f.state === 'raw', onClick: () => { f.state = 'raw'; refreshLists(); } },
    { sep: true },
    { label: '重置筛选', icon: 'reset', onClick: () => { S.lib.filter = { rating: 0, flag: 'all', color: 'all', state: 'all' }; refreshLists(); } }
  ]);
}

function openSortMenu(anchor) {
  openMenu(anchor, [
    { label: '按时间倒序', on: S.lib.sort === 'time-desc', icon: 'sort', onClick: () => { S.lib.sort = 'time-desc'; refreshLists(); } },
    { label: '按时间正序', on: S.lib.sort === 'time-asc', icon: 'sort', onClick: () => { S.lib.sort = 'time-asc'; refreshLists(); } },
    { label: '按星级从高到低', on: S.lib.sort === 'rating', icon: 'star', onClick: () => { S.lib.sort = 'rating'; refreshLists(); } },
    { label: '按文件名', on: S.lib.sort === 'name', icon: 'sort', onClick: () => { S.lib.sort = 'name'; refreshLists(); } }
  ]);
}

function refreshLists() { renderFilm(); if (S.page === 'lib') renderLib(); }

/* ---------- 图库页 ---------- */
function renderLib() {
  const grid = $('#lib-grid');
  if (!grid) return;
  const list = sortedPhotos();
  const info = $('#lib-info');
  if (info) info.textContent = `${S.photos.length} 张 · 显示 ${list.length} 张`;

  const fbtn = $('#lib-filter'); if (fbtn) fbtn.classList.toggle('is-on', JSON.stringify(S.lib.filter) !== JSON.stringify({ rating: 0, flag: 'all', color: 'all', state: 'all' }));
  const sbtn = $('#lib-sort'); if (sbtn) sbtn.textContent = '排序 · ' + ({ 'time-desc': '时间倒序', 'time-asc': '时间正序', rating: '星级', name: '名称' })[S.lib.sort];
  const fx = $('#lib-fx'); if (fx) fx.classList.toggle('is-on', S.lib.fx);
  const raw = $('#lib-raw'); if (raw) raw.classList.toggle('is-on', S.lib.raw);

  grid.innerHTML = '';
  if (!list.length) {
    grid.appendChild(el('div', 'empty', '<div class="empty-t">项目里还没有照片</div><div class="empty-s">点左上角「＋ 导入」，或用「联机拍摄」把相机里的照片导入项目</div>'));
    return;
  }
  list.forEach(p => {
    const i = S.photos.indexOf(p);
    const sel = S.lib.sel.has(p.id);
    const c = COLOR_MARKS.find(x => x.id === p.color);
    const item = el('div', 'li' + (p === curPhoto() ? ' is-on' : '') + (sel ? ' is-sel' : ''),
      `<div class="li-img"><img loading="lazy" src="${thumbOf(p)}" alt="">${stateTags(p)}</div>
       <div class="li-marks">
         <span class="li-stars">${[1, 2, 3, 4, 5].map(n => `<i class="${n <= p.rating ? 'is-on' : ''}" data-star="${n}">★</i>`).join('')}</span>
         <span class="li-name">${p.name}</span>
         <span class="li-color" style="background:${c && c.id !== 'none' ? c.color : 'transparent'}" data-act="color"></span>
       </div>`);
    item.onclick = ev => {
      const star = ev.target.closest('[data-star]');
      if (star) { setRating(i, parseInt(star.dataset.star, 10)); return; }
      if (ev.target.dataset && ev.target.dataset.act === 'color') { cycleColor(i); return; }
      if (S.lib.batch) {
        if (S.lib.sel.has(p.id)) S.lib.sel.delete(p.id); else S.lib.sel.add(p.id);
        renderLib(); return;
      }
      selectPhoto(i);
    };
    item.oncontextmenu = ev => { ev.preventDefault(); openMarkMenu(item, i); };
    grid.appendChild(item);
  });

  const bar = $('#lib-batchbar');
  if (bar) {
    bar.hidden = !S.lib.batch;
    const sc = $('#lib-selcount');
    if (sc) sc.textContent = `已选 ${S.lib.sel.size} 张`;
  }
  const bb = $('#lib-batch');
  if (bb) bb.classList.toggle('is-on', S.lib.batch);
}

function libSelectedIndices() {
  return S.photos.map((p, i) => S.lib.sel.has(p.id) ? i : -1).filter(i => i >= 0);
}

/* ---------- AI 挑图（本地评分） ---------- */
async function aiPick() {
  if (!S.photos.length) { toast('项目里没有照片'); return; }
  toast('AI 挑图分析中…', 60000);
  const scored = [];
  for (const p of S.photos) {
    try {
      const img = p.imgEl || await loadImageEl(thumbOf(p));
      const c = document.createElement('canvas');
      c.width = 96; c.height = 64;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, 96, 64);
      const d = g.getImageData(0, 0, 96, 64).data;
      const lum = new Float32Array(96 * 64);
      let sum = 0, sum2 = 0;
      for (let i = 0, j = 0; i < d.length; i += 4, j++) {
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        lum[j] = l; sum += l; sum2 += l * l;
      }
      const mean = sum / lum.length;
      const sd = Math.sqrt(Math.max(0, sum2 / lum.length - mean * mean));
      let sharp = 0;
      for (let y = 1; y < 63; y++) {
        for (let x = 1; x < 95; x++) {
          const j = y * 96 + x;
          const v = 4 * lum[j] - lum[j - 1] - lum[j + 1] - lum[j - 96] - lum[j + 96];
          sharp += v * v;
        }
      }
      sharp = Math.sqrt(sharp / lum.length);
      const expo = 1 - Math.min(1, Math.abs(mean - 118) / 118);      // 曝光居中得分
      const con = Math.min(1, sd / 60);                              // 对比得分
      scored.push({ p, score: sharp * 0.55 + expo * 30 + con * 25 });
    } catch (e) { /* 跳过载入失败的照片 */ }
  }
  if (!scored.length) { toast('没有可分析的照片'); return; }
  scored.sort((a, b) => b.score - a.score);
  const n = Math.max(1, Math.round(scored.length * 0.3));
  scored.forEach((s, i) => { s.p.flag = i < n ? 'pick' : (s.p.flag === 'pick' ? 'none' : s.p.flag); });
  refreshLists();
  toast(`已精选 ${n} 张（按清晰度 / 曝光 / 对比综合评分）`, 3200);
}

/* ---------- 创意页 ---------- */
function renderCreative() {
  const grid = $('#cr-grid');
  if (!grid) return;
  grid.innerHTML = '';
  CREATIVE.forEach(c => {
    const b = el('button', 'cr' + (c.local ? ' is-local' : ''),
      `<div class="cr-t">${c.t}</div><div class="cr-d">${c.d}</div>
       <div class="cr-s">${c.local ? '已接入 · 本地算法' : '需要云端大模型 · 未接入'}</div>`);
    b.onclick = () => {
      if (!c.local) { toast('「' + c.t + '」需要云端大模型，本版本未接入', 2600); return; }
      if (c.go === 'lib') { setPage('lib'); aiPick(); return; }
      S.module = c.go; setPage('edit'); renderModTabs(); renderPanel();
      toast('已打开对应模块');
    };
    grid.appendChild(b);
  });
}
