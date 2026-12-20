/* ==========================================================================
   bridge.js —— 统一联机桥接层
   上层 UI 只认 Bridge，不关心底下是桌面 HTTP 还是手机原生。

   桌面端：同源 HTTP API（Python 壳托管 UI）
     GET  /api/status              连接状态
     GET  /api/devices             尼康设备列表
     POST /api/connect             {deviceId}
     POST /api/disconnect
     POST /api/capture             遥控快门
     GET  /api/objects             → [{handle, filename, size, width, height, captureDate}]
     GET  /api/object/<handle>     → 原图字节
     GET  /api/thumb/<handle>      → 缩略图字节
     GET  /api/diag                → USB / 驱动 / 占用诊断
     POST /api/liveview/start      {size, quality}
     POST /api/liveview/stop
     GET  /api/liveview/frame      → 一帧 JPEG（拉取式）
     POST /api/liveview/af         {x, y}  归一化坐标，点击对焦

   手机端：window.TetherNative.call(method, argsJson) → JSON 字符串（同步）
     图片走 tether:// 伪协议，由 WebView 的 shouldInterceptRequest 拦截返回字节流。
   ========================================================================== */

const Bridge = (() => {
  const native = (typeof window !== 'undefined') ? window.TetherNative : null;
  const env = native ? 'android' : 'desktop';

  function parse(json) {
    if (json == null) return null;
    if (typeof json !== 'string') return json;
    try { return JSON.parse(json); } catch (e) { return { ok: false, error: '返回解析失败: ' + json.slice(0, 200) }; }
  }

  /* ---------- 手机端 ---------- */
  function nativeCall(method, args) {
    try {
      const raw = native.call(method, JSON.stringify(args || {}));
      const r = parse(raw);
      if (r && r.ok === false && !r.error) r.error = '原生调用未成功';
      return r;
    } catch (e) {
      return { ok: false, error: '原生桥异常: ' + e.message };
    }
  }

  /* ---------- 桌面端 ---------- */
  async function http(path, opt) {
    try {
      const r = await fetch(path, opt);
      if (!r.ok) {
        let msg = 'HTTP ' + r.status;
        try { const j = await r.json(); if (j && j.error) msg = j.error; } catch (_) {}
        return { ok: false, error: msg };
      }
      return await r.json();
    } catch (e) {
      return { ok: false, error: '请求失败: ' + e.message };
    }
  }

  function post(a) {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a || {}) };
  }

  const DESKTOP = {
    status:        ()         => http('/api/status'),
    listDevices:   ()         => http('/api/devices'),
    connect:       a          => http('/api/connect', post(a)),
    disconnect:    a          => http('/api/disconnect', post(a)),
    capture:       a          => http('/api/capture', post(a)),
    objects:       ()         => http('/api/objects'),
    objectInfo:    a          => http('/api/object/' + a.handle + '/info'),
    diag:          ()         => http('/api/diag'),
    liveViewStart: a          => http('/api/liveview/start', post(a)),
    liveViewStop:  a          => http('/api/liveview/stop', post(a)),
    liveViewAf:    a          => http('/api/liveview/af', post(a)),
    liveViewInfo:  ()         => http('/api/liveview/info')
  };

  const call = env === 'android'
    ? (m, a) => Promise.resolve(nativeCall(m, a))
    : (m, a) => (DESKTOP[m] ? DESKTOP[m](a || {}) : Promise.resolve({ ok: false, error: '未知方法 ' + m }));

  /* ---------- 图片 URL ----------
     手机端统一走 WebViewAssetLoader 的同源地址（https://appassets.androidplatform.net/），
     避免 file:// 页面加载 tether:// 造成画布被污染、WebGL 无法上传纹理。 */
  const ANDROID_BASE = 'https://appassets.androidplatform.net/';
  function objectUrl(handle) {
    return env === 'android' ? ANDROID_BASE + 'tether/object/' + handle : '/api/object/' + handle;
  }
  function thumbUrl(handle) {
    return env === 'android' ? ANDROID_BASE + 'tether/thumb/' + handle : '/api/thumb/' + handle;
  }
  function liveViewFrameUrl(t) {
    return env === 'android' ? ANDROID_BASE + 'tether/liveview/frame?t=' + t : '/api/liveview/frame?t=' + t;
  }

  /* ---------- 事件（相机新照片 / 拔出等） ----------
     桌面端用轮询，手机端由原生主动回调 window.__tetherEvent。 */
  const listeners = new Map();
  function on(name, cb) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(cb);
    return () => listeners.get(name).delete(cb);
  }
  function emit(name, payload) {
    const set = listeners.get(name);
    if (set) set.forEach(cb => { try { cb(payload); } catch (e) { console.error(e); } });
  }

  if (typeof window !== 'undefined') {
    window.__tetherEvent = (name, json) => emit(name, parse(json));
  }

  /* ---------- 轮询新照片（桌面端主通道，手机端作为兜底） ---------- */
  let pollTimer = null;
  let lastCount = -1;
  function startPoll(intervalMs = 2000) {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      const r = await call('objects');
      if (!r || !r.ok) return;
      const n = (r.objects || []).length;
      if (lastCount >= 0 && n > lastCount) {
        emit('objectsAdded', { objects: (r.objects || []).slice(0, n - lastCount), total: n });
      }
      lastCount = n;
      emit('objects', r);
    }, intervalMs);
  }
  function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } lastCount = -1; }

  return { env, call, objectUrl, thumbUrl, liveViewFrameUrl, on, emit, startPoll, stopPoll };
})();
