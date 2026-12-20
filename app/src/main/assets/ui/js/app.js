/* ==========================================================================
   app.js —— 启动、页面切换、顶栏动作、菜单、快捷键
   ========================================================================== */

/* ---------- 页面切换 ---------- */
function setPage(id) {
  S.page = id;
  ['lib', 'edit', 'creative', 'monitor'].forEach(p => {
    const box = $('#page-' + p);
    if (box) box.classList.toggle('is-on', p === id);
  });
  $$('.pg').forEach(b => b.classList.toggle('is-on', b.dataset.page === id));
  if (id === 'lib') renderLib();
  if (id === 'creative') renderCreative();
  if (id === 'edit') { renderModTabs(); renderPanel(); fitAndRender(); }
  if (id === 'monitor' && !S.connected) setCamStatus(false, '未连接');
  updateTitle();
}

function updateTitle() {
  const p = curPhoto();
  const n = $('#proj-name');
  if (n) n.textContent = p ? p.name : 'M_abyss';
  const c = $('#proj-count');
  if (c) c.textContent = S.photos.length ? `${S.photos.length} 张` : '';
}

function renderAll() {
  renderModTabs();
  renderPanel();
  renderTools();
  renderFilm();
  renderGuides();
  updateTitle();
  syncHistoryButtons();
  const cv = $('#preview');
  if (cv) cv.classList.toggle('is-empty', !curPhoto());
  const ec = $('#empty-canvas');
  if (ec) ec.style.display = curPhoto() ? 'none' : '';
}

/* ---------- 菜单 ---------- */
function openResetMenu(anchor) {
  if (!curPhoto()) { toast('没有可重置的照片'); return; }
  openMenu(anchor, [
    { label: '重置所有效果', icon: 'reset', onClick: () => resetEffects('all') },
    { label: '重置人像效果', icon: 'face', onClick: () => resetEffects('portrait') },
    { label: '重置色彩效果', icon: 'palette', onClick: () => resetEffects('color') }
  ]);
}

function openHistoryMenu(anchor) {
  const e = E();
  if (!e || !e.history.length) { toast('还没有操作记录'); return; }
  const items = [{ label: '历史记录', sub: `${e.history.length} 步` }, { sep: true }];
  e.history.slice().reverse().slice(0, 20).forEach((h, i) => {
    const idx = e.history.length - 1 - i;
    items.push({
      label: h.label || '调整',
      sub: new Date(h.t).toLocaleTimeString('zh-CN', { hour12: false }),
      onClick: () => jumpHistory(idx)
    });
  });
  openMenu(anchor, items);
}

function openSyncMenu(anchor) {
  if (!curPhoto()) { toast('先打开一张照片'); return; }
  const others = S.photos.map((_, i) => i).filter(i => i !== S.cur);
  openMenu(anchor, [
    { label: '同步到全部照片', icon: 'sync', sub: others.length + ' 张', onClick: () => syncToPhotos(others, 'all') },
    { label: '仅同步色彩', icon: 'palette', onClick: () => syncToPhotos(others, 'color') },
    { label: '仅同步人像', icon: 'face', onClick: () => syncToPhotos(others, 'portrait') },
    { sep: true },
    { label: '到图库里挑选要同步的照片', icon: 'more', onClick: () => { S.lib.batch = true; setPage('lib'); } }
  ]);
}

