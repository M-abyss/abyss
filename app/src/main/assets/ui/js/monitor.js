/* ==========================================================================
   monitor.js —— 相机连接、遥控快门、监视器（实时取景）
   联机链路：USB 有线 → PTP 会话 → 遥控模式 → 拍后导入 / 实时取景帧
   ========================================================================== */

function camLog(msg) {
  const box = $('#mon-log');
  if (!box) return;
  const t = new Date();
  const hh = String(t.getHours()).padStart(2, '0');
  const mm = String(t.getMinutes()).padStart(2, '0');
  const ss = String(t.getSeconds()).padStart(2, '0');
  box.textContent += `[${hh}:${mm}:${ss}] ${msg}\n`;
  box.scrollTop = box.scrollHeight;
}

function setCamStatus(connected, text) {
  S.connected = connected;
  const dot = $('#cam-dot');
  if (dot) dot.classList.toggle('is-on', connected);
  const st = $('#mon-status');
  if (st) st.textContent = text || (connected ? ('已连接 ' + (S.deviceModel || '相机')) : '未连接');
  const btn = $('#btn-monitor');
  if (btn) btn.classList.toggle('is-on', connected);
  const empty = $('#mon-empty');
  if (empty) empty.style.display = connected ? 'none' : '';
}

/* ---------- 连接 ---------- */
async function connectCamera() {
  setCamStatus(false, '正在检测相机…');
  camLog('枚举设备…');
  const dl = await Bridge.call('listDevices');
  if (!dl || !dl.ok) {
    setCamStatus(false, '枚举失败');
    camLog('枚举失败：' + ((dl && dl.error) || '未知'));
    modal('无法枚举相机', esc((dl && dl.error) || '未知错误') + '\n\n点「连接诊断」查看 USB 与驱动状态。',
      [{ label: '连接诊断', onClick: camDiag }, { label: '知道了', primary: true }]);
    return false;
  }
  const devs = dl.devices || [];
  if (!devs.length) {
    setCamStatus(false, '未检测到相机');
    camLog('未检测到尼康设备');
    modal('未检测到相机',
      '请按顺序确认：\n' +
      '① 相机已开机，电量充足\n' +
      '② 数据线 / OTG 转接头已插紧（优先用原装线）\n' +
      '③ 相机菜单「USB 连接」设为 MTP / PTP（不要选「大容量存储器」）\n' +
      '④ 电脑上已用 Zadig 把相机换成 WinUSB 驱动\n' +
      '⑤ 手机上已授予本应用 USB 访问权限\n\n' +
      '仍然不行就点「连接诊断」，把结果发我。',
      [{ label: '连接诊断', onClick: camDiag }, { label: '知道了', primary: true }]);
    return false;
  }
  camLog(`发现 ${devs.length} 台设备：${devs.map(d => d.name).join('、')}`);
  toast('连接中…', 20000);
  const r = await Bridge.call('connect', { deviceId: devs[0].id });
  if (!r || !r.ok) {
    setCamStatus(false, '连接失败');
    camLog('连接失败：' + ((r && r.error) || '未知'));
    modal('连接失败', esc((r && r.error) || '未知错误') + '\n\n常见原因：相机被其它程序占用（先关掉系统相册 / 其它联机软件）、驱动不是 WinUSB、相机处于视频录制或实时取景状态。',
      [{ label: '连接诊断', onClick: camDiag }, { label: '知道了', primary: true }]);
    return false;
  }
  S.deviceModel = r.model || devs[0].name || '相机';
  setCamStatus(true);
  camLog('已连接 ' + S.deviceModel);
  toast('已连接 ' + S.deviceModel);
  Bridge.startPoll(2500);
  await refreshObjects();
  return true;
}

async function disconnectCamera() {
  await Bridge.call('liveViewStop').catch(() => {});
  stopLiveView(true);
  await Bridge.call('disconnect');
  Bridge.stopPoll();
  setCamStatus(false, '未连接');
  camLog('已断开');
  toast('已断开');
}

async function refreshObjects() {
  const r = await Bridge.call('objects');
  if (r && r.ok) S.objects = r.objects || [];
  return r;
}

