/* ==========================================================================
   liquify.js —— 液化引擎（方案 M1）
   网格位移场（默认 160×160），支持 5 种笔刷 + 还原：
     push   推（沿拖动方向位移）
     pull   拉（向笔刷中心收缩）
     twirl  旋转（绕笔刷中心扭转）
     bulge  膨胀（向外扩张）
     shrink 收缩（向内挤压）
     restore 还原（把位移归零）
   场以 Float32Array 存储，编码成 RG 纹理交给 WebGL 做反向映射。
   ========================================================================== */

const Liquify = (() => {
  const G = 160;
  let field = new Float32Array(G * G * 2);
  let dirty = false;

  function reset() {
    field = new Float32Array(G * G * 2);
    dirty = true;
  }

  function isEmpty() {
    for (let i = 0; i < field.length; i++) if (Math.abs(field[i]) > 1e-4) return false;
    return true;
  }

  /** 笔刷作用：cx,cy 归一化坐标；dx,dy 归一化位移；r 归一化半径；strength 0..1 */
  function apply(mode, cx, cy, dx, dy, r, strength) {
    const x0 = Math.max(0, Math.floor((cx - r) * G));
    const x1 = Math.min(G - 1, Math.ceil((cx + r) * G));
    const y0 = Math.max(0, Math.floor((cy - r) * G));
    const y1 = Math.min(G - 1, Math.ceil((cy + r) * G));
    const s = strength == null ? 0.6 : strength;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = (x + 0.5) / G, py = (y + 0.5) / G;
        const ox = px - cx, oy = py - cy;
        const d = Math.hypot(ox, oy) / r;
        if (d >= 1) continue;
        const fall = (1 - d * d) * (1 - d * d);      // 平滑衰减
        const i = (y * G + x) * 2;

        if (mode === 'push') {
          field[i]     += dx * fall * s * 4;
          field[i + 1] += dy * fall * s * 4;
        } else if (mode === 'pull') {
          field[i]     += ox * fall * s * 0.6;
          field[i + 1] += oy * fall * s * 0.6;
        } else if (mode === 'twirl') {
          const a = fall * s * 0.5;
          const c = Math.cos(a), sn = Math.sin(a);
          const rx = ox * c - oy * sn, ry = ox * sn + oy * c;
          field[i]     += (rx - ox) * 1.2;
          field[i + 1] += (ry - oy) * 1.2;
        } else if (mode === 'bulge') {
          field[i]     -= ox * fall * s * 0.6;
          field[i + 1] -= oy * fall * s * 0.6;
        } else if (mode === 'shrink') {
          field[i]     += ox * fall * s * 0.6;
          field[i + 1] += oy * fall * s * 0.6;
        } else if (mode === 'restore') {
          field[i]     *= 1 - fall * Math.min(1, s * 1.5);
          field[i + 1] *= 1 - fall * Math.min(1, s * 1.5);
        }
        field[i]     = Math.max(-1, Math.min(1, field[i]));
        field[i + 1] = Math.max(-1, Math.min(1, field[i + 1]));
      }
    }
    dirty = true;
  }

  /** 整体强度缩放（用于「液化强度」滑杆） */
  function scale(k) {
    for (let i = 0; i < field.length; i++) field[i] *= k;
    dirty = true;
  }

  function sync() {
    if (!dirty) return;
    Engine.setLiquifyField(field, G, 0.06);
    dirty = false;
  }

  function snapshot() { return Array.from(field); }
  function restore(arr) { field = Float32Array.from(arr); dirty = true; }

  return { G, reset, isEmpty, apply, scale, sync, snapshot, restore, get field() { return field; } };
})();

const LIQUIFY_BRUSHES = [
  { id: 'push',    label: '推',   icon: 'brush' },
  { id: 'pull',    label: '拉',   icon: 'select' },
  { id: 'twirl',   label: '旋转', icon: 'ring' },
  { id: 'bulge',   label: '膨胀', icon: 'plus' },
  { id: 'shrink',  label: '收缩', icon: 'half' },
  { id: 'restore', label: '还原', icon: 'reset' }
];