function openMoreMenu(anchor) {
  openMenu(anchor, [
    { label: '导入照片', icon: 'import', onClick: pickLocalImages },
    { label: '联机拍摄 / 监视器', icon: 'camera', onClick: () => setPage('monitor') },
    { label: '连接诊断', icon: 'link', onClick: camDiag },
    { label: '界面模式（多端分配）', icon: 'ratio', sub: DEVICE_CAP[S.device].name, onClick: () => openDeviceMenu(anchor) },
    { sep: true },
    { label: '历史记录', icon: 'history', onClick: () => openHistoryMenu($('#btn-history') || anchor) },
    { label: '重置效果', icon: 'reset', onClick: () => openResetMenu($('#btn-reset') || anchor) },
    { label: '同步到其它照片', icon: 'sync', onClick: () => openSyncMenu($('#btn-sync') || anchor) },
    { sep: true },
    { label: '清空项目', icon: 'reset', onClick: () => {
      if (!S.photos.length) { toast('项目已经是空的'); return; }
      modal('清空项目', `确定要移除全部 ${S.photos.length} 张照片吗？\n修图参数也会一并丢弃，相机里的原片不受影响。`, [
        { label: '取消' },
        { label: '清空', primary: true, onClick: () => {
          S.photos = []; S.cur = -1; S.lib.sel.clear();
          Engine.clearCaches(); Liquify.reset();
          renderAll(); requestRender(); toast('已清空项目');
        } }
      ]);
    } },
    { label: '关于 M_abyss', icon: 'star', onClick: () => modal('关于 M_abyss',
      '个人自用联机拍摄 + 修图软件。\n\n· 联机：尼康 Z50 II 有线 USB（PTP）\n· 修图：WebGL 实时调色、皮肤引擎、液化、修复\n· 三端：Windows 桌面 / Android 手机 / Android 平板\n\nAI 创意类功能需要云端大模型，本版本未接入。') }
  ]);
}

function openHomeMenu(anchor) {
  openMenu(anchor, [
    { label: '图库', icon: 'more', onClick: () => setPage('lib') },
    { label: '精修', icon: 'brush', onClick: () => setPage('edit') },
    { label: '创意', icon: 'magic', onClick: () => setPage('creative') },
    { sep: true },
    { label: '导入照片', icon: 'import', onClick: pickLocalImages },
    { label: '联机拍摄', icon: 'camera', onClick: () => setPage('monitor') }
  ]);
}

/* ---------- 多端功能分配 ---------- */
const DEVICE_CAP = {
  desktop: {
    name: '电脑',
    role: '完整工作台：精修 + 监视器 + 批量',
    caps: [
      '左工具栏 + 画布 + 右侧模块面板常驻',
      '快捷键：Ctrl+Z / Ctrl+Y / Ctrl+S / Ctrl+O、1–5 打星',
      '图库批量：同步效果、批量导出、批量标星',
      '监视器：实时取景 + 点击对焦 + 网格 + 完整日志'
    ]
  },
  tablet: {
    name: '平板',
    role: '大屏精修 + 监视器',
    caps: [
      '横屏：左工具栏 + 画布 + 右侧面板（320px）',
      '竖屏：面板自动收到底部，可一键折叠',
      '图库批量：同步效果、批量导出、批量标星',
      '监视器：实时取景 + 点击对焦 + 网格'
    ]
  },
  phone: {
    name: '手机',
    role: '拍摄优先：监视器 + 轻修',
    caps: [
      '默认进入监视器：取景、点击对焦、快门即导入',
      '精修面板为底部抽屉，可折叠；工具改到面板顶部横条',
      '调色 / 人像 / 液化 / 修复全部可用',
      '不做批量导出（逐张写入相册），批量入口已隐藏'
    ]
  }
};

function detectDevice() {
  const w = window.innerWidth, h = window.innerHeight;
  const short = Math.min(w, h);
  const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  if (Bridge.env === 'desktop') return 'desktop';
  if (coarse) return short >= 600 ? 'tablet' : 'phone';
  return short >= 900 ? 'desktop' : (short >= 600 ? 'tablet' : 'phone');
}

function applyDevice(d) {
  S.device = d;
  document.documentElement.dataset.device = d;
  renderTools();
}

function setDeviceMode(mode) {
  S.deviceMode = mode;
  try { localStorage.setItem('mabyss.device', mode); } catch (e) {}
  applyDevice(mode === 'auto' ? detectDevice() : mode);
  const info = DEVICE_CAP[S.device];
  toast(`界面模式：${mode === 'auto' ? '自动 → ' : ''}${info.name}`);
}