function esc(s) { return String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

/* ---------- 诊断 ---------- */
async function camDiag() {
  toast('诊断中…', 20000);
  const r = await Bridge.call('diag');
  if (!r || !r.ok) {
    modal('连接诊断', esc((r && r.error) || '诊断接口不可用'));
    return;
  }
  const lines = [];
  lines.push('运行环境：' + (r.env || (Bridge.env === 'android' ? 'Android' : 'Windows 桌面')));
  if (r.backend) lines.push('USB 后端：' + r.backend);
  lines.push('USB 设备总数：' + (r.total != null ? r.total : '未知'));
  lines.push('');
  lines.push('相机候选：');
  if (r.cameras && r.cameras.length) {
    r.cameras.forEach(c => {
      lines.push(`· ${c.name}  VID=${c.vid} PID=${c.pid}`);
      lines.push(`  PTP 接口：${c.hasPtp ? '有' : '无（请把相机 USB 模式改为 MTP/PTP）'}`);
      if (c.driver) lines.push(`  驱动：${c.driver}`);
      if (c.error) lines.push(`  打开失败：${c.error}`);
    });
  } else {
    lines.push('· 没有发现尼康设备（VID 04B0）');
  }
  if (r.ptpDevices && r.ptpDevices.length) {
    lines.push('');
    lines.push('其它 PTP 设备：');
    r.ptpDevices.forEach(c => lines.push(`· ${c.name}  VID=${c.vid} PID=${c.pid}`));
  }
  if (r.advice && r.advice.length) {
    lines.push('');
    lines.push('建议：');
    r.advice.forEach((a, i) => lines.push(`${i + 1}. ${a}`));
  }
  modal('连接诊断', esc(lines.join('\n')), [
    { label: '复制结果', onClick: () => {
      try { navigator.clipboard.writeText(lines.join('\n')); toast('已复制'); } catch (e) { toast('复制失败'); }
    } },
    { label: '重新检测', onClick: camDiag },
    { label: '知道了', primary: true }
  ]);
}

/* ---------- 遥控快门 + 导入 ---------- */
async function importObject(o) {
  const i = addPhoto(o.filename || ('DSC_' + o.handle + '.JPG'), Bridge.objectUrl(o.handle), {
    thumb: Bridge.thumbUrl(o.handle), handle: o.handle, size: o.size, time: Date.now()
  });
  renderFilm(); renderLib();
  await selectPhoto(i);
  toast('已导入 ' + (o.filename || ''));
  return i;
}

async function shoot() {
  if (!S.connected) {
    const ok = await connectCamera();
    if (!ok) return;
  }
  toast('拍摄中…', 15000);
  camLog('触发快门…');
  const r = await Bridge.call('capture');
  if (!r || !r.ok) {
    camLog('快门失败：' + ((r && r.error) || '未知'));
    modal('快门失败', esc((r && r.error) || '未知错误'));
    return;
  }
  if (r.object) { camLog('已拍摄 ' + r.object.filename); await importObject(r.object); return; }

  toast('已拍摄，等待相机写卡…', 2500);
  const before = S.objects.length;
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    await new Promise(res => setTimeout(res, 900));
    const rr = await refreshObjects();
    if (rr && rr.ok && S.objects.length > before) { await importObject(S.objects[0]); return; }
  }
  toast('未检测到新照片，请检查相机是否写卡', 3000);
}

Bridge.on('objectsAdded', ({ objects }) => {
  if (objects && objects.length) camLog('相机新增 ' + objects.length + ' 张');
});
Bridge.on('detached', () => {
  setCamStatus(false, '相机已拔出');
  stopLiveView(true);
  camLog('相机已拔出');
  toast('相机已拔出');
});
/* 手机端取景线程连续取不到帧时由原生主动通知 */
Bridge.on('liveviewError', p => {
  if (!S.lv.on) return;
  stopLiveView(true);
  camLog('取景中断：' + ((p && p.error) || '未知'));
  modal('实时取景中断', esc((p && p.error) || '未知错误') + '\n\n请检查数据线与相机状态后重新开启取景。');
});

/* ---------- 监视器：实时取景 ---------- */
let lvTimer = null, lvGuard = null, lvFrames = 0, lvT0 = 0, lvInfoTimer = null;

async function startLiveView() {
  if (!S.connected) { const ok = await connectCamera(); if (!ok) return; }
  toast('开启取景…', 8000);
  camLog('StartLiveView…');
  const r = await Bridge.call('liveViewStart', { size: 2, quality: 2 });
  if (!r || !r.ok) {
    camLog('取景失败：' + ((r && r.error) || '未知'));
    modal('无法开启实时取景', esc((r && r.error) || '未知错误') + '\n\n请确认相机没有正在录制视频，且模式拨盘在 P/A/S/M。');
    return;
  }
  S.lv.on = true;
  $('#mon-view').classList.add('is-live');
  const b = $('#mon-lvbtn'); if (b) b.classList.add('is-on');
  camLog('取景已开启 ' + (r.size ? r.size : ''));
  lvFrames = 0; lvT0 = Date.now();
  lvLoop();
  lvInfoTimer = setInterval(pollLvInfo, 1500);
}