function openDeviceMenu(anchor) {
  const cur = DEVICE_CAP[S.device];
  const items = [
    { label: `当前端：${cur.name}`, sub: cur.role },
    { sep: true }
  ];
  [['auto', '自动识别'], ['desktop', '电脑'], ['tablet', '平板'], ['phone', '手机']].forEach(([k, label]) => {
    items.push({
      label: label + (S.deviceMode === k ? '（当前）' : ''),
      onClick: () => setDeviceMode(k)
    });
  });
  items.push({ sep: true });
  cur.caps.forEach(c => items.push({ label: '· ' + c }));
  openMenu(anchor, items);
}

window.addEventListener('resize', () => {
  if (S.deviceMode === 'auto') {
    const d = detectDevice();
    if (d !== S.device) applyDevice(d);
  }
});

/* ---------- 全局动作分发 ---------- */
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-act]');
  if (!b) { if (!ev.target.closest('#menu')) closeMenu(); return; }
  const act = b.dataset.act;
  switch (act) {
    case 'home': openHomeMenu(b); break;
    case 'undo': undo(); break;
    case 'redo': redo(); break;
    case 'history': openHistoryMenu(b); break;
    case 'reset-menu': openResetMenu(b); break;
    case 'sync': openSyncMenu(b); break;
    case 'more-menu': openMoreMenu(b); break;
    case 'side-fold': toggleSideFold(); break;
    case 'device-menu': openDeviceMenu(b); break;
    case 'monitor':
      if (!S.connected) { setPage('monitor'); connectCamera(); }
      else setPage('monitor');
      break;
    case 'export': saveImage(); break;

    case 'zoom-menu': openZoomMenu(b); break;
    case 'toggle-guides':
      S.guides = S.guides ? false : 'thirds'; renderGuides(); renderTools();
      break;
    case 'toggle-hist': toggleHist(); break;
    case 'compare':
      S.compare = !S.compare;
      b.classList.toggle('is-on', S.compare);
      requestRender();
      break;

    case 'lib-import': pickLocalImages(); break;
    case 'lib-shoot': setPage('monitor'); if (!S.connected) connectCamera(); break;
    case 'lib-filter': case 'film-filter': openFilterMenu(b); break;
    case 'lib-sort': case 'film-sort': openSortMenu(b); break;
    case 'lib-pick': aiPick(); break;
    case 'lib-fx': S.lib.fx = !S.lib.fx; renderLib(); break;
    case 'lib-raw': S.lib.raw = !S.lib.raw; renderLib(); break;
    case 'lib-batch':
      S.lib.batch = !S.lib.batch;
      if (!S.lib.batch) S.lib.sel.clear();
      renderLib();
      break;
    case 'lib-sync': syncToPhotos(libSelectedIndices(), 'all'); break;
    case 'lib-export': {
      if (S.device === 'phone') { toast('手机端请逐张导出（批量导出在电脑 / 平板）'); break; }
      const idx = libSelectedIndices();
      if (!idx.length) { toast('先选中照片'); break; }
      (async () => { for (const i of idx) await saveImage(S.photos[i]); })();
      break;
    }
    case 'lib-star3': libSelectedIndices().forEach(i => { S.photos[i].rating = 3; }); renderLib(); renderFilm(); break;
    case 'lib-clear': S.lib.sel.clear(); renderLib(); break;

    case 'cam-connect': connectCamera(); break;
    case 'cam-disconnect': disconnectCamera(); break;
    case 'cam-diag': camDiag(); break;
    case 'cam-shutter': shoot(); break;
    case 'cam-grid': toggleMonitorGrid(); break;
    case 'cam-lv': if (S.lv.on) stopLiveView(); else startLiveView(); break;
    case 'cam-af': {
      if (!S.connected) { connectCamera(); break; }
      Bridge.call('liveViewAf', { x: 0.5, y: 0.5 }).then(r => {
        if (r && r.ok) camLog('中央对焦'); else camLog('对焦失败：' + ((r && r.error) || '未知'));
      });
      break;
    }
    default: break;
  }
});