function stopLiveView(silent) {
  S.lv.on = false;
  clearTimeout(lvGuard); clearInterval(lvInfoTimer);
  const img = $('#mon-img');
  if (img) { img.onload = img.onerror = null; img.removeAttribute('src'); }
  const v = $('#mon-view'); if (v) v.classList.remove('is-live');
  const b = $('#mon-lvbtn'); if (b) b.classList.remove('is-on');
  if (!silent) { Bridge.call('liveViewStop').catch(() => {}); camLog('取景已关闭'); }
}

function lvLoop() {
  if (!S.lv.on) return;
  const img = $('#mon-img');
  if (!img) return;
  clearTimeout(lvGuard);
  lvGuard = setTimeout(() => {
    camLog('取景超时（6 秒无新帧）');
    stopLiveView();
    modal('实时取景中断', '超过 6 秒没有取到新画面。请检查数据线与相机状态后重试。');
  }, 6000);

  img.onload = () => {
    clearTimeout(lvGuard);
    lvFrames++;
    const el = Date.now() - lvT0;
    if (el > 1000) { S.lv.fps = Math.round(lvFrames * 1000 / el); lvFrames = 0; lvT0 = Date.now(); }
    updateHud();
    requestAnimationFrame(lvLoop);
  };
  img.onerror = () => {
    clearTimeout(lvGuard);
    camLog('取景帧载入失败');
    stopLiveView();
    toast('取景中断');
  };
  img.src = Bridge.liveViewFrameUrl(Date.now());
}

function updateHud() {
  const hud = $('#mon-hud');
  const img = $('#mon-img');
  if (!hud || !img) return;
  hud.textContent = `${img.naturalWidth}×${img.naturalHeight}  ${S.lv.fps} fps` + (S.lv.focus != null ? `\n对焦：${S.lv.focus ? '已合焦' : '未合焦'}` : '');
}

async function pollLvInfo() {
  if (!S.lv.on) return;
  const r = await Bridge.call('liveViewInfo').catch(() => null);
  if (r && r.ok) {
    S.lv.focus = r.focus;
    S.lv.whole = r.whole;
    updateHud();
    drawAfBox(r);
  }
}

function drawAfBox(info) {
  const box = $('#mon-af');
  const img = $('#mon-img');
  if (!box || !img || !info || !info.af) { if (box) box.style.display = 'none'; return; }
  const r = img.getBoundingClientRect();
  const pv = $('#mon-view').getBoundingClientRect();
  const w = info.whole && info.whole.w ? info.whole.w : img.naturalWidth;
  const h = info.whole && info.whole.h ? info.whole.h : img.naturalHeight;
  const bx = info.af.cx / w * r.width;
  const by = info.af.cy / h * r.height;
  const bw = info.af.w / w * r.width;
  const bh = info.af.h / h * r.height;
  box.style.display = 'block';
  box.style.left = (r.left - pv.left + bx - bw / 2) + 'px';
  box.style.top = (r.top - pv.top + by - bh / 2) + 'px';
  box.style.width = Math.max(14, bw) + 'px';
  box.style.height = Math.max(14, bh) + 'px';
}

function initMonitor() {
  const view = $('#mon-view');
  if (!view) return;
  view.addEventListener('click', async ev => {
    if (!S.lv.on) return;
    if (ev.target.closest('.mon-empty') || ev.target.closest('button')) return;
    const img = $('#mon-img');
    const r = img.getBoundingClientRect();
    if (!r.width) return;
    const x = clamp((ev.clientX - r.left) / r.width, 0, 1);
    const y = clamp((ev.clientY - r.top) / r.height, 0, 1);
    camLog(`点击对焦 (${x.toFixed(2)}, ${y.toFixed(2)})`);
    const res = await Bridge.call('liveViewAf', { x, y });
    if (!res || !res.ok) camLog('对焦失败：' + ((res && res.error) || '未知'));
  });
}

function toggleMonitorGrid() {
  S.lv.grid = !S.lv.grid;
  const g = $('#mon-guides');
  if (g) {
    g.classList.toggle('is-on', S.lv.grid);
    if (S.lv.grid && !g.children.length) {
      [['h', { top: '33.33%' }], ['h', { top: '66.66%' }], ['v', { left: '33.33%' }], ['v', { left: '66.66%' }]].forEach(([cls, st]) => {
        const i = el('i', cls); Object.assign(i.style, st); g.appendChild(i);
      });
    }
  }
  const b = $('#mon-gridbtn'); if (b) b.classList.toggle('is-on', S.lv.grid);
}