$('#mask').addEventListener('click', () => { closeModal(); closeMenu(); });

/* ---------- 快捷键 ---------- */
document.addEventListener('keydown', ev => {
  const k = ev.key.toLowerCase();
  const mod = ev.ctrlKey || ev.metaKey;
  if (mod && k === 'z' && !ev.shiftKey) { ev.preventDefault(); undo(); }
  else if (mod && (k === 'y' || (k === 'z' && ev.shiftKey))) { ev.preventDefault(); redo(); }
  else if (mod && k === 's') { ev.preventDefault(); saveImage(); }
  else if (mod && k === 'o') { ev.preventDefault(); pickLocalImages(); }
  else if (k === 'escape') { closeModal(); closeMenu(); setTool(null); }
  else if (k >= '1' && k <= '5' && !mod && curPhoto() && document.activeElement.tagName !== 'INPUT') {
    setRating(S.cur, parseInt(k, 10));
  }
});

/* ---------- 原生注入安全区（Android 系统栏） ---------- */
window.__setSafeArea = (t, r, b, l) => {
  const s = document.documentElement.style;
  s.setProperty('--safe-top', (t || 0) + 'px');
  s.setProperty('--safe-right', (r || 0) + 'px');
  s.setProperty('--safe-bottom', (b || 0) + 'px');
  s.setProperty('--safe-left', (l || 0) + 'px');
};

/* ---------- 演示图 ---------- */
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
  return c;
}

/* ---------- 启动 ---------- */
function boot() {
  try { Engine.init($('#glcanvas')); }
  catch (e) {
    modal('无法初始化图形引擎', esc(e.message) + '\n\n请确认设备支持 WebGL。');
    return;
  }

  // 多端分配：先定端，再渲染（工具栏/面板位置都由 data-device 决定）
  let mode = 'auto';
  try { mode = localStorage.getItem('mabyss.device') || 'auto'; } catch (e) {}
  if (!['auto', 'desktop', 'tablet', 'phone'].includes(mode)) mode = 'auto';
  S.deviceMode = mode;
  applyDevice(mode === 'auto' ? detectDevice() : mode);

  loadMyPresets();
  renderAll();
  initPreviewGestures();
  initMonitor();
  setCamStatus(false, '未连接');

  const q = new URLSearchParams(location.search);
  // 调试/演示用：?device=phone|tablet|desktop 强制指定端
  const qd = q.get('device');
  if (qd && ['desktop', 'tablet', 'phone'].includes(qd)) { S.deviceMode = qd; applyDevice(qd); }
  if (q.get('demo')) {
    const c = makeDemoImage();
    const url = c.toDataURL('image/jpeg', 0.9);
    const i = addPhoto('demo.jpg', url, { thumb: url });
    S.photos[i].imgEl = c;
    selectPhoto(i);
    if (q.get('module')) { S.module = q.get('module'); renderModTabs(); renderPanel(); }
    if (q.get('page')) setPage(q.get('page'));
  } else if (!q.get('page') && S.device === 'phone' && !S.photos.length) {
    // 手机端拍摄优先：空项目直接进监视器
    setPage('monitor');
  }

  if (Bridge.env === 'desktop') {
    Bridge.call('status').then(r => {
      if (r && r.ok && r.connected) {
        S.deviceModel = r.model || '相机';
        setCamStatus(true);
        Bridge.startPoll(2500);
        refreshObjects().then(() => { if (S.page === 'lib') renderLib(); });
      }
    }).catch(() => {});
  } else {
    // 手机端：壳进程可能已连着相机（例如热重载/旋转后），同步一次状态
    Bridge.call('status').then(r => {
      if (r && r.ok && r.connected) {
        S.deviceModel = r.model || '相机';
        setCamStatus(true);
        Bridge.startPoll(2500);
        refreshObjects().then(() => { if (S.page === 'lib') renderLib(); });
      }
    }).catch(() => {});
  }

  window.addEventListener('tether:ready', () => renderAll());
}

boot();
